import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  VisualReviewModelOutput,
  type CreativeReview,
  type CreativeReviewIssue,
  type ReviewStage,
  type ReviewVerdict,
} from "@ecomgen/contracts";
import { createAgent, type ReasoningModel } from "@ecomgen/agent";

export type VisionImageContent = { type: "image"; mimeType: string; data: string };

const execFileAsync = promisify(execFile);

export const MIN_AUTO_REPAIR_CONFIDENCE = 0.7;
export const DEFAULT_MAX_REPAIR_ROUNDS = 2;

/**
 * 计算视频抽帧采样时间点（至少包含首、中、尾 3 帧），记录采样时刻以便审计说明「仅代表采样画面」。
 */
export function computeVideoSampleTimestamps(durationSec: number): number[] {
  const safeDuration = Math.max(1, durationSec);
  const first = Number(Math.min(0.2, safeDuration * 0.05).toFixed(2));
  const middle = Number((safeDuration / 2).toFixed(2));
  const last = Number(Math.max(first + 0.1, safeDuration - Math.min(0.3, safeDuration * 0.08)).toFixed(2));
  return [...new Set([first, middle, last])].sort((a, b) => a - b);
}

export type VideoFrameExtractionResult =
  | { ok: true; frames: Array<{ timestampSec: number; png: Buffer }> }
  | { ok: false; reason: "FFMPEG_NOT_AVAILABLE" | "EXTRACT_FAILED"; message: string };

/**
 * 使用本地 FFmpeg 对视频按指定时间戳抽帧（至少首、中、尾 3 帧）。
 * 本机缺少 FFmpeg 时明确返回 FFMPEG_NOT_AVAILABLE，交由上层转人工确认，绝不伪造通过。
 */
