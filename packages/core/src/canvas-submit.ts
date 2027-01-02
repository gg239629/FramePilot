import { randomUUID } from "node:crypto";
import { imageParamSupportFor } from "@ecomgen/contracts";
import type { CanvasJobInput, CreativeStep, CreativeStepName, ModelDefinition } from "@ecomgen/contracts";
import type { SqliteDatabase } from "./database.js";
import type { LocalAssetStore } from "./files.js";
import { requestFingerprint } from "./fingerprint.js";
import { readDelivery } from "./delivery.js";
import type { EcomRepository, JobRecord } from "./repository.js";

export class CanvasSubmitError extends Error {
  public constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "CanvasSubmitError";
  }
}

export interface CreativeStepSubmitOptions {
  runId: string;
  nodeId?: string | null;
  shotId?: string | null;
  revision: number;
  step: CreativeStepName;
  attempt?: number;
  estimatedAmountCents?: number | null;
  currency?: string;
  inputSummary?: Record<string, unknown> | null;
}

export interface SubmitCanvasJobParams {
  database: SqliteDatabase;
  repository: EcomRepository;
  storage: LocalAssetStore;
  projectId: string;
  input: CanvasJobInput;
  creativeStep?: CreativeStepSubmitOptions;
}

export interface SubmitCanvasJobResult {
  job: JobRecord;
  created: boolean;
  step?: CreativeStep;
}

/**
 * 估算单次画布任务费用（分）。当模型未配置可靠单价时返回 null，由编排层暂停自动付费流程。
 */
export function estimateCanvasJobCostCents(model: ModelDefinition, input: CanvasJobInput): {
  status: "KNOWN" | "UNKNOWN";
  amountCents: number | null;
  currency: string;
  units: Record<string, unknown>;
} {
  const pricing = model.pricing;
  const currency = pricing?.currency ?? "CNY";
  if (input.kind === "image") {
    const cents = pricing?.perImageCents ?? null;
    return {
      status: cents !== null ? "KNOWN" : "UNKNOWN",
      amountCents: cents,
      currency,
      units: { kind: "image", count: 1 },
    };
  }
  if (input.kind === "video") {
    const perSec = pricing?.perVideoSecondCents ?? null;
    const cents = perSec !== null ? perSec * input.duration : null;
    return {
      status: cents !== null ? "KNOWN" : "UNKNOWN",
      amountCents: cents,
      currency,
      units: { kind: "video", seconds: input.duration },
    };
  }
  // 剧本推理：未配 token 单价时标记 UNKNOWN（不阻断免外部媒体费用的剧本步，但账本如实记账）
  const per1k = pricing?.per1kInputTokensCents ?? null;
  return {
    status: per1k !== null ? "KNOWN" : "UNKNOWN",
    amountCents: per1k !== null ? Math.max(1, per1k) : null,
    currency,
    units: { kind: input.kind, estimatedInputKTokens: 1 },
  };
}

/**
 * 画布单节点提交与自动编排共用的唯一提交服务：
 * - 校验项目存在性、模型能力与素材归属；
 * - 在同一 SQLite 事务内完成请求指纹去重（或逻辑步骤唯一键复用）、任务创建、预算预留与待入队状态写入；
 * - 入队由调用方在事务提交后执行，若入队失败可由恢复扫描按 PENDING_ENQUEUE 补投同一 jobId，避免重复扣费。
 */
