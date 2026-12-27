import { createHash, randomUUID } from "node:crypto";
import { writeCanvasScript } from "@ecomgen/agent";
import {
  extractVideoSampleFrames,
  reviewMediaWithVisionModel,
  runCreativeOrchestrationTick,
  type CreativeRuntimeAdapters,
  type VisionImageContent,
} from "@ecomgen/creative-workflow";
import type { JobRecord } from "@ecomgen/core";
import { enqueue, queueKindForJobType } from "@ecomgen/jobs";
import { buildReasoningModel, OpenAiCompatibleEmbeddingProvider } from "@ecomgen/providers";
import type { WorkerContext } from "./context.js";

function parseModelKey(key: string | null | undefined): { providerId: string; modelId: string } | null {
  if (!key || !key.includes("::")) return null;
  const [providerId, modelId] = key.split("::");
  return providerId && modelId ? { providerId, modelId } : null;
}

/**
 * 执行一轮 LangGraph.js 创作编排推进：
 * - 长耗时生图/生视频通过 submitCanvasJob 入队后立即返回，不占用编排 Worker 槽位；
 * - 剧本生成走 Pi Agent；视觉评审走独立视觉模型 + 本地 FFmpeg 视频抽帧；
 * - 结束后通过 SSE 推送 creative-run.updated 通知前端刷新 REST 真相。
 */
