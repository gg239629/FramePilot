import { describe, expect, it } from "vitest";
import { assembleCreativeContext, type ContextAssemblyInput } from "./context-budget.js";

function baseInput(overrides: Partial<ContextAssemblyInput> = {}): ContextAssemblyInput {
  return {
    projectId: "proj-1",
    versionId: "ver-a",
    branchId: "branch-a",
    step: "GENERATE_SCRIPT",
    model: {
      id: "gpt-4o-mini",
      supportsVision: true,
      contextWindowTokens: 4096,
    },
    outputReserveTokens: 800,
    systemConstraints: "你是广告导演。只使用已核实商品事实。",
    verifiedFacts: ["MetroPods M1 纯白色机身", "支持触控播放"],
    prohibitedClaims: ["全网第一", "主动降噪 50dB"],
    userInstruction: "地铁通勤场景，轻触耳机继续听播客",
    platform: "抖音",
    totalDurationSec: 15,
    confirmedShots: [
      { shotId: "shot-1", revision: 1, visualDesc: "地铁车厢站立", motionPrompt: "平稳推镜", dialogue: "早高峰太挤", locked: true },
    ],
    evidenceHits: [
      { chunkId: "ev-1", documentId: "doc-1", version: 1, sourceTitle: "M1 资料 v1", text: "白色机身，支持触控播放", category: "PRODUCT_FACT" },
    ],
    references: [
      { kind: "asset", id: "11111111-1111-4111-8111-111111111111", role: "product", description: "白色耳机商品图", base64Preview: "data:image/png;base64,AAAA" },
      { kind: "asset", id: "22222222-2222-4222-8222-222222222222", role: "actor", description: "通勤女演员", base64Preview: "data:image/png;base64,BBBB" },
    ],
    branchHistory: [
      { id: "h-a-1", branchId: "branch-a", versionId: "ver-a", kind: "USER_INSTRUCTION", sourceVersion: 1, text: "A分支独有线索：早高峰换乘2号线" },
      { id: "h-b-leak", branchId: "branch-b", versionId: "ver-b", kind: "USER_INSTRUCTION", sourceVersion: 1, text: "B分支独有线索：操场夜跑挥汗如雨" },
    ],
    lowPriorityItems: [],
    ...overrides,
  };
}

