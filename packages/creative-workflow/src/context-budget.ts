import { createHash } from "node:crypto";
import { MAX_CANVAS_NODE_REFERENCES, type ContextBudgetAudit } from "@ecomgen/contracts";

export interface ContextModelSpec {
  id: string;
  supportsVision: boolean;
  contextWindowTokens?: number;
}

export interface ContextReferenceItem {
  kind: "asset" | "output" | "canvas" | "portrait" | "face";
  id: string;
  role: "actor" | "product" | "scene";
  description: string;
  /** 仅用于构造模型输入引用定位；绝不写入审计日志。 */
  storagePath?: string;
  base64Preview?: string;
}

export interface ContextConfirmedShot {
  shotId: string;
  revision: number;
  visualDesc: string;
  motionPrompt: string;
  dialogue: string;
  locked?: boolean;
  evidenceIds?: string[];
}

export interface ContextEvidenceItem {
  chunkId: string;
  documentId: string;
  version: number;
  sourceTitle: string;
  text: string;
  category: string;
}

export interface ContextBranchHistoryItem {
  id: string;
  branchId: string;
  versionId: string;
  kind: string;
  sourceVersion: number;
  shotId?: string | null;
  text: string;
}

export interface ContextLowPriorityItem {
  id: string;
  sourceVersion: number;
  kind: "EARLY_DRAFT" | "HISTORICAL_REVIEW" | "SIMILAR_MATERIAL";
  text: string;
}

export interface ContextAssemblyInput {
  projectId: string;
  versionId: string;
  branchId: string;
  step: "GENERATE_SCRIPT" | "REVISE_SCRIPT" | "REVIEW_SHOT" | "REPAIR_SHOT";
  currentShotId?: string | null;
  model: ContextModelSpec;
  outputReserveTokens?: number;
  protocolOverheadTokens?: number;
  safetyMarginRatio?: number;
  systemConstraints: string;
  verifiedFacts: readonly string[];
  prohibitedClaims: readonly string[];
  userInstruction: string;
  platform: string;
  totalDurationSec: number;
  confirmedShots: readonly ContextConfirmedShot[];
  evidenceHits: readonly ContextEvidenceItem[];
  references: readonly ContextReferenceItem[];
  branchHistory: readonly ContextBranchHistoryItem[];
  lowPriorityItems: readonly ContextLowPriorityItem[];
}

export interface ContextImagePayload {
  order: number;
  kind: ContextReferenceItem["kind"];
  id: string;
  role: ContextReferenceItem["role"];
  description: string;
  storagePath?: string;
}

export type ContextAssemblyResult =
  | {
    ok: true;
    promptPayload: string;
    images: ContextImagePayload[];
    audit: ContextBudgetAudit;
  }
  | {
    ok: false;
    code: "REQUIRED_CONTEXT_EXCEEDS_BUDGET";
    message: string;
    audit: ContextBudgetAudit;
  };

const DEFAULT_CONTEXT_WINDOWS: ReadonlyArray<{ match: RegExp; tokens: number; visionPerImage: number }> = [
  { match: /gemini/i, tokens: 128_000, visionPerImage: 258 },
  { match: /gpt-4o|gpt-4\.1|gpt-5/i, tokens: 128_000, visionPerImage: 765 },
  { match: /qwen|glm|deepseek/i, tokens: 32_768, visionPerImage: 512 },
];

function resolveModelWindow(model: ContextModelSpec): {
  contextWindow: number;
  visionTokensPerImage: number;
  countingMethod: "exact" | "estimated";
} {
  const matched = DEFAULT_CONTEXT_WINDOWS.find((entry) => entry.match.test(model.id));
  const contextWindow = model.contextWindowTokens ?? matched?.tokens ?? 16_384;
  const visionTokensPerImage = matched?.visionPerImage ?? 640;
  // 无原生 BPE tokenizer 时一律诚实标为 estimated 并施加保守系数
  return { contextWindow, visionTokensPerImage, countingMethod: "estimated" };
}

/**
 * 适配模型的保守 Token 估算：对中文字符、英文单词、JSON 结构符分别计费并乘以 1.15 安全系数，
 * 避免真实请求溢出上下文窗口。
 */
