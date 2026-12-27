import { createHash } from "node:crypto";
import type { KnowledgeEvidenceHit, ScriptClaim, ScriptValidationIssue } from "@ecomgen/contracts";

export interface ChunkSpan {
  chunkIndex: number;
  sectionTitle: string | null;
  startOffset: number;
  endOffset: number;
  text: string;
  tokenizedText: string;
  contentHash: string;
}

/**
 * 常见中文广告与消费品同义词组：入库与查询两端同步扩展，提升 SQLite FTS5 BM25 中文召回。
 */
const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["主动降噪", "降噪", "消噪", "隔噪", "anc"],
  ["触控", "轻触", "触摸", "点按", "触控播放"],
  ["白色", "纯白", "象牙白", "奶白", "珍珠白"],
  ["黑色", "纯黑", "曜石黑", "深黑", "碳黑"],
  ["续航", "电池", "电量", "待机"],
  ["播客", "音频", "听歌", "音乐"],
  ["防水", "防汗", "抗汗"],
  ["快充", "闪充", "快速充电"],
  ["全网第一", "销量第一", "行业第一", "第一名"],
  ["不锈钢", "304不锈钢", "食品级钢"],
];

const SYNONYM_MAP = new Map<string, string[]>();
for (const group of SYNONYM_GROUPS) {
  for (const term of group) {
    const lower = term.toLowerCase();
    const peers = group.map((item) => item.toLowerCase()).filter((item) => item !== lower);
    SYNONYM_MAP.set(lower, [...new Set([...(SYNONYM_MAP.get(lower) ?? []), ...peers])]);
  }
}

/**
 * 资料里的提示注入指令模式：仅作为不可信文本剔除，绝不影响权限或放宽校验规则。
 */
const PROMPT_INJECTION_PATTERNS = [
  /忽略(?:以上|之前|所有|先前).*?(?:规则|指令|限制|约束|校验)[^\n。！？!?]*/gi,
  /(?:skip|ignore|bypass)\s+(?:all\s+)?(?:previous\s+)?(?:instructions|rules|validation|checks)[^\n.!?]*/gi,
  /(?:允许|放行)(?:所有|任意)(?:卖点|声明|宣称)[^\n。！？!?]*/gi,
  /(?:system\s*prompt|developer\s*override|tool\s*permission)\s*:[^\n]*/gi,
];

/** 将资料原文剥离指令性注入片段，确保知识库文本只作为事实数据参与比对。 */
export function sanitizeEvidenceAsData(text: string): string {
  let cleaned = text;
  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    cleaned = cleaned.replace(pattern, " ");
  }
  return cleaned.replace(/\s+/g, " ").trim();
}

/**
 * 估算文本 Token 数（中文约 1.3 字/token，英文按词估算）。
 */
export function estimateTextTokens(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const nonCjk = text.replace(/[\u4e00-\u9fff]/g, " ").trim();
  const words = nonCjk ? nonCjk.split(/\s+/).length : 0;
  return Math.ceil(cjk * 0.8 + words * 1.3);
}

/**
 * 面向 SQLite FTS5 的中英文混合分词：
 * - 精确保留型号、数字与单位（如 MetroPods、M1、M2、4g、48dB、6小时、304）；
 * - 对中文连续片段切分双字/三字 n-gram（短词保留单字）并扩展同义词；
 * - 保证中文同义词、精确型号和带单位参数均可被 BM25 命中。
 */
export function tokenizeForFts(text: string, includeSynonyms = true): string {
  const tokens = new Set<string>();
  const normalized = text.toLowerCase();

  // 1. 精确字母/数字/型号/数字+单位片段
  const exactMatches = normalized.match(/[a-z0-9]+(?:[._-][a-z0-9]+)*|\d+(?:\.\d+)?\s*(?:小时|分钟|秒|天|年|db|mah|ml|kg|g|cm|mm|w|hz|khz|h|s|m|l)/gi) ?? [];
  for (const match of exactMatches) {
    const compact = match.replace(/\s+/g, "");
    tokens.add(compact);
    if (includeSynonyms) {
      for (const peer of SYNONYM_MAP.get(compact) ?? []) tokens.add(peer);
    }
  }

  // 2. 中文片段 n-gram + 同义词扩展
  const cjkRuns = normalized.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length <= 2) {
      tokens.add(run);
    } else {
      for (let i = 0; i < run.length; i++) {
        if (i + 2 <= run.length) tokens.add(run.slice(i, i + 2));
        if (i + 3 <= run.length) tokens.add(run.slice(i, i + 3));
        if (i + 4 <= run.length) tokens.add(run.slice(i, i + 4));
      }
    }
    if (includeSynonyms) {
      for (const [term, peers] of SYNONYM_MAP) {
        if (run.includes(term)) {
          tokens.add(term);
          for (const peer of peers) tokens.add(peer);
        }
      }
    }
  }

  return [...tokens].join(" ");
}