export async function extractVideoSampleFrames(
  videoAbsolutePath: string,
  durationSec: number,
  options?: { ffmpegBin?: string; timeoutMs?: number; materialReview?: boolean },
): Promise<VideoFrameExtractionResult> {
  const ffmpegBin = options?.ffmpegBin ?? process.env.FFMPEG_PATH ?? "ffmpeg";
  const timeoutMs = options?.timeoutMs ?? 20_000;
  const timestamps = computeVideoSampleTimestamps(durationSec);
  if (options?.materialReview) {
    for (const second of [1.5, 2.9, 5, 8]) {
      if (second < durationSec - 0.2 && timestamps.every(t => Math.abs(t - second) > 0.25)) timestamps.push(second);
    }
    timestamps.sort((a, b) => a - b);
  }
  const tempDir = await mkdtemp(join(tmpdir(), "framepilot-vsample-"));
  try {
    const frames: Array<{ timestampSec: number; png: Buffer }> = [];
    for (let i = 0; i < timestamps.length; i++) {
      const ts = timestamps[i]!;
      const outPath = join(tempDir, `frame-${i}.png`);
      try {
        await execFileAsync(
          ffmpegBin,
          ["-nostdin", "-y", "-ss", String(ts),
            ...(options?.materialReview ? ["-protocol_whitelist", "file", "-format_whitelist", "mov", "-threads", "2"] : []),
            "-i", videoAbsolutePath, "-frames:v", "1",
            ...(options?.materialReview ? ["-vf", "scale=960:960:force_original_aspect_ratio=decrease"] : []),
            "-f", "image2", outPath],
          { timeout: timeoutMs, windowsHide: true },
        );
        const png = await readFile(outPath);
        if (png.byteLength > 0) frames.push({ timestampSec: ts, png });
      } catch (error) {
        const err = error as NodeJS.ErrnoException;
        if (err?.code === "ENOENT") {
          return {
            ok: false,
            reason: "FFMPEG_NOT_AVAILABLE",
            message: "未检测到本地 FFmpeg，无法自动抽帧评审视频（已保留原视频并转人工确认，详见部署说明）",
          };
        }
        return {
          ok: false,
          reason: "EXTRACT_FAILED",
          message: `视频抽帧失败（t=${ts}s）：${err?.message ?? String(error)}`,
        };
      }
    }
    if (frames.length === 0) {
      return { ok: false, reason: "EXTRACT_FAILED", message: "视频未抽取到有效帧" };
    }
    return { ok: true, frames };
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function evaluateVisualReviewFallback(input: {
  runId: string;
  shotId: string;
  revision: number;
  stage: ReviewStage;
  reason: string;
  sampledTimestampsSec?: number[];
}): Omit<CreativeReview, "id" | "createdAt"> {
  const issues: CreativeReviewIssue[] = [
    {
      code: "REVIEW_UNAVAILABLE",
      category: "REVIEW_UNAVAILABLE",
      severity: "warning",
      message: input.reason,
    },
  ];
  return {
    runId: input.runId,
    shotId: input.shotId,
    revision: input.revision,
    stage: input.stage,
    verdict: "NEEDS_MANUAL_REVIEW",
    confidence: 0,
    issues,
    evidence: [
      input.reason,
      ...(input.sampledTimestampsSec?.length
        ? [`已尝试采样时刻：${input.sampledTimestampsSec.join("s, ")}s（抽帧结果仅代表已采样画面）`]
        : []),
    ],
    suggestedFix: null,
    sampledTimestampsSec: input.sampledTimestampsSec ?? [],
    reviewerModelId: null,
    sourceJobId: null,
    assetHash: null,
  };
}

export interface RepairDecisionInput {
  review: Pick<CreativeReview, "verdict" | "confidence" | "issues" | "suggestedFix">;
  shotLocked: boolean;
  completedRepairRounds: number;
  maxRepairRounds: number;
  estimatedRepairCents: number | null;
  remainingBudgetCents: number | null;
  pricingStatus: "KNOWN" | "UNKNOWN";
}

export type RepairDecision =
  | { decision: "PASS" }
  | { decision: "AUTO_REPAIR"; suggestedFix: Record<string, unknown> | null }
  | {
    decision: "MANUAL_REVIEW";
    reason:
      | "REVIEW_REQUESTED_MANUAL"
      | "LOW_CONFIDENCE"
      | "SHOT_LOCKED"
      | "MAX_REPAIR_ROUNDS_REACHED"
      | "PRICING_UNKNOWN"
      | "BUDGET_EXCEEDED";
    message: string;
  };

/**
 * 视觉评审后的自动修复门控：
 * 只有 verdict=NEEDS_REPAIR、高置信（>=0.7）、镜头未锁定、修复轮次未超上限、价格已知且预算充足时才允许自动定向修复；
 * 任一条件不满足一律转人工处理，绝不产生额外付费调用。
 */
export function decideRepairAction(input: RepairDecisionInput): RepairDecision {
  if (input.review.verdict === "PASS") return { decision: "PASS" };
  if (input.review.verdict === "NEEDS_MANUAL_REVIEW") {
    return {
      decision: "MANUAL_REVIEW",
      reason: "REVIEW_REQUESTED_MANUAL",
      message: input.review.issues[0]?.message ?? "评审建议人工确认后再决定是否修复或放行",
    };
  }
  if (input.review.confidence < MIN_AUTO_REPAIR_CONFIDENCE) {
    return {
      decision: "MANUAL_REVIEW",
      reason: "LOW_CONFIDENCE",
      message: `评审置信度仅 ${(input.review.confidence * 100).toFixed(0)}%，低于自动修复阈值（70%），已停止自动修复并转人工确认`,
    };
  }
  if (input.shotLocked) {
    return {
      decision: "MANUAL_REVIEW",
      reason: "SHOT_LOCKED",
      message: "该镜头已被用户锁定，不得自动重写或重做，请解锁后手动决定",
    };
  }
  if (input.completedRepairRounds >= input.maxRepairRounds) {
    return {
      decision: "MANUAL_REVIEW",
      reason: "MAX_REPAIR_ROUNDS_REACHED",
      message: `该镜头已完成 ${input.completedRepairRounds} 轮自动修复（上限 ${input.maxRepairRounds} 轮），已停止自动修复并转人工处理`,
    };
  }
  if (input.pricingStatus === "UNKNOWN" || input.estimatedRepairCents === null) {
    return {
      decision: "MANUAL_REVIEW",
      reason: "PRICING_UNKNOWN",
      message: "当前模型缺少可靠单价，自动修复已暂停，请确认费用上限后手动触发",
    };
  }
  if (input.remainingBudgetCents !== null && input.estimatedRepairCents > input.remainingBudgetCents) {
    return {
      decision: "MANUAL_REVIEW",
      reason: "BUDGET_EXCEEDED",
      message: `自动修复预计需 ${input.estimatedRepairCents} 分，超出剩余预算 ${input.remainingBudgetCents} 分，已停止自动修复`,
    };
  }
  return { decision: "AUTO_REPAIR", suggestedFix: input.review.suggestedFix ?? null };
}

/**
 * 调用独立视觉评审模型（必须 supportsVision=true）对首帧或视频抽帧进行结构化质检。
 * 超时、模型不可用或解析失败时返回 NEEDS_MANUAL_REVIEW 兜底，保留原片段不报错丢弃。
 */
export async function reviewMediaWithVisionModel(params: {
  model: ReasoningModel;
  apiKey: string;
  runId: string;
  shotId: string;
  revision: number;
  stage: ReviewStage;
  productName: string;
  verifiedFacts: readonly string[];
  shotRequirement: { visualDesc: string; motionPrompt: string; dialogue: string };
  images: VisionImageContent[];
  sampledTimestampsSec?: number[];
  timeoutMs?: number;
}): Promise<{
  verdict: ReviewVerdict;
  confidence: number;
  issues: CreativeReviewIssue[];
  evidence: string[];
  suggestedFix: Record<string, unknown> | null;
  sampledTimestampsSec: number[];
}> {
  const sampledTimestampsSec = params.sampledTimestampsSec ?? [];
  if (!params.model.input?.includes("image")) {
    const fb = evaluateVisualReviewFallback({
      runId: params.runId,
      shotId: params.shotId,
      revision: params.revision,
      stage: params.stage,
      reason: "当前配置的评审模型不支持视觉输入，已转人工确认",
      sampledTimestampsSec,
    });
    return {
      verdict: fb.verdict,
      confidence: fb.confidence,
      issues: fb.issues,
      evidence: fb.evidence,
      suggestedFix: fb.suggestedFix,
      sampledTimestampsSec,
    };
  }

  try {
    const agent = createAgent({
      workflow: "COPYWRITE",
      model: params.model,
      apiKey: params.apiKey,
      tools: [],
      systemPrompt:
        "你是严格的商业广告视觉质检员。只返回 JSON。对比附图中的商品参考图、人物参考图与待检生成画面（视频为抽帧，仅代表已采样画面），核查：1) 商品颜色与形状是否与真值一致；2) 人物外观连续性；3) 场景与分镜描述匹配度；4) 画面内是否有违规或乱码可见文案；5) 是否有明显畸变异常。输出 verdict（PASS | NEEDS_REPAIR | NEEDS_MANUAL_REVIEW）、confidence（0..1）、issues、evidence 和 suggestedFix（仅针对问题字段给出修改建议）。证据不足时输出 NEEDS_MANUAL_REVIEW。",
      outputSchema: { name: "visual_review", schema: VisualReviewModelOutput },
    });

    const prompt = JSON.stringify({
      stage: params.stage,
      productName: params.productName,
      verifiedFacts: params.verifiedFacts,
      shotId: params.shotId,
      revision: params.revision,
      requirement: params.shotRequirement,
      sampledTimestampsSec,
      note: params.stage === "VIDEO" ? "附图后半段为视频按时间戳抽取的采样帧，结论仅代表已采样画面。" : "前图为商品/人物参考，末图为待检首帧。",
    });

    const timeoutMs = params.timeoutMs ?? 45_000;
    await Promise.race([
      agent.prompt(prompt, params.images),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("视觉评审模型响应超时")), timeoutMs)),
    ]);

    if (agent.state.errorMessage) {
      throw new Error(agent.state.errorMessage);
    }

    const lastAssistant = [...agent.state.messages].reverse().find((m) => m.role === "assistant");
    const rawText = lastAssistant && Array.isArray(lastAssistant.content)
      ? lastAssistant.content.filter((c): c is { type: "text"; text: string } => c.type === "text").map((c) => c.text).join("")
      : "";
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("视觉评审模型未返回合法 JSON");
    const parsed = JSON.parse(jsonMatch[0]) as VisualReviewModelOutput;

    const evidence = Array.isArray(parsed.evidence) ? parsed.evidence.map(String) : [];
    if (params.stage === "VIDEO" && sampledTimestampsSec.length > 0) {
      evidence.push(`视频抽帧采样时刻：${sampledTimestampsSec.join("s, ")}s（仅代表采样画面）`);
    }
    return {
      verdict: parsed.verdict === "PASS" || parsed.verdict === "NEEDS_REPAIR" || parsed.verdict === "NEEDS_MANUAL_REVIEW"
        ? parsed.verdict
        : "NEEDS_MANUAL_REVIEW",
      confidence: typeof parsed.confidence === "number" ? Math.min(1, Math.max(0, parsed.confidence)) : 0,
      issues: Array.isArray(parsed.issues) ? parsed.issues : [],
      evidence,
      suggestedFix: parsed.suggestedFix ?? null,
      sampledTimestampsSec,
    };
  } catch (error) {
    const fb = evaluateVisualReviewFallback({
      runId: params.runId,
      shotId: params.shotId,
      revision: params.revision,
      stage: params.stage,
      reason: error instanceof Error ? error.message : String(error),
      sampledTimestampsSec,
    });
    return {
      verdict: fb.verdict,
      confidence: fb.confidence,
      issues: fb.issues,
      evidence: fb.evidence,
      suggestedFix: fb.suggestedFix,
      sampledTimestampsSec,
    };
  }
}