export function countTokensForModel(text: string, modelId: string): number {
  if (!text) return 0;
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const nonCjk = text.replace(/[\u4e00-\u9fff]/g, " ");
  const asciiWords = (nonCjk.match(/[a-zA-Z0-9_]+/g) ?? []).length;
  const punctuation = (nonCjk.match(/[^\s\w]/g) ?? []).length;
  const isCjkDenseTokenizer = /qwen|glm|deepseek/i.test(modelId);
  const cjkFactor = isCjkDenseTokenizer ? 0.7 : 0.95;
  return Math.ceil((cjk * cjkFactor + asciiWords * 1.35 + punctuation * 0.5) * 1.15);
}

/**
 * 确定性版本绑定摘要：基于 (id, sourceVersion, contentHash) 生成固定格式摘要；
 * 源内容或版本变更时哈希随之变化，保证摘要重新计算而不会沿用过期摘要。
 */
function summarizeVersionBound(item: { id: string; sourceVersion: number; text: string }, maxChars = 120): {
  summary: string;
  versionHash: string;
} {
  const clean = item.text.replace(/\s+/g, " ").trim();
  const versionHash = createHash("sha256")
    .update(`${item.id}:v${item.sourceVersion}:${clean}`)
    .digest("hex")
    .slice(0, 16);
  const clipped = clean.length <= maxChars ? clean : `${clean.slice(0, maxChars)}…（原记录 ${item.id} v${item.sourceVersion}）`;
  return { summary: clipped, versionHash };
}

interface ContextBlock {
  id: string;
  tier: "REQUIRED" | "HIGH" | "MEDIUM" | "LOW";
  text: string;
  sourceVersion?: number;
  summarizable?: boolean;
}

/**
 * 独立上下文组装模块（供剧本、改稿、评审、修复共用）：
 * - 严格按 (projectId + versionId + branchId) 隔离分支历史；
 * - 按 4 级优先级在模型输入预算内确定性装配，禁止截断 MUST_KEEP 约束；
 * - 视觉输入单独计入预算，纯文本模型绝不携带图片载荷；
 * - 审计记录绝不包含密钥、图片 Base64 或原始私密素材。
 */