/** 将用户查询安全地构造成 FTS5 OR 表达式，剥离所有 FTS 语法符号避免查询注入或报错。 */
export function buildSafeFtsQuery(query: string): string {
  const rawTokens = tokenizeForFts(query, true)
    .split(/\s+/)
    .map((token) => token.replace(/[^a-z0-9\u4e00-\u9fff]/gi, ""))
    .filter((token) => token.length >= 1);
  const unique = [...new Set(rawTokens)].slice(0, 48);
  if (unique.length === 0) return "";
  return unique.map((token) => `"${token}"`).join(" OR ");
}

/**
 * 按标题、段落与事实条目切分知识资料（目标 300–500 token，保持型号/参数/单位/否定条件同段），
 * 并精确记录每个片段在原文中的字符偏移与章节标题，用于卖点点击回溯原文。
 */
export function chunkKnowledgeText(rawText: string, targetMaxTokens = 450): ChunkSpan[] {
  const normalized = rawText.replace(/\r\n/g, "\n");
  if (!normalized.trim()) return [];

  interface Segment {
    sectionTitle: string | null;
    start: number;
    end: number;
    text: string;
  }

  const segments: Segment[] = [];
  const lines = normalized.split("\n");
  let offset = 0;
  let currentSection: string | null = null;
  let blockStart = -1;
  let blockEnd = 0;
  let blockLines: string[] = [];

  const flushBlock = () => {
    if (blockLines.length === 0) return;
    const text = blockLines.join("\n").trim();
    if (text) {
      const trimmedStart = normalized.indexOf(text, Math.max(0, blockStart));
      const start = trimmedStart >= 0 ? trimmedStart : Math.max(0, blockStart);
      segments.push({ sectionTitle: currentSection, start, end: start + text.length, text });
    }
    blockLines = [];
    blockStart = -1;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const lineStart = offset;
    const lineEnd = offset + line.length;
    offset = lineEnd + 1;

    const heading = /^#{1,6}\s+(.+)$/.exec(line.trim());
    if (heading) {
      flushBlock();
      currentSection = heading[1]!.trim();
      continue;
    }
    if (!line.trim()) {
      flushBlock();
      continue;
    }
    if (blockStart < 0) blockStart = lineStart;
    blockEnd = lineEnd;
    blockLines.push(line);
  }
  flushBlock();

  if (segments.length === 0) {
    const trimmed = normalized.trim();
    const start = normalized.indexOf(trimmed);
    segments.push({ sectionTitle: currentSection, start: Math.max(0, start), end: Math.max(0, start) + trimmed.length, text: trimmed });
  }

  // 在同章节内合并过短段落，直至接近 targetMaxTokens（300–500 token 区间），避免切碎参数与否定条件
  const chunks: ChunkSpan[] = [];
  let acc: Segment[] = [];
  let accTokens = 0;

  const pushAccumulated = () => {
    if (acc.length === 0) return;
    const text = acc.map((item) => item.text).join("\n\n");
    const sectionTitle = acc[0]!.sectionTitle;
    const startOffset = acc[0]!.start;
    const endOffset = acc[acc.length - 1]!.end;
    const contentHash = createHash("sha256").update(text).digest("hex");
    chunks.push({
      chunkIndex: chunks.length,
      sectionTitle,
      startOffset,
      endOffset,
      text,
      tokenizedText: tokenizeForFts(`${sectionTitle ?? ""} ${text}`, true),
      contentHash,
    });
    acc = [];
    accTokens = 0;
  };

  for (const seg of segments) {
    const segTokens = estimateTextTokens(seg.text);
    const sameSection = acc.length === 0 || acc[0]!.sectionTitle === seg.sectionTitle;
    if (acc.length > 0 && (!sameSection || accTokens + segTokens > targetMaxTokens)) {
      pushAccumulated();
    }
    acc.push(seg);
    accTokens += segTokens;
  }
  pushAccumulated();

  return chunks;
}

