import type { CreativeRun } from "../../api/hooks/useCreativeRuns";
import type { ProjectTvcState, TvcShot, TvcVersion } from "./tvcStore";

interface ClipDeliveryAssessment {
  clipId: string;
  versionId: string;
  shot: TvcShot;
  shotIndex: number;
  hasVideo: boolean;
  isLockedReused: boolean;
  blockedReason: string | null;
  selectable: boolean;
}

function findShotReviewVerdict(
  runs: readonly CreativeRun[],
  branchId: string | undefined,
  shotId: string,
): { verdict: string | null; confidence: number | null; approved: boolean } {
  const matchingRuns = branchId
    ? runs.filter((r) => r.branchId === branchId)
    : runs;
  const candidateRuns = matchingRuns.length > 0 ? matchingRuns : runs;
  for (const run of candidateRuns) {
    const reviews = (run.reviews ?? []).filter((r) => r.shotId === shotId);
    if (reviews.length > 0) {
      const latest = reviews[reviews.length - 1]!;
      const stateRec = (run.state ?? {}) as Record<string, unknown>;
      const manualIds = Array.isArray(stateRec.manualDeliveryApprovedShotIds)
        ? (stateRec.manualDeliveryApprovedShotIds as string[])
        : [];
      const approvalRec =
        stateRec.approval && typeof stateRec.approval === "object"
          ? (stateRec.approval as { action?: unknown; approvedShotIds?: unknown })
          : null;
      const approvalIds =
        approvalRec?.action === "APPROVE_DELIVERY" && Array.isArray(approvalRec.approvedShotIds)
          ? (approvalRec.approvedShotIds as string[])
          : [];
      const legacyIds = Array.isArray(stateRec.deliveryApprovedShotIds)
        ? (stateRec.deliveryApprovedShotIds as string[])
        : [];
      return {
        verdict: latest.verdict,
        confidence: latest.confidence ?? null,
        approved:
          manualIds.includes(shotId) ||
          approvalIds.includes(shotId) ||
          legacyIds.includes(shotId),
      };
    }
  }
  return { verdict: null, confidence: null, approved: false };
}

/** 锁定复用的镜头继承主版评审。 */
export function resolveInheritedReview(
  version: TvcVersion,
  shot: TvcShot,
  runs: readonly CreativeRun[],
  state: ProjectTvcState,
): { verdict: string | null; confidence: number | null; approved: boolean } {
  const own = findShotReviewVerdict(runs, version.branchId, shot.id);
  if (own.verdict) return own;
  if (shot.reusedFromShotId && version.parentVersionId) {
    const master = state.versions.find((v) => v.id === version.parentVersionId);
    return findShotReviewVerdict(runs, master?.branchId, shot.reusedFromShotId);
  }
  return own;
}

/** 成片页和投放页共用的镜头可选条件。 */
export function assessClipForDelivery(
  version: TvcVersion,
  shot: TvcShot,
  shotIndex: number,
  runs: readonly CreativeRun[],
  state: ProjectTvcState,
): ClipDeliveryAssessment {
  const clipId = `clip:${version.id}:${shot.id}`;
  const hasVideo = Boolean(shot.videoUrl);
  const isLockedReused = Boolean(shot.locked && shot.reusedFromShotId);
  let blockedReason: string | null = null;

  if (shot.staleVideo) {
    blockedReason = "视频已过期";
  } else if (shot.reviewRequired) {
    blockedReason = "资料待复核";
  } else {
    const review = resolveInheritedReview(version, shot, runs, state);
    if (review.verdict && review.verdict !== "PASS" && !review.approved) {
      blockedReason = review.verdict === "NEEDS_REPAIR" ? "视觉评审需修复" : "视觉评审需人工确认";
    }
  }

  return {
    clipId,
    versionId: version.id,
    shot,
    shotIndex,
    hasVideo,
    isLockedReused,
    blockedReason,
    selectable: hasVideo && !blockedReason,
  };
}