export function assembleCreativeContext(input: ContextAssemblyInput): ContextAssemblyResult {
  const { contextWindow, visionTokensPerImage, countingMethod } = resolveModelWindow(input.model);
  const outputReserve = input.outputReserveTokens ?? Math.min(2048, Math.floor(contextWindow * 0.2));
  const protocolOverhead = input.protocolOverheadTokens ?? 256;
  const safetyMargin = Math.max(128, Math.floor(contextWindow * (input.safetyMarginRatio ?? 0.05)));
  const totalInputBudget = Math.max(0, contextWindow - outputReserve - protocolOverhead - safetyMargin);

  // 1. 参考图去重（按角色优先：product -> actor -> scene），上限 6 张，保持图文顺序一致
  const roleOrder: Record<ContextReferenceItem["role"], number> = { product: 0, actor: 1, scene: 2 };
  const dedupedRefs: ContextReferenceItem[] = [];
  const seenRefKeys = new Set<string>();
  const sortedRefs = [...input.references].sort(
    (a, b) => roleOrder[a.role] - roleOrder[b.role],
  );
  const droppedIds: string[] = [];
  const reasons: string[] = [];

  for (const ref of sortedRefs) {
    const key = `${ref.kind}:${ref.id}`;
    if (seenRefKeys.has(key)) {
      droppedIds.push(`ref-dup:${key}`);
      reasons.push(`去重重复参考图 ${key}`);
      continue;
    }
    if (dedupedRefs.length >= MAX_CANVAS_NODE_REFERENCES) {
      droppedIds.push(`ref-cap:${key}`);
      reasons.push(`超出单节点 ${MAX_CANVAS_NODE_REFERENCES} 张参考图上限，裁剪 ${key}`);
      continue;
    }
    seenRefKeys.add(key);
    dedupedRefs.push(ref);
  }

  const textOnlyDowngraded = !input.model.supportsVision && dedupedRefs.length > 0;
  let activeImages: ContextImagePayload[] = input.model.supportsVision
    ? dedupedRefs.map((ref, idx) => ({
      order: idx + 1,
      kind: ref.kind,
      id: ref.id,
      role: ref.role,
      description: ref.description,
      storagePath: ref.storagePath,
    }))
    : [];
  if (textOnlyDowngraded) {
    reasons.push(`模型 ${input.model.id} 不支持视觉，已降级为纯文本素材描述（0 张图片载荷）`);
  }

  // 2. 分支历史严格隔离：过滤不属于当前 (versionId, branchId) 的记录
  const scopedHistory: ContextBranchHistoryItem[] = [];
  for (const item of input.branchHistory) {
    if (item.branchId !== input.branchId || item.versionId !== input.versionId) {
      droppedIds.push(item.id);
      reasons.push(`分支隔离：丢弃非当前分支记录 ${item.id}（${item.versionId}/${item.branchId}）`);
      continue;
    }
    scopedHistory.push(item);
  }

  // 3. 构造四级优先级块（确定性顺序）
  const requiredBlocks: ContextBlock[] = [
    { id: "req:system", tier: "REQUIRED", text: `[系统约束]\n${input.systemConstraints.trim()}` },
    { id: "req:meta", tier: "REQUIRED", text: `[投放参数]\n平台=${input.platform}；总时长=${input.totalDurationSec}秒；分支=${input.versionId}/${input.branchId}；步骤=${input.step}` },
    { id: "req:facts", tier: "REQUIRED", text: `[已核实商品事实]\n${input.verifiedFacts.length ? input.verifiedFacts.map((f) => `- ${f}`).join("\n") : "- 无"}` },
    { id: "req:prohibited", tier: "REQUIRED", text: `[禁用声明（硬约束）]\n${input.prohibitedClaims.length ? input.prohibitedClaims.map((p) => `- ${p}`).join("\n") : "- 无"}` },
    { id: "req:instruction", tier: "REQUIRED", text: `[本次用户指令]\n${input.userInstruction.trim()}` },
  ];

  const highBlocks: ContextBlock[] = [];
  for (const ev of input.evidenceHits) {
    highBlocks.push({
      id: `ev:${ev.chunkId}:v${ev.version}`,
      tier: "HIGH",
      sourceVersion: ev.version,
      text: `[证据 ${ev.chunkId} | ${ev.sourceTitle} v${ev.version} | ${ev.category}]\n${ev.text}`,
    });
  }
  for (const shot of input.confirmedShots) {
    const isCurrent = input.currentShotId === shot.shotId;
    const tag = isCurrent ? "当前镜头" : shot.locked ? "已锁定分镜" : "已确认分镜";
    highBlocks.push({
      id: `shot:${shot.shotId}:r${shot.revision}`,
      tier: "HIGH",
      sourceVersion: shot.revision,
      text: `[${tag} ${shot.shotId} r${shot.revision}${shot.locked ? " LOCKED" : ""}] 画面=${shot.visualDesc}；运镜=${shot.motionPrompt}；台词=${shot.dialogue}${shot.evidenceIds?.length ? `；证据=${shot.evidenceIds.join(",")}` : ""}`,
    });
  }

  const mediumBlocks: ContextBlock[] = [];
  for (const [idx, ref] of dedupedRefs.entries()) {
    mediumBlocks.push({
      id: `ref:${ref.kind}:${ref.id}`,
      tier: "MEDIUM",
      text: `[参考素材 #${idx + 1} (${ref.role})] ${ref.description}`,
    });
  }
  for (const h of scopedHistory) {
    mediumBlocks.push({
      id: h.id,
      tier: "MEDIUM",
      sourceVersion: h.sourceVersion,
      summarizable: true,
      text: `[分支记录 ${h.kind} v${h.sourceVersion}] ${h.text}`,
    });
  }

  const lowBlocks: ContextBlock[] = input.lowPriorityItems.map((item) => ({
    id: item.id,
    tier: "LOW",
    sourceVersion: item.sourceVersion,
    summarizable: true,
    text: `[历史参考 ${item.kind} v${item.sourceVersion}] ${item.text}`,
  }));

  // 4. 先校验 MUST_KEEP：超预算直接停止，绝不静默截断关键约束
  let usedTokens = 0;
  const includedIds: string[] = [];
  const assembledTexts: string[] = [];
  const summaryVersionHashes: Record<string, string> = {};

  for (const block of requiredBlocks) {
    const cost = countTokensForModel(block.text, input.model.id);
    usedTokens += cost;
    includedIds.push(block.id);
    assembledTexts.push(block.text);
  }

  if (usedTokens > totalInputBudget) {
    const audit = buildAudit({
      modelId: input.model.id,
      inputBudget: totalInputBudget,
      estimatedTokens: usedTokens,
      countingMethod,
      includedIds,
      droppedIds: [...droppedIds, ...highBlocks.map((b) => b.id), ...mediumBlocks.map((b) => b.id), ...lowBlocks.map((b) => b.id)],
      reason: [...reasons, `必须保留约束占用 ${usedTokens} tokens，超过模型输入预算 ${totalInputBudget} tokens，已停止组装`],
      visionTokens: 0,
      imageCount: 0,
      textOnlyDowngraded,
      summaryVersionHashes,
      payloadFingerprintSource: assembledTexts.join("\n"),
    });
    return {
      ok: false,
      code: "REQUIRED_CONTEXT_EXCEEDS_BUDGET",
      message: `必需上下文（${usedTokens} tokens）超出模型 ${input.model.id} 可用输入预算（${totalInputBudget} tokens），请缩小指令或切换更大上下文窗口的模型`,
      audit,
    };
  }

  // 5. 预留视觉输入预算；若图片预算挤压导致文本放不下，优先裁剪低优先级图片后再放文本
  let visionTokens = activeImages.length * visionTokensPerImage;
  while (activeImages.length > 0 && usedTokens + visionTokens > totalInputBudget) {
    const popped = activeImages.pop()!;
    droppedIds.push(`vision-budget:${popped.kind}:${popped.id}`);
    reasons.push(`视觉预算不足，移除参考图 ${popped.kind}:${popped.id}`);
    visionTokens = activeImages.length * visionTokensPerImage;
  }
  usedTokens += visionTokens;

  // 6. 按 HIGH -> MEDIUM -> LOW 装填；可摘要项超预算时先摘要再决定保留或裁剪
  for (const block of [...highBlocks, ...mediumBlocks, ...lowBlocks]) {
    const fullCost = countTokensForModel(block.text, input.model.id);
    if (usedTokens + fullCost <= totalInputBudget) {
      usedTokens += fullCost;
      includedIds.push(block.id);
      assembledTexts.push(block.text);
      continue;
    }
    if (block.summarizable) {
      const { summary, versionHash } = summarizeVersionBound({
        id: block.id,
        sourceVersion: block.sourceVersion ?? 1,
        text: block.text,
      });
      const summaryText = `[摘要:${block.id}#${versionHash}] ${summary}`;
      const summaryCost = countTokensForModel(summaryText, input.model.id);
      if (usedTokens + summaryCost <= totalInputBudget) {
        usedTokens += summaryCost;
        includedIds.push(`${block.id}:summary`);
        summaryVersionHashes[block.id] = versionHash;
        assembledTexts.push(summaryText);
        reasons.push(`超出预算，已将 ${block.id} 压缩为版本绑定摘要（#${versionHash}）`);
        continue;
      }
    }
    droppedIds.push(block.id);
    reasons.push(`超出输入预算（${totalInputBudget} tokens），裁剪 ${block.tier} 项 ${block.id}`);
  }

  const promptPayload = assembledTexts.join("\n\n");
  const audit = buildAudit({
    modelId: input.model.id,
    inputBudget: totalInputBudget,
    estimatedTokens: usedTokens,
    countingMethod,
    includedIds,
    droppedIds,
    reason: reasons,
    visionTokens,
    imageCount: activeImages.length,
    textOnlyDowngraded,
    summaryVersionHashes,
    payloadFingerprintSource: `${promptPayload}|images:${activeImages.map((i) => `${i.kind}:${i.id}`).join(",")}`,
  });

  return { ok: true, promptPayload, images: activeImages, audit };
}

function buildAudit(params: {
  modelId: string;
  inputBudget: number;
  estimatedTokens: number;
  countingMethod: "exact" | "estimated";
  includedIds: string[];
  droppedIds: string[];
  reason: string[];
  visionTokens: number;
  imageCount: number;
  textOnlyDowngraded: boolean;
  summaryVersionHashes: Record<string, string>;
  payloadFingerprintSource: string;
}): ContextBudgetAudit {
  const contextVersion = createHash("sha256")
    .update(`${params.modelId}|${params.inputBudget}|${params.payloadFingerprintSource}`)
    .digest("hex")
    .slice(0, 16);
  return {
    contextVersion,
    modelId: params.modelId,
    inputBudget: params.inputBudget,
    estimatedTokens: params.estimatedTokens,
    countingMethod: params.countingMethod,
    includedIds: params.includedIds,
    droppedIds: params.droppedIds,
    reason: params.reason,
    visionTokens: params.visionTokens,
    imageCount: params.imageCount,
    textOnlyDowngraded: params.textOnlyDowngraded,
    summaryVersionHashes: params.summaryVersionHashes,
  };
}