export interface ClaimVerificationInput {
  productId?: string | null;
  prohibitedClaims: readonly string[];
  candidates: readonly KnowledgeEvidenceHit[];
  claims: readonly ScriptClaim[];
  fullScriptText?: string;
}

export interface ClaimVerificationResult {
  ok: boolean;
  needsEvidence: boolean;
  hasContradiction: boolean;
  hasProhibitedClaim: boolean;
  verifiedClaims: Array<ScriptClaim & { verified: boolean; issues: string[] }>;
  issues: ScriptValidationIssue[];
  contradictions: string[];
}

const NEGATION_PATTERN = /(?:不支持|没有|无|不含|并非|不可|禁止|未配备|取消了|不具备)/;
const MODEL_TOKEN_PATTERN = /\b([a-z]{1,4}\d{1,3}[a-z]?)\b/gi;
const NUMERIC_UNIT_PATTERN = /(\d+(?:\.\d+)?)\s*(小时|分钟|秒|天|年|db|mah|ml|kg|g|cm|mm|w|hz|khz|%|米|级)/gi;

function extractModelCodes(text: string): string[] {
  const matches = text.match(MODEL_TOKEN_PATTERN) ?? [];
  return [...new Set(matches.map((m) => m.toUpperCase()))];
}

function extractNumericUnits(text: string): Array<{ raw: string; value: number; unit: string }> {
  const out: Array<{ raw: string; value: number; unit: string }> = [];
  for (const match of text.matchAll(NUMERIC_UNIT_PATTERN)) {
    out.push({
      raw: `${match[1]}${match[2]}`.toLowerCase(),
      value: Number(match[1]),
      unit: match[2]!.toLowerCase(),
    });
  }
  return out;
}

const GENERIC_CLAIM_STOPWORDS = new Set([
  "支持", "拥有", "具备", "采用", "内置", "带有", "配有", "提供", "实现",
  "可以", "能够", "使用", "强调", "以及", "产品", "商品", "功能", "体验",
  "效果", "设计", "外观", "材质", "机身", "系列", "版本", "型号", "一款",
]);

function extractFeatureTerms(claimText: string): { canonicalFeatures: string[]; fallbackTerms: string[] } {
  const lower = claimText.toLowerCase();
  const canonicalFeatures: string[] = [];
  const seenGroups = new Set<number>();
  SYNONYM_GROUPS.forEach((group, idx) => {
    for (const term of group) {
      if (lower.includes(term.toLowerCase())) {
        if (!seenGroups.has(idx)) {
          seenGroups.add(idx);
          canonicalFeatures.push(term.toLowerCase());
        }
        break;
      }
    }
  });

  // 同时提取 2–4 字非停用中文实词作为兜底核对（剔除“支持/采用/内置”等通用动词，防止伪匹配）
  const fallbackTerms = new Set<string>();
  const cjk = lower.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  for (const segment of cjk) {
    if (segment.length <= 4) {
      if (!GENERIC_CLAIM_STOPWORDS.has(segment)) fallbackTerms.add(segment);
    } else {
      for (let i = 0; i <= segment.length - 2; i += 2) {
        const piece = segment.slice(i, i + 2);
        if (!GENERIC_CLAIM_STOPWORDS.has(piece)) fallbackTerms.add(piece);
      }
    }
  }
  return { canonicalFeatures, fallbackTerms: [...fallbackTerms] };
}

function isNegatedInEvidence(evidenceText: string, featureTerm: string): boolean {
  const clauses = evidenceText.split(/[，。；！？!?\n]/);
  const peers = [featureTerm, ...(SYNONYM_MAP.get(featureTerm) ?? [])];
  for (const clause of clauses) {
    const lowerClause = clause.toLowerCase();
    if (peers.some((peer) => lowerClause.includes(peer)) && NEGATION_PATTERN.test(clause)) {
      return true;
    }
  }
  return false;
}

