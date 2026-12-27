import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import {
  ConfirmCreativeRunInput,
  CreateCreativeRunInput,
  PatchCreativeRunShotInput,
  RepairCreativeRunInput,
  computeImpactedCanvasNodes,
  validateCanvasGraph,
  type CreativeRun,
  type CreativeSnapshot,
} from "@ecomgen/contracts";
import { requestFingerprint } from "@ecomgen/core";
import type { ApiContext } from "../context.js";
import { ApiError } from "../errors.js";
import { ensureProject, missing } from "../helpers.js";
import { parseBody } from "../http-input.js";
import { parameter } from "../input-normalizers.js";

function validateSnapshotOwnershipAndGraph(
  ctx: ApiContext,
  projectId: string,
  snapshot: CreativeSnapshot,
): void {
  const { repository, storage } = ctx;
  if (snapshot.projectId !== projectId) {
    throw new ApiError(400, "VALIDATION_ERROR", "快照中的 projectId 与请求路径不一致");
  }
  const graphCheck = validateCanvasGraph(snapshot.nodes, snapshot.edges);
  if (!graphCheck.valid) {
    throw new ApiError(
      400,
      "VALIDATION_ERROR",
      graphCheck.errors[0]?.message ?? "画布拓扑不合法",
      graphCheck.errors.map((err) => ({ path: err.nodeId ?? err.edgeId ?? "snapshot", reason: err.message })),
    );
  }
  for (const asset of snapshot.assets) {
    const resolved = repository.canvasReferencePath(
      projectId,
      { kind: asset.kind, id: asset.id, role: asset.role, description: asset.description ?? "" },
      storage,
    );
    if (!resolved) {
      throw new ApiError(400, "VALIDATION_ERROR", `素材 ${asset.id} 不存在或不属于当前项目`);
    }
  }
  for (const node of snapshot.nodes) {
    if (!node.reference) continue;
    const resolved = repository.canvasReferencePath(
      projectId,
      { kind: node.reference.kind, id: node.reference.id, role: node.materialRole ?? "scene", description: node.prompt },
      storage,
    );
    if (!resolved) {
      throw new ApiError(400, "VALIDATION_ERROR", `节点 ${node.id} 引用的素材 ${node.reference.id} 不属于当前项目或已失效`);
    }
  }
}

async function enqueueOrchestrateTick(
  ctx: ApiContext,
  run: CreativeRun,
  trigger: string,
  payloadExtra?: Record<string, unknown>,
): Promise<void> {
  const { repository, enqueueOrMarkFailed } = ctx;
  const job = repository.createJob({
    id: randomUUID(),
    projectId: run.projectId,
    storyboardItemId: null,
    type: "CREATIVE_ORCHESTRATE",
    input: {
      runId: run.id,
      threadId: run.threadId,
      snapshotRevision: run.snapshotRevision,
      trigger,
      ...payloadExtra,
    },
    estimatedCost: { status: "KNOWN", amountCents: 0, currency: run.budget.currency, units: { kind: "orchestrate" } },
  });
  await enqueueOrMarkFailed(job, "creative_orchestrate");
}