export async function executeCreativeOrchestrate(ctx: WorkerContext, job: JobRecord): Promise<void> {
  const runId = typeof job.input.runId === "string" ? job.input.runId : "";
  if (!runId) throw new Error(`CREATIVE_ORCHESTRATE job ${job.id} is missing runId`);

  const adapters: CreativeRuntimeAdapters = {
    generateScript: async ({ run, promptPayload, evidenceHits, providerId, modelId }) => {
      const project = ctx.repository.getProject(run.projectId);
      if (!project) throw new Error(`Project not found: ${run.projectId}`);
      const provider = ctx.providerFor(providerId);
      const model = provider.models.find((m) => m.id === modelId);
      if (!model) throw new Error(`Script model not found: ${modelId}`);

      const reasoning = buildReasoningModel({
        providerId: provider.id,
        modelId: model.id,
        baseUrl: provider.baseUrl,
        protocol: provider.reasoningProtocol,
        supportsVision: model.supportsVision,
        supportsThinking: model.supportsThinking,
        supportsStructuredOutput: model.supportsStructuredOutput,
      });

      const images: VisionImageContent[] = [];
      if (model.supportsVision) {
        for (const asset of run.snapshot.assets.slice(0, 6)) {
          const path = ctx.repository.canvasReferencePath(
            run.projectId,
            { kind: asset.kind, id: asset.id, role: asset.role, description: asset.description ?? "" },
            ctx.storage,
          );
          if (path && (await ctx.storage.exists(path))) {
            images.push(await ctx.visionSourceImage(path));
          }
        }
      }

      return writeCanvasScript(
        reasoning,
        ctx.secrets.decrypt(provider.encryptedApiKey),
        {
          prompt: run.snapshot.brief.prompt,
          platform: run.snapshot.brief.platform,
          ratio: run.snapshot.brief.ratio,
          duration: run.snapshot.brief.durationSec,
          product: run.snapshot.productId || project.name,
          description: project.productDescription,
          facts: project.verifiedFacts,
          prohibited: project.prohibitedClaims,
          materials: run.snapshot.assets.map((a) => ({ role: a.role, description: a.description ?? "" })),
          evidence: evidenceHits.map((h) => ({
            chunkId: h.chunkId,
            sourceTitle: h.sourceTitle,
            version: h.version,
            category: h.category,
            text: h.text,
          })),
          assembledContextPrompt: promptPayload,
        },
        images.length ? images : undefined,
      );
    },

    embedQuery: async ({ providerId, modelId, query, dimensions }) => {
      const provider = ctx.providerFor(providerId);
      const client = new OpenAiCompatibleEmbeddingProvider({
        baseUrl: provider.baseUrl,
        apiKey: ctx.secrets.decrypt(provider.encryptedApiKey),
      });
      const res = await client.embed({ model: modelId, texts: [query], dimensions });
      return { vector: res.vectors[0]!, dimensions: res.dimensions };
    },

    enqueueCanvasJob: async (canvasJob) => {
      await enqueue(ctx.executionQueue, { jobId: canvasJob.id, kind: "canvas" });
    },

    reviewMedia: async ({ run, shot, stage, mediaJobId, reviewerModelKey }) => {
      const project = ctx.repository.getProject(run.projectId);
      const ref = parseModelKey(reviewerModelKey);
      if (!ref || !project) {
        return {
          verdict: "NEEDS_MANUAL_REVIEW",
          confidence: 0,
          issues: [{ code: "REVIEW_MODEL_MISSING", category: "REVIEW_UNAVAILABLE", severity: "warning", message: "未配置独立视觉评审模型，已保留原片段并转人工确认" }],
          evidence: ["请在设置中配置支持视觉能力的评审模型"],
          suggestedFix: null,
          sampledTimestampsSec: [],
        };
      }
      const provider = ctx.repository.getProvider(ref.providerId);
      const model = provider?.models.find((m) => m.id === ref.modelId);
      if (!provider || !model || !model.supportsVision) {
        return {
          verdict: "NEEDS_MANUAL_REVIEW",
          confidence: 0,
          issues: [{ code: "REVIEW_MODEL_UNSUPPORTED", category: "REVIEW_UNAVAILABLE", severity: "warning", message: "所选评审模型不支持视觉能力，已保留原片段并转人工确认" }],
          evidence: [],
          suggestedFix: null,
          sampledTimestampsSec: [],
        };
      }

      const images: VisionImageContent[] = [];
      for (const asset of run.snapshot.assets.slice(0, 3)) {
        const refPath = ctx.repository.canvasReferencePath(
          run.projectId,
          { kind: asset.kind, id: asset.id, role: asset.role, description: asset.description ?? "" },
          ctx.storage,
        );
        if (refPath && (await ctx.storage.exists(refPath))) {
          images.push(await ctx.visionSourceImage(refPath));
        }
      }

      let sampledTimestampsSec: number[] = [];
      if (stage === "FRAME") {
        const framePath = ctx.storage.canvasPath(run.projectId, mediaJobId, "image");
        if (await ctx.storage.exists(framePath)) {
          images.push(await ctx.visionSourceImage(framePath));
        }
      } else {
        const videoPath = ctx.storage.canvasPath(run.projectId, mediaJobId, "video");
        if (!(await ctx.storage.exists(videoPath))) {
          return {
            verdict: "NEEDS_MANUAL_REVIEW",
            confidence: 0,
            issues: [{ code: "VIDEO_FILE_MISSING", category: "REVIEW_UNAVAILABLE", severity: "warning", message: "视频文件不存在，转人工确认" }],
            evidence: [],
            suggestedFix: null,
            sampledTimestampsSec: [],
          };
        }
        const extracted = await extractVideoSampleFrames(ctx.storage.absolute(videoPath), shot.durationSec);
        if (!extracted.ok) {
          return {
            verdict: "NEEDS_MANUAL_REVIEW",
            confidence: 0,
            issues: [{ code: extracted.reason, category: "REVIEW_UNAVAILABLE", severity: "warning", message: extracted.message }],
            evidence: [extracted.message],
            suggestedFix: null,
            sampledTimestampsSec: [],
          };
        }
        sampledTimestampsSec = extracted.frames.map((f) => f.timestampSec);
        for (const frame of extracted.frames) {
          const compressed = await ctx.cachedCompressForVision(frame.png);
          images.push({ type: "image", mimeType: compressed.mimeType, data: compressed.data.toString("base64") });
        }
      }

      const reasoning = buildReasoningModel({
        providerId: provider.id,
        modelId: model.id,
        baseUrl: provider.baseUrl,
        protocol: provider.reasoningProtocol,
        supportsVision: model.supportsVision,
        supportsThinking: model.supportsThinking,
        supportsStructuredOutput: model.supportsStructuredOutput,
      });

      return reviewMediaWithVisionModel({
        model: reasoning,
        apiKey: ctx.secrets.decrypt(provider.encryptedApiKey),
        runId: run.id,
        shotId: shot.shotId,
        revision: shot.revision,
        stage,
        productName: run.snapshot.productId || project.name,
        verifiedFacts: project.verifiedFacts,
        shotRequirement: { visualDesc: shot.visualDesc, motionPrompt: shot.motionPrompt, dialogue: shot.dialogue },
        images,
        sampledTimestampsSec,
      });
    },
  };

  const updated = await runCreativeOrchestrationTick({
    database: ctx.database,
    repository: ctx.repository,
    storage: ctx.storage,
    runId,
    adapters,
  });
  await ctx.events.publish(updated.projectId, "creative-run.updated", { id: updated.id, status: updated.status });
}