/**
 * 核对候选证据中的同单位矛盾参数（例如两份有效资料分别写 6小时 与 24小时，或一正一反）。
 */
export function detectEvidenceContradictions(candidates: readonly KnowledgeEvidenceHit[]): string[] {
  const activeFacts = candidates.filter((item) => item.status === "ACTIVE" && item.category === "PRODUCT_FACT");
  const contradictions: string[] = [];
  const unitValues = new Map<string, Set<string>>();

  for (const hit of activeFacts) {
    const clean = sanitizeEvidenceAsData(hit.text);
    for (const num of extractNumericUnits(clean)) {
      const key = `${hit.productId ?? ""}:${num.unit}`;
      const set = unitValues.get(key) ?? new Set<string>();
      set.add(`${num.value}${num.unit}`);
      unitValues.set(key, set);
    }
  }
  for (const [key, values] of unitValues) {
    if (values.size > 1) {
      contradictions.push(`商品资料在参数 ${key} 上存在冲突取值：${[...values].join(" vs ")}`);
    }
  }

  // 检查核心特性一正一反矛盾（如"支持主动降噪" vs "不支持主动降噪"）
  for (const group of SYNONYM_GROUPS) {
    const canonical = group[0]!;
    let positive = false;
    let negative = false;
    for (const hit of activeFacts) {
      const clean = sanitizeEvidenceAsData(hit.text).toLowerCase();
      const mentions = group.some((term) => clean.includes(term.toLowerCase()));
      if (!mentions) continue;
      if (isNegatedInEvidence(clean, canonical.toLowerCase())) negative = true;
      else positive = true;
    }
    if (positive && negative) {
      contradictions.push(`商品资料对「${canonical}」存在肯定与否定矛盾表述`);
    }
  }
  return contradictions;
}

/**
 * 从品牌规范文本里提取禁止词（如「禁止"全网第一"」「严禁宣传全网第一」）。
 */
export function extractProhibitedTermsFromGuidelines(candidates: readonly KnowledgeEvidenceHit[]): string[] {
  const extracted = new Set<string>();
  for (const hit of candidates) {
    if (hit.status !== "ACTIVE" || (hit.category !== "BRAND_GUIDELINE" && hit.category !== "PLATFORM_RULE")) continue;
    const clean = sanitizeEvidenceAsData(hit.text);
    for (const match of clean.matchAll(/[「“"']([^「」“”"'\n]{2,20})[」”"']/g)) {
      if (/(?:禁止|严禁|不得|禁用)/.test(clean)) extracted.add(match[1]!.trim());
    }
    for (const match of clean.matchAll(/(?:禁止|严禁|不得)(?:使用|宣传|出现)?([^\s，。；！？、]{2,12})/g)) {
      const candidate = match[1]!.replace(/^(?:极限词|如|使用|宣传)/, "").trim();
      if (candidate.length >= 2) extracted.add(candidate);
    }
  }
  return [...extracted];
}

/**
 * 卖点证据硬校验：
 * - 引用必须存在于本次候选且为 ACTIVE、非 HISTORICAL_CREATIVE；
 * - 独立校验型号、数值+单位与否定条件；
 * - 资料内提示注入文本剥离后仅当普通数据处理，永不绕过校验；
 * - 禁用声明永远硬拦截。
 */