export function registerCreativeRunRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { repository, events, requestJobCancellation } = ctx;

  app.post("/api/v1/projects/:projectId/creative-runs", async (request, reply) => {
    const projectId = parameter(request, "projectId");
    ensureProject(repository, projectId);
    const body = parseBody(CreateCreativeRunInput, request.body);
    validateSnapshotOwnershipAndGraph(ctx, projectId, body.snapshot);

    const fingerprint = body.idempotencyKey
      ? requestFingerprint({ type: "CREATIVE_RUN", projectId, versionId: body.versionId, branchId: body.branchId, idempotencyKey: body.idempotencyKey })
      : null;
    if (fingerprint) {
      const existing = repository.findReusableCreativeRun(projectId, fingerprint);
      if (existing) return reply.code(200).send(existing);
    }

    const autoStart = body.autoStart !== false;
    const run = repository.createCreativeRun({
      projectId,
      versionId: body.versionId,
      branchId: body.branchId,
      snapshot: {
        ...body.snapshot,
        versionId: body.versionId,
        branchId: body.branchId,
        productId: body.productId ?? body.snapshot.productId ?? null,
        brandId: body.brandId ?? body.snapshot.brandId ?? null,
        rootNodeId: body.rootNodeId ?? body.snapshot.rootNodeId ?? null,
        targetNodeIds: body.targetNodeIds ?? body.snapshot.targetNodeIds,
        skipScript: body.skipScript ?? body.snapshot.skipScript,
      },
      status: autoStart ? "QUEUED" : "AWAITING_CONFIRMATION",
      pauseReason: autoStart ? null : "CONFIRM_SCRIPT_AND_BUDGET",
      pendingAction: autoStart ? null : {
        kind: "CONFIRM_SCRIPT_AND_BUDGET",
        expectedRevision: 1,
        budgetCapCents: body.snapshot.budget.capCents,
        currency: body.snapshot.budget.currency,
        message: "请确认剧本、分镜与本次费用上限后再进入付费生成。",
      },
      requestFingerprint: fingerprint,
    });

    repository.appendBranchHistory({
      projectId,
      versionId: body.versionId,
      branchId: body.branchId,
      runId: run.id,
      kind: "USER_INSTRUCTION",
      shotId: null,
      sourceVersion: 1,
      content: { prompt: body.snapshot.brief.prompt, platform: body.snapshot.brief.platform, durationSec: body.snapshot.brief.durationSec },
    });

    if (autoStart) {
      await enqueueOrchestrateTick(ctx, run, "START");
    }
    await events.publish(projectId, "creative-run.updated", { id: run.id, status: run.status });
    return reply.code(201).send(run);
  });

  app.get("/api/v1/projects/:projectId/creative-runs", async (request) => {
    const projectId = parameter(request, "projectId");
    ensureProject(repository, projectId);
    const query = (request.query ?? {}) as { versionId?: string; branchId?: string };
    return {
      items: repository.listCreativeRuns(projectId, {
        versionId: typeof query.versionId === "string" && query.versionId.trim() ? query.versionId.trim() : undefined,
        branchId: typeof query.branchId === "string" && query.branchId.trim() ? query.branchId.trim() : undefined,
      }),
    };
  });

  app.get("/api/v1/creative-runs/:runId", async (request) => {
    const runId = parameter(request, "runId");
    const run = repository.getCreativeRun(runId);
    if (!run) missing("creative run", runId);
    return run;
  });

  app.post("/api/v1/creative-runs/:runId/confirm", async (request) => {
    const runId = parameter(request, "runId");
    const body = parseBody(ConfirmCreativeRunInput, request.body);
    const action = body.action ?? "CONFIRM";

    let shouldEnqueue = false;
    let updatedRun: CreativeRun | undefined;
    let enqueuePayload: Record<string, unknown> = { action };

    const outcome = repository.recordIdempotentAction<{ runId: string; snapshotRevision: number; action: string }>({
      runId,
      operation: `CONFIRM:${action}`,
      idempotencyKey: body.idempotencyKey,
      expectedRevision: body.expectedRevision,
      apply: (current) => {
        if (current.status === "CANCELLED" || current.status === "SUCCEEDED") {
          throw new ApiError(409, "CONFLICT", `当前运行状态为 ${current.status}，无法确认`);
        }
        const nextSnapshot: CreativeSnapshot = structuredClone(current.snapshot);
        if (body.budgetCapCents !== undefined) nextSnapshot.budget.capCents = body.budgetCapCents;
        if (body.budgetCurrency !== undefined) nextSnapshot.budget.currency = body.budgetCurrency;
        if (action === "REWRITE_BRIEF" && body.rewrittenPrompt?.trim()) {
          nextSnapshot.brief.prompt = body.rewrittenPrompt.trim();
        }

        const nextState: Record<string, unknown> = {
          approval: {
            action,
            approvedAt: new Date().toISOString(),
            idempotencyKey: body.idempotencyKey,
            budgetCapCents: nextSnapshot.budget.capCents,
            approvedShotIds: body.approvedShotIds ?? [],
            note: body.note ?? null,
          },
          ...(action === "SUPPLEMENT_EVIDENCE" && body.supplementText ? {
            pendingSupplement: { title: body.supplementTitle ?? "用户补充证据", text: body.supplementText },
          } : {}),
          ...(action === "APPROVE_DELIVERY" ? {
            manualDeliveryApproved: true,
            manualDeliveryApprovedShotIds: body.approvedShotIds ?? [],
            manualDeliveryNote: body.note ?? null,
          } : {}),
        };

        const nextStatus = action === "APPROVE_DELIVERY" ? "SUCCEEDED" : "RUNNING";
        updatedRun = repository.updateCreativeRun(current.id, {
          status: nextStatus,
          pauseReason: null,
          pendingAction: null,
          snapshot: nextSnapshot,
          state: nextState,
          budgetCapCents: nextSnapshot.budget.capCents,
          budgetCurrency: nextSnapshot.budget.currency,
          bumpRevision: true,
        })!;
        shouldEnqueue = nextStatus === "RUNNING";
        enqueuePayload = {
          action,
          supplementText: body.supplementText ?? null,
          supplementTitle: body.supplementTitle ?? null,
          rewrittenPrompt: body.rewrittenPrompt ?? null,
        };
        return { runId: updatedRun.id, snapshotRevision: updatedRun.snapshotRevision, action };
      },
    });

    if (outcome.kind === "missing") missing("creative run", runId);
    if (outcome.kind === "conflict") {
      throw new ApiError(409, "CONFLICT", `运行版本已变更为 ${outcome.currentRevision}，请刷新后重新确认`, [
        { path: "expectedRevision", reason: `server revision is ${outcome.currentRevision}` },
      ]);
    }
    const latest = updatedRun ?? repository.getCreativeRun(runId)!;
    if (outcome.kind === "applied" && shouldEnqueue) {
      await enqueueOrchestrateTick(ctx, latest, `CONFIRM_${action}`, enqueuePayload);
      await events.publish(latest.projectId, "creative-run.updated", { id: latest.id, status: latest.status });
    }
    return latest;
  });

  app.post("/api/v1/creative-runs/:runId/pause", async (request) => {
    const runId = parameter(request, "runId");
    const run = repository.getCreativeRun(runId);
    if (!run) missing("creative run", runId);
    if (run.status === "CANCELLED" || run.status === "SUCCEEDED") {
      throw new ApiError(409, "CONFLICT", `当前状态为 ${run.status}，无法暂停`);
    }
    const paused = repository.updateCreativeRun(runId, {
      status: "PAUSED",
      pauseReason: "USER_PAUSED",
      pendingAction: { kind: "USER_PAUSED", message: "用户已手动暂停运行，可随时恢复。" },
    })!;
    await events.publish(paused.projectId, "creative-run.updated", { id: paused.id, status: paused.status });
    return paused;
  });

  app.post("/api/v1/creative-runs/:runId/resume", async (request) => {
    const runId = parameter(request, "runId");
    const run = repository.getCreativeRun(runId);
    if (!run) missing("creative run", runId);
    if (run.status === "CANCELLED" || run.status === "SUCCEEDED") {
      throw new ApiError(409, "CONFLICT", `当前状态为 ${run.status}，无法恢复`);
    }
    if (run.status === "AWAITING_CONFIRMATION" || run.status === "AWAITING_EVIDENCE" || run.status === "AWAITING_MANUAL_REVIEW") {
      throw new ApiError(409, "CONFLICT", `当前处于 ${run.status}，请通过 confirm 接口完成确认后再继续`);
    }
    const resumed = repository.updateCreativeRun(runId, {
      status: "RUNNING",
      pauseReason: null,
      pendingAction: null,
    })!;
    await enqueueOrchestrateTick(ctx, resumed, "RESUME");
    await events.publish(resumed.projectId, "creative-run.updated", { id: resumed.id, status: resumed.status });
    return resumed;
  });

  app.post("/api/v1/creative-runs/:runId/cancel", async (request) => {
    const runId = parameter(request, "runId");
    const run = repository.getCreativeRun(runId);
    if (!run) missing("creative run", runId);
    if (run.status === "CANCELLED") return run;

    const cancelled = repository.updateCreativeRun(runId, {
      status: "CANCELLED",
      pauseReason: "USER_CANCELLED",
      pendingAction: null,
      bumpRevision: true,
    })!;

    for (const step of run.steps) {
      if (step.status === "QUEUED" || step.status === "RUNNING" || step.status === "WAITING_JOB" || step.status === "PENDING") {
        repository.updateCreativeStep(step.id, { status: "CANCELLED" });
        if (step.jobId) {
          const job = repository.getJob(step.jobId);
          if (job && (job.status === "QUEUED" || job.status === "RUNNING")) {
            await requestJobCancellation(step.jobId);
          }
        }
      }
    }
    // 释放所有尚未结算的预算预留
    for (const entry of run.budget.entries) {
      if (entry.entryType === "RESERVE" && entry.amountCents !== null) {
        const alreadySettledOrReleased = run.budget.entries.some(
          (other) => other.stepId === entry.stepId && (other.entryType === "SETTLE" || other.entryType === "RELEASE"),
        );
        if (!alreadySettledOrReleased) {
          repository.recordBudgetEntry({
            runId: run.id,
            projectId: run.projectId,
            stepId: entry.stepId,
            jobId: entry.jobId,
            entryType: "RELEASE",
            status: entry.status,
            amountCents: entry.amountCents,
            currency: entry.currency,
            providerId: entry.providerId,
            modelId: entry.modelId,
            idempotencyKey: `release:cancel:${entry.id}`,
          });
        }
      }
    }

    const finalRun = repository.getCreativeRun(runId) ?? cancelled;
    await events.publish(finalRun.projectId, "creative-run.updated", { id: finalRun.id, status: finalRun.status });
    return finalRun;
  });

  app.patch("/api/v1/creative-runs/:runId/shots/:shotId", async (request) => {
    const runId = parameter(request, "runId");
    const shotId = parameter(request, "shotId");
    const body = parseBody(PatchCreativeRunShotInput, request.body);
    const patched = repository.patchCreativeRunShot(runId, shotId, body);
    if (patched.kind === "missing") missing("creative run", runId);
    if (patched.kind === "shot_missing") missing("shot", shotId);
    if (patched.kind === "locked") throw new ApiError(409, "CONFLICT", "该镜头已锁定，请先解锁后再修改");
    if (patched.kind === "conflict") {
      throw new ApiError(409, "CONFLICT", `运行版本已变更为 ${patched.currentRevision}，请刷新后再编辑`);
    }
    repository.appendBranchHistory({
      projectId: patched.run.projectId,
      versionId: patched.run.versionId,
      branchId: patched.run.branchId,
      runId: patched.run.id,
      kind: "SHOT_EDIT",
      shotId,
      sourceVersion: patched.shot.revision,
      content: { changeKind: body.changeKind ?? "manual", visualDesc: patched.shot.visualDesc, motionPrompt: patched.shot.motionPrompt, dialogue: patched.shot.dialogue },
    });
    await events.publish(patched.run.projectId, "creative-run.updated", { id: patched.run.id, status: patched.run.status });
    return patched.run;
  });

  app.post("/api/v1/creative-runs/:runId/repair", async (request) => {
    const runId = parameter(request, "runId");
    const body = parseBody(RepairCreativeRunInput, request.body);

    let shouldEnqueue = false;
    let updatedRun: CreativeRun | undefined;
    let impactPlan: ReturnType<typeof computeImpactedCanvasNodes> | undefined;

    const outcome = repository.recordIdempotentAction<{ runId: string; shotId: string; updateSubtitleOnly: boolean }>({
      runId,
      operation: `REPAIR:${body.shotId}`,
      idempotencyKey: body.idempotencyKey,
      expectedRevision: body.expectedRevision,
      apply: (current) => {
        if (current.status === "CANCELLED") {
          throw new ApiError(409, "CONFLICT", "运行已取消，无法触发定向修复");
        }
        const shot = current.snapshot.shots.find((item) => item.shotId === body.shotId);
        if (!shot) missing("shot", body.shotId);
        if (shot.locked) throw new ApiError(409, "CONFLICT", "该镜头已锁定，不能自动或定向重写");

        impactPlan = computeImpactedCanvasNodes(current.snapshot.nodes, current.snapshot.edges, body.shotId, body.changeKind);
        const patched = repository.patchCreativeRunShot(current.id, body.shotId, {
          expectedRevision: current.snapshotRevision,
          changeKind: body.changeKind,
          visualDesc: body.visualDesc,
          motionPrompt: body.motionPrompt,
          dialogue: body.dialogue,
          subtitleOverlay: body.subtitleOverlay,
          durationSec: body.durationSec,
        });
        if (patched.kind !== "updated") {
          throw new ApiError(409, "CONFLICT", "镜头状态冲突，请刷新后重试");
        }

        if (impactPlan.updateSubtitleOnly) {
          // 字幕/台词修改：绝不触发任何生图或视频付费调用
          updatedRun = patched.run;
          shouldEnqueue = false;
          return { runId: updatedRun.id, shotId: body.shotId, updateSubtitleOnly: true };
        }

        updatedRun = repository.updateCreativeRun(current.id, {
          status: "RUNNING",
          pauseReason: null,
          pendingAction: null,
          state: {
            pendingRepair: {
              shotId: body.shotId,
              shotRevision: patched.shot.revision,
              changeKind: body.changeKind,
              instruction: body.instruction ?? null,
              impactPlan,
            },
          },
        })!;
        shouldEnqueue = true;
        return { runId: updatedRun.id, shotId: body.shotId, updateSubtitleOnly: false };
      },
    });

    if (outcome.kind === "missing") missing("creative run", runId);
    if (outcome.kind === "conflict") {
      throw new ApiError(409, "CONFLICT", `运行版本已变更为 ${outcome.currentRevision}，请刷新后重新发起修复`);
    }

    const latest = updatedRun ?? repository.getCreativeRun(runId)!;
    if (outcome.kind === "applied" && shouldEnqueue) {
      await enqueueOrchestrateTick(ctx, latest, "TARGETED_REPAIR", {
        shotId: body.shotId,
        changeKind: body.changeKind,
        instruction: body.instruction ?? null,
        impactPlan,
      });
      await events.publish(latest.projectId, "creative-run.updated", { id: latest.id, status: latest.status });
    }
    return latest;
  });
}