describe("P2 branch context isolation and token budget assembly", () => {
  it("isolates branch A and branch B history so unique branch cues never leak across branches", () => {
    const resA = assembleCreativeContext(baseInput({ branchId: "branch-a", versionId: "ver-a" }));
    expect(resA.ok).toBe(true);
    if (!resA.ok) return;
    expect(resA.promptPayload).toContain("早高峰换乘2号线");
    expect(resA.promptPayload).not.toContain("操场夜跑挥汗如雨");
    expect(resA.audit.droppedIds).toContain("h-b-leak");

    const resB = assembleCreativeContext(baseInput({ branchId: "branch-b", versionId: "ver-b" }));
    expect(resB.ok).toBe(true);
    if (!resB.ok) return;
    expect(resB.promptPayload).toContain("操场夜跑挥汗如雨");
    expect(resB.promptPayload).not.toContain("早高峰换乘2号线");
    // Shared product asset stays present in both branches
    expect(resA.images.some((img) => img.id === "11111111-1111-4111-8111-111111111111")).toBe(true);
    expect(resB.images.some((img) => img.id === "11111111-1111-4111-8111-111111111111")).toBe(true);
  });

  it("preserves prohibited claims and verified facts under huge low-priority history by summarizing then dropping", () => {
    const hugeLowPriority = Array.from({ length: 20 }, (_, i) => ({
      id: `draft-${i}`,
      sourceVersion: 1,
      kind: "EARLY_DRAFT" as const,
      text: `早期草稿第 ${i} 版：` + "这是一个很长的历史草稿描述用于撑爆上下文预算。".repeat(40),
    }));

    const res = assembleCreativeContext(baseInput({
      model: { id: "small-model", supportsVision: true, contextWindowTokens: 3200 },
      lowPriorityItems: hugeLowPriority,
    }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.promptPayload).toContain("全网第一");
    expect(res.promptPayload).toContain("MetroPods M1 纯白色机身");
    expect(res.audit.droppedIds.length).toBeGreaterThan(0);
    expect(res.audit.estimatedTokens).toBeLessThanOrEqual(res.audit.inputBudget);
    // Audit never leaks image base64 or secrets
    const auditJson = JSON.stringify(res.audit);
    expect(auditJson).not.toContain("data:image/png;base64");
  });

  it("stops instead of truncating required constraints when required tier alone exceeds budget", () => {
    const res = assembleCreativeContext(baseInput({
      model: { id: "tiny-model", supportsVision: false, contextWindowTokens: 1024 },
      outputReserveTokens: 700,
      userInstruction: "超长必备指令".repeat(400),
    }));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("REQUIRED_CONTEXT_EXCEEDS_BUDGET");
    }
  });

  it("recalculates budget on model switch, drops image payloads for text-only models, and caps deduplicated images at 6", () => {
    const manyRefs = Array.from({ length: 8 }, (_, i) => ({
      kind: "asset" as const,
      id: `00000000-0000-4000-8000-00000000000${i}`,
      role: (i === 0 ? "product" : "scene") as "product" | "scene",
      description: `参考图描述 ${i}`,
      base64Preview: `data:image/png;base64,IMG${i}`,
    }));
    // Add duplicate of ref 0 to confirm deduplication
    manyRefs.push({ ...manyRefs[0]! });

    const textOnly = assembleCreativeContext(baseInput({
      model: { id: "deepseek-text", supportsVision: false, contextWindowTokens: 8192 },
      references: manyRefs,
    }));
    expect(textOnly.ok).toBe(true);
    if (!textOnly.ok) return;
    expect(textOnly.images).toHaveLength(0);
    expect(textOnly.audit.visionTokens).toBe(0);
    expect(textOnly.audit.textOnlyDowngraded).toBe(true);
    expect(textOnly.promptPayload).toContain("参考图描述 0");

    const vision = assembleCreativeContext(baseInput({
      model: { id: "gpt-4o", supportsVision: true, contextWindowTokens: 16384 },
      references: manyRefs,
    }));
    expect(vision.ok).toBe(true);
    if (!vision.ok) return;
    expect(vision.images).toHaveLength(6);
    expect(vision.audit.visionTokens).toBeGreaterThan(0);
    expect(vision.audit.inputBudget).toBeGreaterThan(textOnly.audit.inputBudget);
  });

  it("produces deterministic ordering & version-bound summary hashes that invalidate when source changes", () => {
    const item = { id: "hist-1", sourceVersion: 1, kind: "HISTORICAL_REVIEW" as const, text: "镜头 2 背景略暗，建议提亮并突出白色耳机外壳纹理。".repeat(25) };
    const first = assembleCreativeContext(baseInput({ lowPriorityItems: [item] }));
    const second = assembleCreativeContext(baseInput({ lowPriorityItems: [item] }));
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.audit.contextVersion).toBe(second.audit.contextVersion);
    expect(first.promptPayload).toBe(second.promptPayload);
    expect(first.audit.summaryVersionHashes).toEqual(second.audit.summaryVersionHashes);

    // Source version change invalidates summary hash & contextVersion
    const modified = assembleCreativeContext(baseInput({
      lowPriorityItems: [{ ...item, sourceVersion: 2, text: "更新后的评审：商品颜色已修复为纯白色。".repeat(25) }],
    }));
    expect(modified.ok).toBe(true);
    if (!modified.ok) return;
    expect(modified.audit.contextVersion).not.toBe(first.audit.contextVersion);
  });
});