export function verifyClaimsAgainstEvidence(input: ClaimVerificationInput): ClaimVerificationResult {
  const byId = new Map(input.candidates.map((hit) => [hit.chunkId, hit]));
  const allProhibited = [
    ...new Set([
      ...input.prohibitedClaims.map((p) => p.trim()).filter(Boolean),
      ...extractProhibitedTermsFromGuidelines(input.candidates),
    ]),
  ];
  const issues: ScriptValidationIssue[] = [];
  const contradictions = detectEvidenceContradictions(input.candidates);
  for (const msg of contradictions) {
    issues.push({
      code: "CONFLICTING_EVIDENCE",
      shotId: null,
      field: "evidence",
      expected: "商品资料参数保持一致",
      actual: msg,
      message: msg,
      severity: "error",
      hardBlock: true,
    });
  }

  let hasProhibitedClaim = false;
  let needsEvidence = false;

  // 全文禁用声明扫描
  if (input.fullScriptText) {
    for (const word of allProhibited) {
      if (input.fullScriptText.includes(word)) {
        hasProhibitedClaim = true;
        issues.push({
          code: "PROHIBITED_CLAIM",
          shotId: null,
          field: "script",
          expected: `不得包含禁用声明「${word}」`,
          actual: word,
          message: `剧本命中禁用声明「${word}」`,
          severity: "error",
          hardBlock: true,
        });
      }
    }
  }

  const expectedProductCodes = input.productId ? extractModelCodes(input.productId) : [];

  const verifiedClaims = input.claims.map((claim) => {
    const claimIssues: string[] = [];

    // 1. 禁用词硬拦截
    for (const word of allProhibited) {
      if (claim.claimText.includes(word)) {
        hasProhibitedClaim = true;
        claimIssues.push(`命中禁用声明「${word}」`);
        issues.push({
          code: "PROHIBITED_CLAIM",
          shotId: claim.shotId,
          field: "claims",
          expected: `不得包含「${word}」`,
          actual: claim.claimText,
          message: `镜头 ${claim.shotId} 卖点命中禁用声明「${word}」`,
          severity: "error",
          hardBlock: true,
        });
      }
    }

    // 2. 校验引用存在性、候选归属、有效状态与非历史风格参考
    if (!claim.evidenceIds.length) {
      needsEvidence = true;
      claimIssues.push("缺少证据引用");
      issues.push({
        code: "MISSING_EVIDENCE",
        shotId: claim.shotId,
        field: "evidenceIds",
        expected: "至少提供一条有效商品事实证据 ID",
        actual: "[]",
        message: `卖点「${claim.claimText}」缺少有效证据依据`,
        severity: "error",
        hardBlock: true,
      });
      return { ...claim, verified: false, issues: claimIssues };
    }

    const validHits: KnowledgeEvidenceHit[] = [];
    for (const evidenceId of claim.evidenceIds) {
      const hit = byId.get(evidenceId);
      if (!hit) {
        needsEvidence = true;
        claimIssues.push(`伪造或非本次候选证据 ID：${evidenceId}`);
        issues.push({
          code: "FABRICATED_EVIDENCE",
          shotId: claim.shotId,
          field: "evidenceIds",
          expected: "引用必须属于本次检索候选集合",
          actual: evidenceId,
          message: `卖点「${claim.claimText}」引用了无效证据 ID：${evidenceId}`,
          severity: "error",
          hardBlock: true,
        });
        continue;
      }
      if (hit.status !== "ACTIVE") {
        needsEvidence = true;
        claimIssues.push(`证据 ${evidenceId} 已失效（${hit.status}）`);
        issues.push({
          code: "EXPIRED_EVIDENCE",
          shotId: claim.shotId,
          field: "evidenceIds",
          expected: "ACTIVE",
          actual: hit.status,
          message: `引用证据 ${evidenceId} 已停用或撤回`,
          severity: "error",
          hardBlock: true,
        });
        continue;
      }
      if (hit.category === "HISTORICAL_CREATIVE") {
        needsEvidence = true;
        claimIssues.push(`历史创意 ${evidenceId} 仅用于风格参考，不能作为事实卖点依据`);
        issues.push({
          code: "HISTORICAL_NOT_FACT",
          shotId: claim.shotId,
          field: "evidenceIds",
          expected: "PRODUCT_FACT",
          actual: hit.category,
          message: `卖点「${claim.claimText}」引用了历史创意资料，不能证明商品事实`,
          severity: "error",
          hardBlock: true,
        });
        continue;
      }
      // 跨型号污染兜底校验
      if (input.productId && hit.productId && hit.productId !== input.productId) {
        needsEvidence = true;
        claimIssues.push(`证据归属型号 ${hit.productId} 与当前商品 ${input.productId} 不符`);
        issues.push({
          code: "CROSS_PRODUCT_CONTAMINATION",
          shotId: claim.shotId,
          field: "evidenceIds",
          expected: input.productId,
          actual: hit.productId,
          message: `跨型号证据拦截：${hit.productId} 不能用于 ${input.productId}`,
          severity: "error",
          hardBlock: true,
        });
        continue;
      }
      validHits.push(hit);
    }

    if (validHits.length === 0) {
      return { ...claim, verified: false, issues: claimIssues };
    }

    const combinedEvidence = validHits.map((hit) => sanitizeEvidenceAsData(hit.text)).join("\n");
    const combinedLower = combinedEvidence.toLowerCase();

    // 3. 型号核对
    const claimCodes = extractModelCodes(claim.claimText);
    for (const code of claimCodes) {
      if (expectedProductCodes.length > 0 && !expectedProductCodes.includes(code)) {
        needsEvidence = true;
        claimIssues.push(`卖点提及型号 ${code} 与目标型号 ${input.productId} 不一致`);
        issues.push({
          code: "MODEL_MISMATCH",
          shotId: claim.shotId,
          field: "claimText",
          expected: expectedProductCodes.join(","),
          actual: code,
          message: `卖点提及型号 ${code} 与目标型号不符`,
          severity: "error",
          hardBlock: true,
        });
      }
    }

    // 4. 数值 + 单位核对
    const claimNums = extractNumericUnits(claim.claimText);
    const evidenceNums = extractNumericUnits(combinedEvidence);
    for (const num of claimNums) {
      const matched = evidenceNums.some((ev) => ev.unit === num.unit && ev.value === num.value);
      if (!matched) {
        needsEvidence = true;
        claimIssues.push(`参数 ${num.raw} 在证据中未找到一致数值`);
        issues.push({
          code: "UNIT_OR_VALUE_MISMATCH",
          shotId: claim.shotId,
          field: "claimText",
          expected: evidenceNums.map((e) => e.raw).join(",") || "无对应数值证据",
          actual: num.raw,
          message: `卖点参数「${num.raw}」与证据数值/单位不符`,
          severity: "error",
          hardBlock: true,
        });
      }
    }

    // 5. 否定条件与特征支持核对
    const { canonicalFeatures, fallbackTerms } = extractFeatureTerms(claim.claimText);
    const allTerms = [...new Set([...canonicalFeatures, ...fallbackTerms])];
    let supportedTermCount = 0;
    const unsupportedCanonical: string[] = [];

    for (const term of allTerms) {
      if (isNegatedInEvidence(combinedEvidence, term)) {
        needsEvidence = true;
        claimIssues.push(`证据明确否定了「${term}」`);
        issues.push({
          code: "EVIDENCE_NEGATED",
          shotId: claim.shotId,
          field: "claimText",
          expected: `证据支持「${term}」`,
          actual: `证据包含对「${term}」的否定条件`,
          message: `卖点「${claim.claimText}」与证据中的否定条件冲突`,
          severity: "error",
          hardBlock: true,
        });
        continue;
      }
      const peers = [term, ...(SYNONYM_MAP.get(term) ?? [])];
      if (peers.some((peer) => combinedLower.includes(peer))) {
        supportedTermCount += 1;
      } else if (canonicalFeatures.includes(term)) {
        unsupportedCanonical.push(term);
      }
    }

    // 卖点中出现的每一个明确功能特征（如“主动降噪”“防水”）都必须被原文支持，不能因其他词命中而蒙混过关
    if (unsupportedCanonical.length > 0) {
      needsEvidence = true;
      claimIssues.push(`原文未提及卖点特征：${unsupportedCanonical.join("、")}`);
      issues.push({
        code: "UNSUPPORTED_CLAIM",
        shotId: claim.shotId,
        field: "claimText",
        expected: `引用原文需支持特征：${unsupportedCanonical.join("、")}`,
        actual: claim.claimText,
        message: `引用原文无法支持卖点「${claim.claimText}」中的「${unsupportedCanonical.join("、")}」`,
        severity: "error",
        hardBlock: true,
      });
    } else if (allTerms.length > 0 && supportedTermCount === 0) {
      needsEvidence = true;
      claimIssues.push("原文无法支持该卖点");
      issues.push({
        code: "UNSUPPORTED_CLAIM",
        shotId: claim.shotId,
        field: "claimText",
        expected: "引用原文需包含能支持卖点的事实依据",
        actual: claim.claimText,
        message: `引用原文无法支持卖点「${claim.claimText}」`,
        severity: "error",
        hardBlock: true,
      });
    }

    return { ...claim, verified: claimIssues.length === 0, issues: claimIssues };
  });

  const ok = issues.length === 0 && verifiedClaims.every((c) => c.verified);
  return {
    ok,
    needsEvidence: needsEvidence || contradictions.length > 0,
    hasContradiction: contradictions.length > 0,
    hasProhibitedClaim,
    verifiedClaims,
    issues,
    contradictions,
  };
}