/**
 * CANVAS 任务进入终态后唤醒所属创作编排（绝不抛错以免改判已成功的 CANVAS 任务）：
 * - 结算或释放预算预留；
 * - 按 shotId + expectedShotRevision 安全回写产物（过期回包记入 staleArtifacts 而不覆盖新稿）；
 * - 仍处于 RUNNING 的运行自动入队下一轮 CREATIVE_ORCHESTRATE 推进。
 */
export async function onCanvasJobSettled(
  ctx: WorkerContext,
  job: JobRecord,
  outcome: "SUCCEEDED" | "FAILED" | "CANCELLED",
  errorMessage?: string,
): Promise<void> {
  if (job.type !== "CANVAS") return;
  const step = ctx.repository.getCreativeStepByJobId(job.id);
  if (!step) return;
  const run = ctx.repository.getCreativeRun(step.runId);
  if (!run) return;

  try {
    const est = job.estimatedCost as { status?: "KNOWN" | "UNKNOWN"; amountCents?: number | null; currency?: string; units?: Record<string, unknown> } | null;
    const amountCents = typeof est?.amountCents === "number" ? est.amountCents : null;
    const costStatus: "KNOWN" | "UNKNOWN" = est?.status === "KNOWN" && amountCents !== null ? "KNOWN" : "UNKNOWN";
    const currency = est?.currency ?? run.budget.currency;

    if (outcome === "SUCCEEDED") {
      let assetHash: string | null = null;
      const kind = job.input.kind === "video" ? "video" : job.input.kind === "image" ? "image" : "script";
      if (job.projectId && (kind === "image" || kind === "video")) {
        const p = ctx.storage.canvasPath(job.projectId, job.id, kind);
        if (await ctx.storage.exists(p)) {
          assetHash = createHash("sha256").update(await ctx.storage.read(p)).digest("hex");
        }
      }
      ctx.repository.updateCreativeStep(step.id, { status: "SUCCEEDED", output: { jobId: job.id, assetHash } });
      ctx.repository.recordBudgetEntry({
        runId: run.id,
        projectId: run.projectId,
        stepId: step.id,
        jobId: job.id,
        entryType: "SETTLE",
        status: costStatus,
        amountCents,
        currency,
        providerId: job.providerId,
        modelId: job.modelId,
        units: est?.units ?? null,
        idempotencyKey: `settle:${step.id}`,
      });

      if (kind === "image" || kind === "video") {
        ctx.repository.applyShotArtifactResult(run.id, {
          shotId: step.shotId,
          expectedShotRevision: step.revision,
          stage: kind === "video" ? "VIDEO" : "FRAME",
          jobId: job.id,
          assetHash,
        });
      }

      const latestRun = ctx.repository.getCreativeRun(run.id);
      if (latestRun && latestRun.status === "RUNNING") {
        // 仅当同一运行没有尚未结束的同类在途任务或为了即时评审/推进时入队下一轮编排
        const wakeup = ctx.repository.createJob({
          id: randomUUID(),
          projectId: latestRun.projectId,
          storyboardItemId: null,
          type: "CREATIVE_ORCHESTRATE",
          input: { runId: latestRun.id, threadId: latestRun.threadId, trigger: `JOB_SUCCEEDED:${job.id}` },
          estimatedCost: { status: "KNOWN", amountCents: 0, currency: latestRun.budget.currency, units: { kind: "orchestrate" } },
        });
        await enqueue(ctx.executionQueue, { jobId: wakeup.id, kind: "creative_orchestrate" });
      }
      await ctx.events.publish(run.projectId, "creative-run.updated", { id: run.id, status: latestRun?.status ?? run.status });
      return;
    }

    // FAILED 或 CANCELLED
    ctx.repository.updateCreativeStep(step.id, {
      status: outcome,
      error: errorMessage ? { message: errorMessage } : job.error,
    });
    if (outcome === "CANCELLED" || job.retryable) {
      ctx.repository.recordBudgetEntry({
        runId: run.id,
        projectId: run.projectId,
        stepId: step.id,
        jobId: job.id,
        entryType: "RELEASE",
        status: costStatus,
        amountCents,
        currency,
        providerId: job.providerId,
        modelId: job.modelId,
        idempotencyKey: `release:${step.id}:${outcome}`,
      });
    }
    if (outcome === "FAILED" && run.status === "RUNNING") {
      const pauseReason = job.retryable ? "STEP_JOB_FAILED" : "EXTERNAL_SUBMIT_UNCERTAIN";
      ctx.repository.updateCreativeRun(run.id, {
        status: "AWAITING_MANUAL_REVIEW",
        pauseReason,
        pendingAction: {
          kind: pauseReason,
          jobId: job.id,
          stepId: step.id,
          shotId: step.shotId,
          message: errorMessage ?? "下游生成任务失败，请人工核查后决定重试或修改。",
        },
      });
    }
    await ctx.events.publish(run.projectId, "creative-run.updated", { id: run.id, status: ctx.repository.getCreativeRun(run.id)?.status ?? run.status });
  } catch (error) {
    console.error(`Creative run ${run.id} post-settlement handling failed after job ${job.id}:`, error);
  }
}