export function submitCanvasJob(params: SubmitCanvasJobParams): SubmitCanvasJobResult {
  const { database, repository, storage, projectId, input, creativeStep } = params;
  const project = repository.getProject(projectId);
  if (!project) throw new CanvasSubmitError(404, "NOT_FOUND", `project not found: ${projectId}`);

  const provider = repository.getProvider(input.providerId);
  const model = provider?.models.find((item) => item.id === input.modelId);
  const supported = Boolean(
    model && (
      input.kind === "video"
        ? model.videoProtocol === "ark" || model.videoProtocol === "muse"
        : input.kind === "image"
          ? model.imageApiKind === "gemini" || model.imageApiKind === "openai_images"
          : !model.videoProtocol && !model.imageApiKind && !model.segmentationProtocol && !model.embeddingProtocol
    ),
  );
  if (!supported || !provider || !model) {
    throw new CanvasSubmitError(422, "CAPABILITY_UNSUPPORTED", "请在设置中选择与节点类型匹配的模型");
  }
  if (input.kind === "video" && model.videoProtocol === "muse" && (input.duration < 4 || input.duration > 30)) {
    throw new CanvasSubmitError(400, "VALIDATION_ERROR", "Muse 视频时长须为 4 至 30 秒");
  }
  if (input.kind === "text" && input.references?.length && !model.supportsVision) {
    throw new CanvasSubmitError(422, "CAPABILITY_UNSUPPORTED", "图片转文字需要支持视觉输入的推理模型，请在模型设置中检查「视觉」能力");
  }
  if (input.imageResolution && !imageParamSupportFor(model.id, model.imageApiKind ?? null).resolutionTiers.includes(input.imageResolution)) {
    throw new CanvasSubmitError(422, "CAPABILITY_UNSUPPORTED", "该模型不支持所选分辨率");
  }
  if ((input.plan && input.kind !== "text") || (input.imageResolution && input.kind !== "image")
    || (input.videoResolution && input.kind !== "video") || (input.plan && input.references)) {
    throw new CanvasSubmitError(400, "VALIDATION_ERROR", "生成参数与节点类型不匹配");
  }
  if ((input.source && (input.references || input.kind === "script" || input.kind === "text")) || (input.kind === "video" && input.references)) {
    throw new CanvasSubmitError(400, "VALIDATION_ERROR", "视频请使用首尾帧，剧本和画面请使用参考素材");
  }
  if (input.lastFrame && (input.kind !== "video" || !input.source)) {
    throw new CanvasSubmitError(400, "VALIDATION_ERROR", "尾帧仅用于视频，请先指定首帧");
  }
  if (input.materialReview) {
    const review = input.materialReview;
    const plan = readDelivery(database, projectId).plans.find(item => item.id === review.planId);
    if (input.kind !== "text" || input.plan || input.references || !model.supportsVision) {
      throw new CanvasSubmitError(422, "CAPABILITY_UNSUPPORTED", "素材复盘需要视觉推理模型");
    }
    if (plan?.material?.videoHash !== review.hash) {
      throw new CanvasSubmitError(400, "VALIDATION_ERROR", "请先保存本项目的素材与视频关联");
    }
  }
  const frames = [input.source, input.lastFrame].filter((frame) => frame !== undefined);
  for (const reference of input.references ?? frames) {
    if (!repository.canvasReferencePath(projectId, reference, storage)) {
      throw new CanvasSubmitError(400, "VALIDATION_ERROR", "参考图片已失效或不属于当前项目，请重新选择");
    }
  }

  const costEstimate = estimateCanvasJobCostCents(model, input);
  const fingerprint = requestFingerprint({ type: "CANVAS", projectId, input });

  const tx = database.transaction((): SubmitCanvasJobResult => {
    if (creativeStep) {
      const run = repository.getCreativeRun(creativeStep.runId);
      if (!run) throw new CanvasSubmitError(404, "NOT_FOUND", `creative run not found: ${creativeStep.runId}`);
      if (run.projectId !== projectId) throw new CanvasSubmitError(400, "VALIDATION_ERROR", "运行记录不属于当前项目");
      if (run.status === "CANCELLED") {
        throw new CanvasSubmitError(409, "CONFLICT", "运行已取消，不能继续派发下游任务");
      }

      const attempt = creativeStep.attempt ?? 1;
      const existingStep = repository.findCreativeStepByKey({
        runId: creativeStep.runId,
        nodeId: creativeStep.nodeId,
        shotId: creativeStep.shotId,
        revision: creativeStep.revision,
        step: creativeStep.step,
        attempt,
      });
      if (existingStep?.jobId) {
        const existingJob = repository.getJob(existingStep.jobId);
        if (existingJob) {
          return { job: existingJob, created: false, step: existingStep };
        }
      }

      // 预算校验：单价已知且设置了上限时，拒绝超出上限的预留
      const reserveCents = creativeStep.estimatedAmountCents !== undefined
        ? creativeStep.estimatedAmountCents
        : costEstimate.amountCents;
      const reserveStatus: "KNOWN" | "UNKNOWN" = reserveCents !== null ? "KNOWN" : "UNKNOWN";
      if (reserveStatus === "KNOWN" && reserveCents !== null && run.budget.capCents !== null) {
        const projected = run.budget.settledCents + run.budget.reservedCents + reserveCents;
        if (projected > run.budget.capCents) {
          throw new CanvasSubmitError(
            409,
            "BUDGET_EXCEEDED",
            `超出本次预算上限（需 ${reserveCents} 分，剩余 ${Math.max(0, run.budget.capCents - run.budget.settledCents - run.budget.reservedCents)} 分）`,
          );
        }
      }

      const job = repository.createJob({
        id: randomUUID(),
        projectId,
        storyboardItemId: null,
        type: "CANVAS",
        input: {
          ...input,
          baseUrl: provider.baseUrl,
          creativeRunId: creativeStep.runId,
          creativeShotId: creativeStep.shotId ?? null,
          creativeShotRevision: creativeStep.revision,
          creativeStepName: creativeStep.step,
        },
        providerId: provider.id,
        modelId: input.modelId,
        requestFingerprint: fingerprint,
        estimatedCost: {
          status: reserveStatus,
          amountCents: reserveCents,
          currency: creativeStep.currency ?? costEstimate.currency,
          units: costEstimate.units,
        },
      });

      const { step } = repository.createOrGetCreativeStep({
        runId: creativeStep.runId,
        nodeId: creativeStep.nodeId,
        shotId: creativeStep.shotId,
        revision: creativeStep.revision,
        step: creativeStep.step,
        attempt,
        status: "QUEUED",
        jobId: job.id,
        enqueueState: "PENDING_ENQUEUE",
        inputSummary: creativeStep.inputSummary ?? {
          kind: input.kind,
          modelId: input.modelId,
          promptPreview: input.prompt.slice(0, 160),
        },
      });

      repository.recordBudgetEntry({
        runId: creativeStep.runId,
        projectId,
        stepId: step.id,
        jobId: job.id,
        entryType: "RESERVE",
        status: reserveStatus,
        amountCents: reserveCents,
        currency: creativeStep.currency ?? costEstimate.currency,
        providerId: provider.id,
        modelId: input.modelId,
        units: costEstimate.units,
        idempotencyKey: `reserve:${step.id}`,
      });

      return { job, created: true, step };
    }

    // 独立手动单节点运行：沿用原有请求指纹去重语义
    const existing = repository.findJobByFingerprint(projectId, fingerprint);
    if (existing) return { job: existing, created: false };
    const job = repository.createJob({
      id: randomUUID(),
      projectId,
      storyboardItemId: null,
      type: "CANVAS",
      input: { ...input, baseUrl: provider.baseUrl },
      providerId: provider.id,
      modelId: input.modelId,
      requestFingerprint: fingerprint,
      estimatedCost: {
        status: costEstimate.status,
        amountCents: costEstimate.amountCents,
        currency: costEstimate.currency,
        units: costEstimate.units,
      },
    });
    return { job, created: true };
  });

  return tx();
}
