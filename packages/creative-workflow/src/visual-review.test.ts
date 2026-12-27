import { describe, expect, it } from "vitest";
import {
  computeVideoSampleTimestamps,
  decideRepairAction,
  evaluateVisualReviewFallback,
} from "./visual-review.js";

describe("P4 visual review policy and video frame sampling", () => {
  it("computes at least first, middle, and last sample timestamps for video review", () => {
    const ts5 = computeVideoSampleTimestamps(5);
    expect(ts5.length).toBeGreaterThanOrEqual(3);
    expect(ts5[0]).toBeLessThan(1);
    expect(ts5[1]).toBeCloseTo(2.5, 1);
    expect(ts5[ts5.length - 1]).toBeGreaterThan(4);
  });

  it("stops automatic repair on low confidence, locked shot, max rounds reached, unknown price, or over budget (T10)", () => {
    const baseReview = {
      id: "rev-1",
      runId: "run-1",
      shotId: "shot-2",
      revision: 1,
      stage: "FRAME" as const,
      verdict: "NEEDS_REPAIR" as const,
      confidence: 0.92,
      issues: [{ code: "COLOR_MISMATCH", category: "PRODUCT_COLOR" as const, severity: "error" as const, message: "耳机颜色为黑色，应为白色" }],
      evidence: ["商品真值图为白色"],
      suggestedFix: { visualDesc: "纯白色无线耳机特写" },
      sampledTimestampsSec: [],
      reviewerModelId: "vision-review-1",
      sourceJobId: "job-1",
      assetHash: "h1",
      createdAt: "2026-12-27T00:00:00.000Z",
    };

    // Normal high-confidence unlocked shot within rounds & budget -> AUTO_REPAIR
    expect(decideRepairAction({
      review: baseReview,
      shotLocked: false,
      completedRepairRounds: 0,
      maxRepairRounds: 2,
      estimatedRepairCents: 15,
      remainingBudgetCents: 100,
      pricingStatus: "KNOWN",
    })).toMatchObject({ decision: "AUTO_REPAIR" });

    // Low confidence -> MANUAL_REVIEW (no extra paid calls)
    expect(decideRepairAction({
      review: { ...baseReview, confidence: 0.45 },
      shotLocked: false,
      completedRepairRounds: 0,
      maxRepairRounds: 2,
      estimatedRepairCents: 15,
      remainingBudgetCents: 100,
      pricingStatus: "KNOWN",
    })).toMatchObject({ decision: "MANUAL_REVIEW", reason: "LOW_CONFIDENCE" });

    // Locked shot -> MANUAL_REVIEW
    expect(decideRepairAction({
      review: baseReview,
      shotLocked: true,
      completedRepairRounds: 0,
      maxRepairRounds: 2,
      estimatedRepairCents: 15,
      remainingBudgetCents: 100,
      pricingStatus: "KNOWN",
    })).toMatchObject({ decision: "MANUAL_REVIEW", reason: "SHOT_LOCKED" });

    // Max 2 rounds exceeded -> MANUAL_REVIEW
    expect(decideRepairAction({
      review: baseReview,
      shotLocked: false,
      completedRepairRounds: 2,
      maxRepairRounds: 2,
      estimatedRepairCents: 15,
      remainingBudgetCents: 100,
      pricingStatus: "KNOWN",
    })).toMatchObject({ decision: "MANUAL_REVIEW", reason: "MAX_REPAIR_ROUNDS_REACHED" });

    // Over budget -> MANUAL_REVIEW
    expect(decideRepairAction({
      review: baseReview,
      shotLocked: false,
      completedRepairRounds: 0,
      maxRepairRounds: 2,
      estimatedRepairCents: 120,
      remainingBudgetCents: 50,
      pricingStatus: "KNOWN",
    })).toMatchObject({ decision: "MANUAL_REVIEW", reason: "BUDGET_EXCEEDED" });

    // Unknown pricing -> MANUAL_REVIEW
    expect(decideRepairAction({
      review: baseReview,
      shotLocked: false,
      completedRepairRounds: 0,
      maxRepairRounds: 2,
      estimatedRepairCents: null,
      remainingBudgetCents: 100,
      pricingStatus: "UNKNOWN",
    })).toMatchObject({ decision: "MANUAL_REVIEW", reason: "PRICING_UNKNOWN" });
  });

  it("falls back to NEEDS_MANUAL_REVIEW when reviewer model is unavailable or times out", () => {
    const fallback = evaluateVisualReviewFallback({
      runId: "run-1",
      shotId: "shot-2",
      revision: 1,
      stage: "VIDEO",
      reason: "评审模型请求超时",
      sampledTimestampsSec: [0.2, 2.5, 4.7],
    });
    expect(fallback.verdict).toBe("NEEDS_MANUAL_REVIEW");
    expect(fallback.confidence).toBe(0);
    expect(fallback.issues[0]?.category).toBe("REVIEW_UNAVAILABLE");
  });
});