/**
 * Worker 启动补偿：
 * 1) 补投事务已落库但队列入队失败（enqueue_state='PENDING_ENQUEUE'）的步骤任务，复用原 job_id 绝不重复创建；
 * 2) 扫描等待中但对应任务已到终态的步骤，补跑结算与唤醒推进，弥补重启窗口漏掉的完成事件。
 */
export async function reconcileCreativeRunsOnStartup(ctx: WorkerContext): Promise<{
  requeuedPendingSteps: number;
  reconciledCompletedSteps: number;
}> {
  let requeuedPendingSteps = 0;
  let reconciledCompletedSteps = 0;

  for (const step of ctx.repository.listPendingCreativeStepEnqueues()) {
    if (!step.jobId) continue;
    const job = ctx.repository.getJob(step.jobId);
    if (!job || job.status === "CANCELLED" || job.status === "FAILED" || job.status === "SUCCEEDED") continue;
    await enqueue(ctx.executionQueue, { jobId: job.id, kind: queueKindForJobType(job.type) });
    ctx.repository.markCreativeStepEnqueued(step.id);
    requeuedPendingSteps += 1;
  }

  for (const step of ctx.repository.listWaitingCreativeSteps()) {
    if (!step.jobId) continue;
    const job = ctx.repository.getJob(step.jobId);
    if (!job) continue;
    if (job.status === "SUCCEEDED" || job.status === "FAILED" || job.status === "CANCELLED") {
      await onCanvasJobSettled(ctx, job, job.status, typeof job.error?.message === "string" ? job.error.message : undefined);
      reconciledCompletedSteps += 1;
    }
  }

  return { requeuedPendingSteps, reconciledCompletedSteps };
}