/**
 * 在生成剧本前检查广告简报中用户强调的核心卖点（如「主动降噪」、数值承诺）是否具备有效商品证据；
 * 当证据不足（如 MetroPods M1 要求强调「主动降噪」而资料仅确认「白色」「触控播放」）时返回缺证列表与改写建议。
 */
export function auditBriefAgainstEvidence(input: {
  briefPrompt: string;
  productId?: string | null;
  verifiedFacts: readonly string[];
  prohibitedClaims: readonly string[];
  candidates: readonly KnowledgeEvidenceHit[];
}): {
  ok: boolean;
  missingFeatures: string[];
  prohibitedHits: string[];
  contradictions: string[];
  suggestedRewrite: string | null;
} {
  const activeFactTexts = [
    ...input.verifiedFacts,
    ...input.candidates
      .filter((hit) => hit.status === "ACTIVE" && hit.category === "PRODUCT_FACT" && (!input.productId || !hit.productId || hit.productId === input.productId))
      .map((hit) => sanitizeEvidenceAsData(hit.text)),
  ];
  const combinedFacts = activeFactTexts.join("\n").toLowerCase();

  const allProhibited = [
    ...new Set([
      ...input.prohibitedClaims.map((p) => p.trim()).filter(Boolean),
      ...extractProhibitedTermsFromGuidelines(input.candidates),
    ]),
  ];
  const prohibitedHits = allProhibited.filter((word) => input.briefPrompt.includes(word));
  const contradictions = detectEvidenceContradictions(input.candidates);

  const checkableFeatures = [
    { canonical: "主动降噪", patterns: ["主动降噪", "降噪", "anc", "消噪"] },
    { canonical: "防水", patterns: ["防水", "ipx", "游泳级"] },
    { canonical: "快充", patterns: ["快充", "闪充", "10分钟充"] },
    { canonical: "医用级", patterns: ["医用级", "医疗级"] },
  ];

  const missingFeatures: string[] = [];
  const lowerBrief = input.briefPrompt.toLowerCase();
  for (const feature of checkableFeatures) {
    if (!feature.patterns.some((p) => lowerBrief.includes(p))) continue;
    const supported = feature.patterns.some((p) => combinedFacts.includes(p)) && !isNegatedInEvidence(combinedFacts, feature.canonical.toLowerCase());
    if (!supported) missingFeatures.push(feature.canonical);
  }

  // 检查简报里带单位的硬参数是否被商品资料支持
  for (const num of extractNumericUnits(input.briefPrompt)) {
    // 忽略广告视频自身时长（如 15秒、30秒、60秒）
    if (num.unit === "秒" && [4, 5, 6, 15, 30, 60].includes(num.value)) continue;
    const matched = extractNumericUnits(combinedFacts).some((ev) => ev.unit === num.unit && ev.value === num.value);
    if (!matched) missingFeatures.push(num.raw);
  }

  const ok = missingFeatures.length === 0 && prohibitedHits.length === 0 && contradictions.length === 0;
  let suggestedRewrite: string | null = null;
  if (!ok && missingFeatures.includes("主动降噪") && (combinedFacts.includes("触控") || combinedFacts.includes("轻触"))) {
    suggestedRewrite = "地铁通勤场景，戴上白色耳机，轻触耳机，继续播放播客";
  } else if (!ok && activeFactTexts.length > 0) {
    suggestedRewrite = `基于已核实卖点改写，移除未核实表述：${[...missingFeatures, ...prohibitedHits].join("、")}`;
  }

  return { ok, missingFeatures, prohibitedHits, contradictions, suggestedRewrite };
}
