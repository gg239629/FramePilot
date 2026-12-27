import { Annotation, BaseCheckpointSaver, END, START, StateGraph } from "@langchain/langgraph";
import {
  extractDependencySubgraph,
  type CanvasJobInput,
  type CanvasScript,
  type CreativeReview,
  type CreativeReviewIssue,
  type CreativeRun,
  type CreativeRunStatus,
  type CreativeSnapshotShot,
  type KnowledgeEvidenceHit,
  type ReviewStage,
  type ReviewVerdict,
  type ScriptClaim,
} from "@ecomgen/contracts";
import {
  auditBriefAgainstEvidence,
  CanvasSubmitError,
  estimateCanvasJobCostCents,
  submitCanvasJob,
  verifyClaimsAgainstEvidence,
  type EcomRepository,
  type JobRecord,
  type LocalAssetStore,
  type SqliteDatabase,
} from "@ecomgen/core";
import { rebalanceUnlockedShotDurations, validateCanvasScript } from "@ecomgen/agent";
import { SqliteCreativeCheckpointSaver } from "./checkpointer.js";
import { assembleCreativeContext } from "./context-budget.js";
import { decideRepairAction, DEFAULT_MAX_REPAIR_ROUNDS } from "./visual-review.js";

export interface CreativeRuntimeAdapters {
  /** 调用推理模型生成带卖点引用的剧本（测试与 Worker 分别注入 mock / Pi Agent 实现）。 */
  generateScript: (input: {
    run: CreativeRun;
    promptPayload: string;
    evidenceHits: KnowledgeEvidenceHit[];
    imageCount: number;
    providerId: string;
    modelId: string;
  }) => Promise<CanvasScript>;
  /** 可选：将用户查询向量化以启用混合检索（不提供时自动走 BM25 降级并记录原因）。 */
  embedQuery?: (input: {
    providerId: string;
    modelId: string;
    query: string;
    dimensions?: number;
  }) => Promise<{ vector: number[]; dimensions: number }>;
  /** 将事务已落库的 CANVAS 任务投递至 BullMQ 队列（测试可注入同步模拟执行器）。 */
  enqueueCanvasJob: (job: JobRecord) => Promise<void>;
  /** 调用独立视觉评审模型评审首帧或视频抽帧。 */
  reviewMedia: (input: {
    run: CreativeRun;
    shot: CreativeSnapshotShot;
    stage: ReviewStage;
    mediaJobId: string;
    reviewerModelKey: string | null;
  }) => Promise<{
    verdict: ReviewVerdict;
    confidence: number;
    issues: CreativeReviewIssue[];
    evidence: string[];
    suggestedFix: Record<string, unknown> | null;
    sampledTimestampsSec: number[];
  }>;
}

export interface CreativeOrchestrationParams {
  database: SqliteDatabase;
  repository: EcomRepository;
  storage: LocalAssetStore;
  runId: string;
  adapters: CreativeRuntimeAdapters;
  checkpointer?: BaseCheckpointSaver;
}

/** 确定性合并镜头数组：按 shotId 归并，保留更高 revision，避免并发镜头更新互相覆盖。 */
function mergeShotsDeterministic(
  left: CreativeSnapshotShot[],
  right: CreativeSnapshotShot[],
): CreativeSnapshotShot[] {
  if (!right.length) return left;
  if (!left.length) return right;
  const map = new Map<string, CreativeSnapshotShot>();
  const order: string[] = [];
  for (const shot of left) {
    map.set(shot.shotId, shot);
    order.push(shot.shotId);
  }
  for (const shot of right) {
    const prev = map.get(shot.shotId);
    if (!prev) {
      map.set(shot.shotId, shot);
      order.push(shot.shotId);
    } else if (shot.revision >= prev.revision) {
      map.set(shot.shotId, { ...prev, ...shot });
    }
  }
  return order.map((id) => map.get(id)!);
}

/** 确定性合并步骤任务映射。 */
function mergeRecord<T>(left: Record<string, T>, right: Record<string, T>): Record<string, T> {
  return { ...left, ...right };
}

/** 确定性去重合并评审列表。 */
function mergeReviews(left: CreativeReview[], right: CreativeReview[]): CreativeReview[] {
  const byId = new Map<string, CreativeReview>();
  for (const item of [...left, ...right]) byId.set(item.id, item);
  return [...byId.values()];
}

export const CreativeGraphAnnotation = Annotation.Root({
  runId: Annotation<string>({ reducer: (_a, b) => b, default: () => "" }),
  projectId: Annotation<string>({ reducer: (_a, b) => b, default: () => "" }),
  versionId: Annotation<string>({ reducer: (_a, b) => b, default: () => "" }),
  branchId: Annotation<string>({ reducer: (_a, b) => b, default: () => "" }),
  snapshotRevision: Annotation<number>({ reducer: (_a, b) => b, default: () => 1 }),
  brief: Annotation<{ prompt: string; platform: string; ratio: "9:16" | "16:9" | "1:1"; durationSec: number }>({
    reducer: (_a, b) => b,
    default: () => ({ prompt: "", platform: "抖音", ratio: "9:16", durationSec: 15 }),
  }),
  evidenceHits: Annotation<KnowledgeEvidenceHit[]>({ reducer: (_a, b) => b, default: () => [] }),
  evidenceIds: Annotation<string[]>({ reducer: (_a, b) => b, default: () => [] }),
  contextVersion: Annotation<string | null>({ reducer: (_a, b) => b, default: () => null }),
  assembledPrompt: Annotation<string>({ reducer: (_a, b) => b, default: () => "" }),
  assembledImageCount: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
  shots: Annotation<CreativeSnapshotShot[]>({ reducer: mergeShotsDeterministic, default: () => [] }),
  claims: Annotation<ScriptClaim[]>({ reducer: (_a, b) => b, default: () => [] }),
  stepJobs: Annotation<Record<string, string>>({ reducer: mergeRecord, default: () => ({}) }),
  reviewFindings: Annotation<CreativeReview[]>({ reducer: mergeReviews, default: () => [] }),
  budget: Annotation<Record<string, unknown>>({ reducer: mergeRecord, default: () => ({}) }),
  approval: Annotation<Record<string, unknown> | null>({ reducer: (_a, b) => b, default: () => null }),
  status: Annotation<CreativeRunStatus>({ reducer: (_a, b) => b, default: () => "QUEUED" }),
  pauseReason: Annotation<string | null>({ reducer: (_a, b) => b, default: () => null }),
  waitingJobIds: Annotation<string[]>({ reducer: (_a, b) => b, default: () => [] }),
  nextStage: Annotation<string>({ reducer: (_a, b) => b, default: () => "END" }),
});

type GraphState = typeof CreativeGraphAnnotation.State;

function parseModelKey(key: string | null | undefined): { providerId: string; modelId: string } | null {
  if (!key || !key.includes("::")) return null;
  const [providerId, modelId] = key.split("::");
  return providerId && modelId ? { providerId, modelId } : null;
}

function getRepairRoundsMap(run: CreativeRun): Record<string, number> {
  const raw = (run.state as { repairRoundsByShot?: Record<string, number> }).repairRoundsByShot;
  return raw && typeof raw === "object" ? { ...raw } : {};
}

function resolveBranchReferences(run: CreativeRun) {
  const targetIds = run.snapshot.targetNodeIds?.length
    ? run.snapshot.targetNodeIds
    : run.snapshot.rootNodeId
      ? [run.snapshot.rootNodeId]
      : run.snapshot.nodes.filter((n) => !n.branchId || n.branchId === run.branchId).map((n) => n.id);
  const sub = extractDependencySubgraph(run.snapshot.nodes, run.snapshot.edges, targetIds);
  const refs = new Map<string, { kind: "asset" | "output" | "canvas" | "portrait" | "face"; id: string; role: "actor" | "product" | "scene"; description: string }>();
  for (const asset of run.snapshot.assets) {
    refs.set(`${asset.kind}:${asset.id}`, {
      kind: asset.kind,
      id: asset.id,
      role: asset.role,
      description: asset.description ?? "",
    });
  }
  for (const node of sub.nodes) {
    if (node.reference) {
      const role = node.materialRole ?? (node.kind === "product" ? "product" : node.kind === "cast" ? "actor" : "scene");
      refs.set(`${node.reference.kind}:${node.reference.id}`, {
        kind: node.reference.kind,
        id: node.reference.id,
        role,
        description: node.prompt,
      });
    }
  }
  return [...refs.values()].slice(0, 6);
}

/**
 * 构建并执行一轮 LangGraph.js 广告创作编排：
 * - 以服务端 SQLite `creative_runs` 与 `creative_checkpoints` 为状态真相；
 * - 遇到缺证、需确认剧本与预算、价格未知、超预算、低置信或异步生成任务在途时立即保存检查点并停靠，绝不占用编排 Worker 槽位；
 * - 每次有外部副作用前先按逻辑步骤唯一键检查既有结果，检查点重放与恢复绝不重复扣费。
 */
export async function runCreativeOrchestrationTick(params: CreativeOrchestrationParams): Promise<CreativeRun> {
  const { database, repository, storage, runId, adapters } = params;
  const initialRun = repository.getCreativeRun(runId);
  if (!initialRun) throw new Error(`creative run not found: ${runId}`);
  if (initialRun.status === "CANCELLED" || initialRun.status === "SUCCEEDED" || initialRun.status === "PAUSED") {
    return initialRun;
  }

  const project = repository.getProject(initialRun.projectId);
  if (!project) throw new Error(`project not found: ${initialRun.projectId}`);

  const checkpointer = params.checkpointer ?? new SqliteCreativeCheckpointSaver(repository);

  // 处理用户刚刚提交的补证（将其作为当前项目的新资料入库后重走检索）
  const pendingSupplement = (initialRun.state as { pendingSupplement?: { title: string; text: string } | null }).pendingSupplement;
  if (pendingSupplement?.text?.trim()) {
    repository.ingestKnowledgeDocument({
      projectId: initialRun.projectId,
      productId: initialRun.snapshot.productId ?? null,
      brandId: initialRun.snapshot.brandId ?? null,
      platform: initialRun.snapshot.brief.platform,
      category: "PRODUCT_FACT",
      sourceTitle: pendingSupplement.title || "用户补充证据",
      rawText: pendingSupplement.text,
    });
    repository.updateCreativeRun(runId, { state: { pendingSupplement: null } });
  }

  const graph = new StateGraph(CreativeGraphAnnotation)
    .addNode("parse_brief", async (state): Promise<Partial<GraphState>> => {
      const run = repository.getCreativeRun(state.runId)!;
      if (run.status === "CANCELLED") return { status: "CANCELLED", nextStage: "END" };
      repository.createOrGetCreativeStep({
        runId: run.id,
        revision: run.snapshotRevision,
        step: "PARSE_BRIEF",
        status: "SUCCEEDED",
        output: {
          branchId: run.branchId,
          skipScript: Boolean(run.snapshot.skipScript),
          shotCount: run.snapshot.shots.length,
        },
      });
      const alreadyConfirmed = Boolean((run.state as { approval?: { action?: string } }).approval?.action === "CONFIRM");
      // 支持跳过剧本直接用图生视频，或已确认分镜后先过 confirm_plan 的预算与定价守卫再进入媒体生成
      if (run.snapshot.skipScript && run.snapshot.shots.length > 0) {
        return {
          shots: run.snapshot.shots,
          nextStage: "confirm_plan",
        };
      }
      if (alreadyConfirmed && run.snapshot.shots.length > 0) {
        return {
          shots: run.snapshot.shots,
          nextStage: "confirm_plan",
        };
      }
      return {
        brief: {
          prompt: run.snapshot.brief.prompt,
          platform: run.snapshot.brief.platform,
          ratio: run.snapshot.brief.ratio,
          durationSec: run.snapshot.brief.durationSec,
        },
        nextStage: "retrieve_evidence",
      };
    })

    .addNode("retrieve_evidence", async (state): Promise<Partial<GraphState>> => {
      const run = repository.getCreativeRun(state.runId)!;
      const embRef = parseModelKey(run.snapshot.models.embeddingModel);
      let vectorSearch: { embeddingModelId: string; dimensions: number; queryVector: number[] } | undefined;
      let degradedReasonHint: string | null = null;
      if (embRef && adapters.embedQuery) {
        try {
          const provider = repository.getProvider(embRef.providerId);
          const model = provider?.models.find((m) => m.id === embRef.modelId);
          const embedded = await adapters.embedQuery({
            providerId: embRef.providerId,
            modelId: embRef.modelId,
            query: run.snapshot.brief.prompt,
            dimensions: model?.embeddingDimensions,
          });
          vectorSearch = { embeddingModelId: embRef.modelId, dimensions: embedded.dimensions, queryVector: embedded.vector };
        } catch (error) {
          degradedReasonHint = `Embedding 检索失败已降级 BM25：${error instanceof Error ? error.message : String(error)}`;
        }
      }

      const search = repository.searchKnowledge({
        projectId: run.projectId,
        query: run.snapshot.brief.prompt,
        productId: run.snapshot.productId ?? null,
        brandId: run.snapshot.brandId ?? null,
        platform: run.snapshot.brief.platform,
        topK: 5,
        vectorSearch,
        degradedReasonHint,
      });

      repository.createOrGetCreativeStep({
        runId: run.id,
        revision: run.snapshotRevision,
        step: "RETRIEVE_EVIDENCE",
        status: "SUCCEEDED",
        output: {
          mode: search.mode,
          degraded: search.degraded,
          degradedReason: search.degradedReason,
          evidenceIds: search.hits.map((h) => h.chunkId),
        },
      });

      const briefAudit = auditBriefAgainstEvidence({
        briefPrompt: run.snapshot.brief.prompt,
        productId: run.snapshot.productId ?? null,
        verifiedFacts: project.verifiedFacts,
        prohibitedClaims: project.prohibitedClaims,
        candidates: search.hits,
      });

      if (!briefAudit.ok) {
        const reason = briefAudit.prohibitedHits.length > 0
          ? "PROHIBITED_CLAIM_IN_BRIEF"
          : briefAudit.contradictions.length > 0
            ? "CONFLICTING_EVIDENCE"
            : "INSUFFICIENT_EVIDENCE";
        const message = briefAudit.prohibitedHits.length > 0
          ? `创意简报包含禁用声明：${briefAudit.prohibitedHits.join("、")}`
          : briefAudit.contradictions.length > 0
            ? briefAudit.contradictions.join("；")
            : `${run.snapshot.productId ?? project.name} 缺少以下卖点的有效证据依据：${briefAudit.missingFeatures.join("、")}。请补充商品资料或改写创意描述后继续。`;
        repository.updateCreativeRun(run.id, {
          status: "AWAITING_EVIDENCE",
          pauseReason: reason,
          pendingAction: {
            kind: reason,
            expectedRevision: run.snapshotRevision,
            missingFeatures: briefAudit.missingFeatures,
            prohibitedHits: briefAudit.prohibitedHits,
            contradictions: briefAudit.contradictions,
            suggestedRewrite: briefAudit.suggestedRewrite,
            allowedActions: ["SUPPLEMENT_EVIDENCE", "REWRITE_BRIEF"],
            message,
          },
          state: {
            evidenceIds: search.hits.map((h) => h.chunkId),
            retrievalDegraded: search.degraded,
            retrievalDegradedReason: search.degradedReason,
          },
        });
        return {
          evidenceHits: search.hits,
          evidenceIds: search.hits.map((h) => h.chunkId),
          status: "AWAITING_EVIDENCE",
          pauseReason: reason,
          nextStage: "END",
        };
      }

      repository.updateCreativeRun(run.id, {
        state: {
          evidenceIds: search.hits.map((h) => h.chunkId),
          retrievalDegraded: search.degraded,
          retrievalDegradedReason: search.degradedReason,
        },
      });
      return {
        evidenceHits: search.hits,
        evidenceIds: search.hits.map((h) => h.chunkId),
        nextStage: "assemble_context",
      };
    })

    .addNode("assemble_context", async (state): Promise<Partial<GraphState>> => {
      const run = repository.getCreativeRun(state.runId)!;
      const scriptRef = parseModelKey(run.snapshot.models.scriptModel) ?? (
        project.reasoningProviderId && project.reasoningModelId
          ? { providerId: project.reasoningProviderId, modelId: project.reasoningModelId }
          : null
      );
      if (!scriptRef) {
        repository.updateCreativeRun(run.id, {
          status: "AWAITING_MANUAL_REVIEW",
          pauseReason: "MODEL_NOT_CONFIGURED",
          pendingAction: { kind: "MODEL_NOT_CONFIGURED", targetPage: "settings", message: "未配置剧本推理模型，请先在设置中配置模型。" },
        });
        return { status: "AWAITING_MANUAL_REVIEW", nextStage: "END" };
      }

      const provider = repository.getProvider(scriptRef.providerId);
      const model = provider?.models.find((m) => m.id === scriptRef.modelId);
      if (!provider || !model) {
        repository.updateCreativeRun(run.id, {
          status: "AWAITING_MANUAL_REVIEW",
          pauseReason: "MODEL_NOT_CONFIGURED",
          pendingAction: { kind: "MODEL_NOT_CONFIGURED", targetPage: "settings", message: "所选剧本模型已失效，请前往设置重新选择。" },
        });
        return { status: "AWAITING_MANUAL_REVIEW", nextStage: "END" };
      }

      const history = repository.listBranchHistory(run.projectId, run.versionId, run.branchId, 30);
      const refs = resolveBranchReferences(run);
      const assembled = assembleCreativeContext({
        projectId: run.projectId,
        versionId: run.versionId,
        branchId: run.branchId,
        step: "GENERATE_SCRIPT",
        model: {
          id: model.id,
          supportsVision: model.supportsVision,
          contextWindowTokens: model.contextWindowTokens,
        },
        systemConstraints: "仅使用已核实商品事实与候选证据，严禁虚构参数或使用禁用声明。",
        verifiedFacts: project.verifiedFacts,
        prohibitedClaims: project.prohibitedClaims,
        userInstruction: run.snapshot.brief.prompt,
        platform: run.snapshot.brief.platform,
        totalDurationSec: run.snapshot.brief.durationSec,
        confirmedShots: run.snapshot.shots,
        evidenceHits: state.evidenceHits.map((h) => ({
          chunkId: h.chunkId,
          documentId: h.documentId,
          version: h.version,
          sourceTitle: h.sourceTitle,
          text: h.text,
          category: h.category,
        })),
        references: refs,
        branchHistory: history.map((h) => ({
          id: h.id,
          branchId: h.branchId,
          versionId: h.versionId,
          kind: h.kind,
          sourceVersion: h.sourceVersion,
          shotId: h.shotId,
          text: JSON.stringify(h.content),
        })),
        lowPriorityItems: [],
      });

      repository.recordContextAudit({
        runId: run.id,
        projectId: run.projectId,
        versionId: run.versionId,
        branchId: run.branchId,
        step: "GENERATE_SCRIPT",
        audit: assembled.audit,
      });

      if (!assembled.ok) {
        repository.updateCreativeRun(run.id, {
          status: "AWAITING_MANUAL_REVIEW",
          pauseReason: assembled.code,
          pendingAction: { kind: assembled.code, message: assembled.message },
        });
        return { status: "AWAITING_MANUAL_REVIEW", nextStage: "END" };
      }

      repository.createOrGetCreativeStep({
        runId: run.id,
        revision: run.snapshotRevision,
        step: "ASSEMBLE_CONTEXT",
        status: "SUCCEEDED",
        output: { contextVersion: assembled.audit.contextVersion, estimatedTokens: assembled.audit.estimatedTokens },
      });

      return {
        contextVersion: assembled.audit.contextVersion,
        assembledPrompt: assembled.promptPayload,
        assembledImageCount: assembled.images.length,
        nextStage: "generate_script",
      };
    })

    .addNode("generate_script", async (state): Promise<Partial<GraphState>> => {
      const run = repository.getCreativeRun(state.runId)!;
      const existingStep = repository.findCreativeStepByKey({
        runId: run.id,
        revision: run.snapshotRevision,
        step: "GENERATE_SCRIPT",
        attempt: 1,
      });
      if (existingStep?.status === "SUCCEEDED" && existingStep.output?.script) {
        const cachedScript = existingStep.output.script as CanvasScript;
        return {
          shots: run.snapshot.shots,
          claims: cachedScript.claims ?? [],
          nextStage: "validate_script",
        };
      }

      const scriptRef = parseModelKey(run.snapshot.models.scriptModel) ?? {
        providerId: project.reasoningProviderId!,
        modelId: project.reasoningModelId!,
      };
      const script = await adapters.generateScript({
        run,
        promptPayload: state.assembledPrompt,
        evidenceHits: state.evidenceHits,
        imageCount: state.assembledImageCount,
        providerId: scriptRef.providerId,
        modelId: scriptRef.modelId,
      });

      const { step } = repository.createOrGetCreativeStep({
        runId: run.id,
        revision: run.snapshotRevision,
        step: "GENERATE_SCRIPT",
        status: "SUCCEEDED",
        output: { script },
      });
      if (step.status !== "SUCCEEDED") {
        repository.updateCreativeStep(step.id, { status: "SUCCEEDED", output: { script } });
      }

      const mappedShots: CreativeSnapshotShot[] = script.shots.map((part, index) => {
        const shotId = part.shotId || `shot-${index + 1}`;
        const claimEvidence = (script.claims ?? [])
          .filter((c) => c.shotId === shotId)
          .flatMap((c) => c.evidenceIds);
        return {
          shotId,
          revision: 1,
          durationSec: part.seconds,
          visualDesc: part.visual,
          motionPrompt: part.motion,
          dialogue: part.dialogue,
          locked: false,
          evidenceIds: [...new Set(claimEvidence.length ? claimEvidence : state.evidenceIds.slice(0, 2))],
        };
      });

      repository.updateCreativeRun(run.id, {
        snapshot: {
          ...run.snapshot,
          brief: { ...run.snapshot.brief, storySummary: script.summary },
          shots: mappedShots,
        },
        state: {
          script,
          claims: script.claims ?? [],
        },
      });
      repository.appendBranchHistory({
        projectId: run.projectId,
        versionId: run.versionId,
        branchId: run.branchId,
        runId: run.id,
        kind: "SCRIPT_DRAFT",
        shotId: null,
        sourceVersion: run.snapshotRevision,
        content: { summary: script.summary, shotCount: mappedShots.length },
      });

      return {
        shots: mappedShots,
        claims: script.claims ?? [],
        nextStage: "validate_script",
      };
    })

    .addNode("validate_script", async (state): Promise<Partial<GraphState>> => {
      const run = repository.getCreativeRun(state.runId)!;
      const script = (run.state as { script?: CanvasScript }).script;
      if (!script) return { nextStage: "confirm_plan" };

      const claimCheck = verifyClaimsAgainstEvidence({
        productId: run.snapshot.productId ?? null,
        prohibitedClaims: project.prohibitedClaims,
        candidates: state.evidenceHits,
        claims: script.claims ?? [],
        fullScriptText: JSON.stringify(script),
      });

      let validation = validateCanvasScript(script, {
        targetDurationSec: run.snapshot.brief.durationSec,
        prohibitedClaims: project.prohibitedClaims,
        verifyClaims: () => claimCheck.issues,
      });

      // 时长误差且无硬拦截时尝试对未锁定镜头自动配平（单镜保持 4–15 秒）
      if (!validation.valid && !validation.hasHardBlock && validation.issues.every((i) => i.code === "TOTAL_DURATION_MISMATCH" || i.code === "SHOT_DURATION_OUT_OF_RANGE")) {
        const rebalanced = rebalanceUnlockedShotDurations(
          run.snapshot.shots.map((s) => ({ shotId: s.shotId, seconds: s.durationSec, locked: s.locked })),
          run.snapshot.brief.durationSec,
        );
        if (rebalanced.ok) {
          const updatedShots = run.snapshot.shots.map((s) => ({
            ...s,
            durationSec: rebalanced.shots.find((r) => r.shotId === s.shotId)?.seconds ?? s.durationSec,
          }));
          const updatedScript: CanvasScript = {
            ...script,
            shots: script.shots.map((s, idx) => ({ ...s, seconds: updatedShots[idx]?.durationSec ?? s.seconds })),
          };
          repository.updateCreativeRun(run.id, {
            snapshot: { ...run.snapshot, shots: updatedShots },
            state: { script: updatedScript },
          });
          validation = validateCanvasScript(updatedScript, {
            targetDurationSec: run.snapshot.brief.durationSec,
            prohibitedClaims: project.prohibitedClaims,
            verifyClaims: () => claimCheck.issues,
          });
        }
      }

      repository.createOrGetCreativeStep({
        runId: run.id,
        revision: run.snapshotRevision,
        step: "VALIDATE_SCRIPT",
        status: validation.valid ? "SUCCEEDED" : "AWAITING_INPUT",
        output: { valid: validation.valid, issues: validation.issues, verifiedClaims: claimCheck.verifiedClaims },
      });

      if (!validation.valid) {
        const status: CreativeRunStatus = claimCheck.needsEvidence ? "AWAITING_EVIDENCE" : "AWAITING_MANUAL_REVIEW";
        const reason = claimCheck.hasProhibitedClaim
          ? "PROHIBITED_CLAIM"
          : claimCheck.needsEvidence
            ? "CLAIM_EVIDENCE_UNVERIFIED"
            : "SCRIPT_VALIDATION_FAILED";
        repository.updateCreativeRun(run.id, {
          status,
          pauseReason: reason,
          pendingAction: {
            kind: reason,
            expectedRevision: run.snapshotRevision,
            issues: validation.issues,
            verifiedClaims: claimCheck.verifiedClaims,
            message: validation.issues[0]?.message ?? "剧本未通过校验，请调整后再继续。",
          },
          state: { validationIssues: validation.issues, verifiedClaims: claimCheck.verifiedClaims },
        });
        return { status, pauseReason: reason, nextStage: "END" };
      }

      repository.updateCreativeRun(run.id, {
        state: { validationIssues: [], verifiedClaims: claimCheck.verifiedClaims },
      });
      return { nextStage: "confirm_plan" };
    })

    .addNode("confirm_plan", async (state): Promise<Partial<GraphState>> => {
      const run = repository.getCreativeRun(state.runId)!;
      const approval = (run.state as { approval?: { action?: string } }).approval;
      const pricingPreview = estimateRunTotalCost(repository, run);

      if (approval?.action !== "CONFIRM") {
        repository.updateCreativeRun(run.id, {
          status: "AWAITING_CONFIRMATION",
          pauseReason: pricingPreview.pricingStatus === "UNKNOWN" ? "PRICING_UNKNOWN_REQUIRES_CONFIRM" : "CONFIRM_SCRIPT_AND_BUDGET",
          pendingAction: {
            kind: "CONFIRM_SCRIPT_AND_BUDGET",
            expectedRevision: run.snapshotRevision,
            estimatedTotalCents: pricingPreview.estimatedTotalCents,
            pricingStatus: pricingPreview.pricingStatus,
            budgetCapCents: run.budget.capCents,
            currency: run.budget.currency,
            shotCount: run.snapshot.shots.length,
            message: pricingPreview.pricingStatus === "UNKNOWN"
              ? "当前部分模型无可靠价格，请设置单次费用上限并人工确认后再进入付费生成。"
              : `请确认 ${run.snapshot.shots.length} 个分镜剧本与费用预估（约 ${pricingPreview.estimatedTotalCents} 分）后进入生成。`,
          },
          budgetPricingKnown: pricingPreview.pricingStatus === "KNOWN",
        });
        return { status: "AWAITING_CONFIRMATION", nextStage: "END" };
      }

      // 价格未知且未设置费用上限时仍然暂停，禁止盲目扣费
      if (pricingPreview.pricingStatus === "UNKNOWN" && run.budget.capCents === null) {
        repository.updateCreativeRun(run.id, {
          status: "AWAITING_CONFIRMATION",
          pauseReason: "PRICING_UNKNOWN_CAP_REQUIRED",
          pendingAction: {
            kind: "SET_BUDGET_CAP",
            expectedRevision: run.snapshotRevision,
            pricingStatus: "UNKNOWN",
            message: "所选模型缺少价格配置，请先设置本次费用上限再继续自动付费流程。",
          },
        });
        return { status: "AWAITING_CONFIRMATION", nextStage: "END" };
      }

      return { nextStage: "dispatch_frames" };
    })

    .addNode("dispatch_frames", async (state): Promise<Partial<GraphState>> => {
      const run = repository.getCreativeRun(state.runId)!;
      if (run.status === "CANCELLED") return { status: "CANCELLED", nextStage: "END" };

      const imgRef = parseModelKey(run.snapshot.models.imageModel) ?? (
        project.imageProviderId && project.imageModelId
          ? { providerId: project.imageProviderId, modelId: project.imageModelId }
          : null
      );
      const refs = resolveBranchReferences(run);
      const waitingJobIds: string[] = [];
      const dispatchedJobs: Record<string, string> = {};

      for (const shot of run.snapshot.shots) {
        // 已有有效首帧（例如 skipScript 复用外部素材或已成功产出）则跳过生成
        if (shot.frameJobId || (shot.frameSourceKind && shot.frameSourceKind !== "NONE" && shot.frameSourceId)) {
          continue;
        }
        const shotImgRef = parseModelKey(shot.imageModel) ?? imgRef;
        if (!shotImgRef) {
          repository.updateCreativeRun(run.id, {
            status: "AWAITING_MANUAL_REVIEW",
            pauseReason: "MODEL_NOT_CONFIGURED",
            pendingAction: { kind: "MODEL_NOT_CONFIGURED", targetPage: "settings", message: "未配置生图模型，请先在设置中配置。" },
          });
          return { status: "AWAITING_MANUAL_REVIEW", nextStage: "END" };
        }

        const frameNode = run.snapshot.nodes.find((n) => n.shotId === shot.shotId && n.kind === "text2img");
        const stepKey = `FRAME:${shot.shotId}:r${shot.revision}`;
        const existingStep = repository.findCreativeStepByKey({
          runId: run.id,
          nodeId: frameNode?.id ?? `frame-${shot.shotId}`,
          shotId: shot.shotId,
          revision: shot.revision,
          step: "GENERATE_FRAME",
          attempt: 1,
        });
        if (existingStep?.jobId) {
          const existingJob = repository.getJob(existingStep.jobId);
          if (existingJob?.status === "SUCCEEDED") {
            repository.applyShotArtifactResult(run.id, { shotId: shot.shotId, expectedShotRevision: shot.revision, stage: "FRAME", jobId: existingJob.id });
            dispatchedJobs[stepKey] = existingJob.id;
            continue;
          }
          if (existingJob && (existingJob.status === "QUEUED" || existingJob.status === "RUNNING")) {
            waitingJobIds.push(existingJob.id);
            dispatchedJobs[stepKey] = existingJob.id;
            continue;
          }
        }

        const canvasInput: CanvasJobInput = {
          kind: "image",
          providerId: shotImgRef.providerId,
          modelId: shotImgRef.modelId,
          prompt: shot.visualDesc,
          ratio: run.snapshot.brief.ratio,
          duration: shot.durationSec,
          platform: run.snapshot.brief.platform,
          ...(refs.length ? { references: refs } : {}),
          runId: run.id,
        };

        try {
          const submitted = submitCanvasJob({
            database,
            repository,
            storage,
            projectId: run.projectId,
            input: canvasInput,
            creativeStep: {
              runId: run.id,
              nodeId: frameNode?.id ?? `frame-${shot.shotId}`,
              shotId: shot.shotId,
              revision: shot.revision,
              step: "GENERATE_FRAME",
              attempt: 1,
            },
          });
          dispatchedJobs[stepKey] = submitted.job.id;
          if (submitted.created) {
            await adapters.enqueueCanvasJob(submitted.job);
            if (submitted.step) {
              const latestJob = repository.getJob(submitted.job.id);
              if (latestJob?.status === "SUCCEEDED") {
                repository.updateCreativeStep(submitted.step.id, { enqueueState: "ENQUEUED", status: "SUCCEEDED" });
              } else {
                repository.markCreativeStepEnqueued(submitted.step.id);
                waitingJobIds.push(submitted.job.id);
              }
            }
          } else {
            const latestJob = repository.getJob(submitted.job.id);
            if (latestJob && (latestJob.status === "QUEUED" || latestJob.status === "RUNNING")) {
              waitingJobIds.push(submitted.job.id);
            }
          }
        } catch (error) {
          if (error instanceof CanvasSubmitError && error.code === "BUDGET_EXCEEDED") {
            repository.updateCreativeRun(run.id, {
              status: "AWAITING_MANUAL_REVIEW",
              pauseReason: "BUDGET_EXCEEDED",
              pendingAction: { kind: "BUDGET_EXCEEDED", expectedRevision: run.snapshotRevision, message: error.message },
            });
            return { status: "AWAITING_MANUAL_REVIEW", nextStage: "END" };
          }
          throw error;
        }
      }

      if (waitingJobIds.length > 0) {
        return { stepJobs: dispatchedJobs, waitingJobIds, nextStage: "END" };
      }
      return { stepJobs: dispatchedJobs, waitingJobIds: [], nextStage: "review_frames" };
    })

    .addNode("review_frames", async (state): Promise<Partial<GraphState>> => {
      const run = repository.getCreativeRun(state.runId)!;
      const roundsMap = getRepairRoundsMap(run);
      const maxRounds = run.snapshot.budget.maxRepairRoundsPerShot ?? DEFAULT_MAX_REPAIR_ROUNDS;
      const newReviews: CreativeReview[] = [];
      let needsFrameRegen = false;

      for (const shot of run.snapshot.shots) {
        const mediaJobId = shot.frameJobId;
        if (!mediaJobId) continue;

        const existingReview = run.reviews.find(
          (r) => r.shotId === shot.shotId && r.revision === shot.revision && r.stage === "FRAME" && r.sourceJobId === mediaJobId,
        );
        let review = existingReview;
        if (!review) {
          const outcome = await adapters.reviewMedia({
            run,
            shot,
            stage: "FRAME",
            mediaJobId,
            reviewerModelKey: run.snapshot.models.reviewModel ?? null,
          });
          review = repository.createCreativeReview({
            runId: run.id,
            projectId: run.projectId,
            shotId: shot.shotId,
            revision: shot.revision,
            stage: "FRAME",
            verdict: outcome.verdict,
            confidence: outcome.confidence,
            issues: outcome.issues,
            evidence: outcome.evidence,
            suggestedFix: outcome.suggestedFix,
            sampledTimestampsSec: outcome.sampledTimestampsSec,
            reviewerModelId: run.snapshot.models.reviewModel ?? null,
            sourceJobId: mediaJobId,
            assetHash: null,
          });
          repository.createOrGetCreativeStep({
            runId: run.id,
            shotId: shot.shotId,
            revision: shot.revision,
            step: "REVIEW_FRAME",
            status: review.verdict === "PASS" ? "SUCCEEDED" : "AWAITING_INPUT",
            output: { reviewId: review.id, verdict: review.verdict, confidence: review.confidence },
          });
          newReviews.push(review);
        }

        if (review.verdict === "PASS") continue;

        const imgRef = parseModelKey(shot.imageModel) ?? parseModelKey(run.snapshot.models.imageModel);
        const imgProvider = imgRef ? repository.getProvider(imgRef.providerId) : undefined;
        const imgModel = imgProvider?.models.find((m) => m.id === imgRef?.modelId);
        const repairCost = imgModel
          ? estimateCanvasJobCostCents(imgModel, {
            kind: "image",
            providerId: imgProvider!.id,
            modelId: imgModel.id,
            prompt: shot.visualDesc,
            ratio: run.snapshot.brief.ratio,
            duration: shot.durationSec,
            platform: run.snapshot.brief.platform,
            runId: run.id,
          })
          : { status: "UNKNOWN" as const, amountCents: null };

        const decision = decideRepairAction({
          review,
          shotLocked: Boolean(shot.locked),
          completedRepairRounds: roundsMap[shot.shotId] ?? 0,
          maxRepairRounds: maxRounds,
          estimatedRepairCents: repairCost.amountCents,
          remainingBudgetCents: run.budget.remainingCents,
          pricingStatus: repairCost.status,
        });

        if (decision.decision === "MANUAL_REVIEW") {
          repository.updateCreativeRun(run.id, {
            status: "AWAITING_MANUAL_REVIEW",
            pauseReason: decision.reason,
            pendingAction: {
              kind: decision.reason,
              expectedRevision: run.snapshotRevision,
              shotId: shot.shotId,
              reviewId: review.id,
              message: decision.message,
            },
          });
          return { reviewFindings: newReviews, status: "AWAITING_MANUAL_REVIEW", nextStage: "END" };
        }

        if (decision.decision === "AUTO_REPAIR") {
          const suggestedVisual = typeof decision.suggestedFix?.visualDesc === "string" && decision.suggestedFix.visualDesc.trim()
            ? decision.suggestedFix.visualDesc.trim()
            : `${shot.visualDesc}（修正要求：${review.issues.map((i) => i.message).join("；")}）`;
          const nextRound = (roundsMap[shot.shotId] ?? 0) + 1;
          roundsMap[shot.shotId] = nextRound;
          const patched = repository.patchCreativeRunShot(run.id, shot.shotId, {
            changeKind: "visual",
            visualDesc: suggestedVisual,
          });
          if (patched.kind === "updated") {
            repository.updateCreativeRun(run.id, { state: { repairRoundsByShot: roundsMap } });
            repository.createOrGetCreativeStep({
              runId: run.id,
              shotId: shot.shotId,
              revision: patched.shot.revision,
              step: "REPAIR_FRAME",
              attempt: nextRound,
              status: "SUCCEEDED",
              output: { reviewId: review.id, updatedVisualDesc: suggestedVisual },
            });
            needsFrameRegen = true;
          }
        }
      }

      return {
        reviewFindings: newReviews,
        nextStage: needsFrameRegen ? "dispatch_frames" : "dispatch_videos",
      };
    })

    .addNode("dispatch_videos", async (state): Promise<Partial<GraphState>> => {
      const run = repository.getCreativeRun(state.runId)!;
      if (run.status === "CANCELLED") return { status: "CANCELLED", nextStage: "END" };

      const defaultVidRef = parseModelKey(run.snapshot.models.videoModel);
      const waitingJobIds: string[] = [];
      const dispatchedJobs: Record<string, string> = {};

      for (const shot of run.snapshot.shots) {
        if (shot.videoJobId && !shot.staleVideo) continue;
        const vidRef = parseModelKey(shot.videoModel) ?? defaultVidRef;
        if (!vidRef) {
          // 若用户未配置视频模型，停在可交付首帧状态或提示去设置
          repository.updateCreativeRun(run.id, {
            status: "AWAITING_MANUAL_REVIEW",
            pauseReason: "VIDEO_MODEL_NOT_CONFIGURED",
            pendingAction: { kind: "MODEL_NOT_CONFIGURED", targetPage: "settings", message: "未配置视频生成模型，请前往设置配置方舟视频模型。" },
          });
          return { status: "AWAITING_MANUAL_REVIEW", nextStage: "END" };
        }
        const source = shot.frameJobId
          ? { kind: "canvas" as const, id: shot.frameJobId }
          : shot.frameSourceKind === "ASSET" && shot.frameSourceId
            ? { kind: "asset" as const, id: shot.frameSourceId }
            : shot.frameSourceKind === "OUTPUT" && shot.frameSourceId
              ? { kind: "output" as const, id: shot.frameSourceId }
              : shot.frameSourceKind === "CANVAS" && shot.frameSourceId
                ? { kind: "canvas" as const, id: shot.frameSourceId }
                : null;
        if (!source) continue;

        const videoNode = run.snapshot.nodes.find((n) => n.shotId === shot.shotId && n.kind === "img2vid");
        const stepKey = `VIDEO:${shot.shotId}:r${shot.revision}`;
        const existingStep = repository.findCreativeStepByKey({
          runId: run.id,
          nodeId: videoNode?.id ?? `video-${shot.shotId}`,
          shotId: shot.shotId,
          revision: shot.revision,
          step: "GENERATE_VIDEO",
          attempt: 1,
        });
        if (existingStep?.jobId) {
          const existingJob = repository.getJob(existingStep.jobId);
          if (existingJob?.status === "SUCCEEDED") {
            repository.applyShotArtifactResult(run.id, { shotId: shot.shotId, expectedShotRevision: shot.revision, stage: "VIDEO", jobId: existingJob.id });
            dispatchedJobs[stepKey] = existingJob.id;
            continue;
          }
          if (existingJob && (existingJob.status === "QUEUED" || existingJob.status === "RUNNING")) {
            waitingJobIds.push(existingJob.id);
            dispatchedJobs[stepKey] = existingJob.id;
            continue;
          }
        }

        const canvasInput: CanvasJobInput = {
          kind: "video",
          providerId: vidRef.providerId,
          modelId: vidRef.modelId,
          prompt: shot.motionPrompt || shot.visualDesc,
          ratio: run.snapshot.brief.ratio,
          duration: shot.durationSec,
          platform: run.snapshot.brief.platform,
          source,
          runId: run.id,
        };

        try {
          const submitted = submitCanvasJob({
            database,
            repository,
            storage,
            projectId: run.projectId,
            input: canvasInput,
            creativeStep: {
              runId: run.id,
              nodeId: videoNode?.id ?? `video-${shot.shotId}`,
              shotId: shot.shotId,
              revision: shot.revision,
              step: "GENERATE_VIDEO",
              attempt: 1,
            },
          });
          dispatchedJobs[stepKey] = submitted.job.id;
          if (submitted.created) {
            await adapters.enqueueCanvasJob(submitted.job);
            if (submitted.step) {
              const latestJob = repository.getJob(submitted.job.id);
              if (latestJob?.status === "SUCCEEDED") {
                repository.updateCreativeStep(submitted.step.id, { enqueueState: "ENQUEUED", status: "SUCCEEDED" });
              } else {
                repository.markCreativeStepEnqueued(submitted.step.id);
                waitingJobIds.push(submitted.job.id);
              }
            }
          } else {
            const latestJob = repository.getJob(submitted.job.id);
            if (latestJob && (latestJob.status === "QUEUED" || latestJob.status === "RUNNING")) {
              waitingJobIds.push(submitted.job.id);
            }
          }
        } catch (error) {
          if (error instanceof CanvasSubmitError && error.code === "BUDGET_EXCEEDED") {
            repository.updateCreativeRun(run.id, {
              status: "AWAITING_MANUAL_REVIEW",
              pauseReason: "BUDGET_EXCEEDED",
              pendingAction: { kind: "BUDGET_EXCEEDED", expectedRevision: run.snapshotRevision, message: error.message },
            });
            return { status: "AWAITING_MANUAL_REVIEW", nextStage: "END" };
          }
          throw error;
        }
      }

      if (waitingJobIds.length > 0) {
        return { stepJobs: dispatchedJobs, waitingJobIds, nextStage: "END" };
      }
      return { stepJobs: dispatchedJobs, waitingJobIds: [], nextStage: "review_videos" };
    })

    .addNode("review_videos", async (state): Promise<Partial<GraphState>> => {
      const run = repository.getCreativeRun(state.runId)!;
      const roundsMap = getRepairRoundsMap(run);
      const maxRounds = run.snapshot.budget.maxRepairRoundsPerShot ?? DEFAULT_MAX_REPAIR_ROUNDS;
      const newReviews: CreativeReview[] = [];
      let needsVideoRegen = false;

      for (const shot of run.snapshot.shots) {
        const videoJobId = shot.videoJobId;
        if (!videoJobId) continue;

        const existingReview = run.reviews.find(
          (r) => r.shotId === shot.shotId && r.revision === shot.revision && r.stage === "VIDEO" && r.sourceJobId === videoJobId,
        );
        let review = existingReview;
        if (!review) {
          const outcome = await adapters.reviewMedia({
            run,
            shot,
            stage: "VIDEO",
            mediaJobId: videoJobId,
            reviewerModelKey: run.snapshot.models.reviewModel ?? null,
          });
          review = repository.createCreativeReview({
            runId: run.id,
            projectId: run.projectId,
            shotId: shot.shotId,
            revision: shot.revision,
            stage: "VIDEO",
            verdict: outcome.verdict,
            confidence: outcome.confidence,
            issues: outcome.issues,
            evidence: outcome.evidence,
            suggestedFix: outcome.suggestedFix,
            sampledTimestampsSec: outcome.sampledTimestampsSec,
            reviewerModelId: run.snapshot.models.reviewModel ?? null,
            sourceJobId: videoJobId,
            assetHash: null,
          });
          repository.createOrGetCreativeStep({
            runId: run.id,
            shotId: shot.shotId,
            revision: shot.revision,
            step: "REVIEW_VIDEO",
            status: review.verdict === "PASS" ? "SUCCEEDED" : "AWAITING_INPUT",
            output: { reviewId: review.id, verdict: review.verdict, confidence: review.confidence },
          });
          newReviews.push(review);
        }

        if (review.verdict === "PASS") continue;

        const vidRef = parseModelKey(shot.videoModel) ?? parseModelKey(run.snapshot.models.videoModel);
        const vidProvider = vidRef ? repository.getProvider(vidRef.providerId) : undefined;
        const vidModel = vidProvider?.models.find((m) => m.id === vidRef?.modelId);
        const repairCost = vidModel
          ? estimateCanvasJobCostCents(vidModel, {
            kind: "video",
            providerId: vidProvider!.id,
            modelId: vidModel.id,
            prompt: shot.motionPrompt,
            ratio: run.snapshot.brief.ratio,
            duration: shot.durationSec,
            platform: run.snapshot.brief.platform,
            runId: run.id,
          })
          : { status: "UNKNOWN" as const, amountCents: null };

        const decision = decideRepairAction({
          review,
          shotLocked: Boolean(shot.locked),
          completedRepairRounds: roundsMap[shot.shotId] ?? 0,
          maxRepairRounds: maxRounds,
          estimatedRepairCents: repairCost.amountCents,
          remainingBudgetCents: run.budget.remainingCents,
          pricingStatus: repairCost.status,
        });

        if (decision.decision === "MANUAL_REVIEW") {
          repository.updateCreativeRun(run.id, {
            status: "AWAITING_MANUAL_REVIEW",
            pauseReason: decision.reason,
            pendingAction: {
              kind: decision.reason,
              expectedRevision: run.snapshotRevision,
              shotId: shot.shotId,
              reviewId: review.id,
              message: decision.message,
            },
          });
          return { reviewFindings: newReviews, status: "AWAITING_MANUAL_REVIEW", nextStage: "END" };
        }

        if (decision.decision === "AUTO_REPAIR") {
          const suggestedMotion = typeof decision.suggestedFix?.motionPrompt === "string" && decision.suggestedFix.motionPrompt.trim()
            ? decision.suggestedFix.motionPrompt.trim()
            : `${shot.motionPrompt}（运镜修正：${review.issues.map((i) => i.message).join("；")}）`;
          const nextRound = (roundsMap[shot.shotId] ?? 0) + 1;
          roundsMap[shot.shotId] = nextRound;
          const patched = repository.patchCreativeRunShot(run.id, shot.shotId, {
            changeKind: "motion",
            motionPrompt: suggestedMotion,
          });
          if (patched.kind === "updated") {
            repository.updateCreativeRun(run.id, { state: { repairRoundsByShot: roundsMap } });
            repository.createOrGetCreativeStep({
              runId: run.id,
              shotId: shot.shotId,
              revision: patched.shot.revision,
              step: "REPAIR_VIDEO",
              attempt: nextRound,
              status: "SUCCEEDED",
              output: { reviewId: review.id, updatedMotionPrompt: suggestedMotion },
            });
            needsVideoRegen = true;
          }
        }
      }

      return {
        reviewFindings: newReviews,
        nextStage: needsVideoRegen ? "dispatch_videos" : "deliver",
      };
    })

    .addNode("deliver", async (state): Promise<Partial<GraphState>> => {
      const run = repository.getCreativeRun(state.runId)!;
      const staleShots = run.snapshot.shots.filter((s) => s.staleVideo);
      if (staleShots.length > 0) {
        repository.updateCreativeRun(run.id, {
          status: "AWAITING_MANUAL_REVIEW",
          pauseReason: "STALE_DOWNSTREAM_VIDEO",
          pendingAction: {
            kind: "STALE_DOWNSTREAM_VIDEO",
            expectedRevision: run.snapshotRevision,
            shotIds: staleShots.map((s) => s.shotId),
            message: "存在下游视频尚未更新的镜头，禁止把旧视频作为新版本交付。",
          },
        });
        return { status: "AWAITING_MANUAL_REVIEW", nextStage: "END" };
      }

      const deliveryManifest = {
        runId: run.id,
        projectId: run.projectId,
        versionId: run.versionId,
        branchId: run.branchId,
        snapshotRevision: run.snapshotRevision,
        deliveredAt: new Date().toISOString(),
        shots: run.snapshot.shots.map((shot, order) => {
          const latestFrameReview = [...run.reviews].reverse().find((r) => r.shotId === shot.shotId && r.stage === "FRAME");
          const latestVideoReview = [...run.reviews].reverse().find((r) => r.shotId === shot.shotId && r.stage === "VIDEO");
          return {
            order: order + 1,
            shotId: shot.shotId,
            revision: shot.revision,
            durationSec: shot.durationSec,
            frameJobId: shot.frameJobId ?? null,
            videoJobId: shot.videoJobId ?? null,
            evidenceIds: shot.evidenceIds ?? [],
            reviewRequired: Boolean(shot.reviewRequired),
            frameReviewVerdict: latestFrameReview?.verdict ?? null,
            videoReviewVerdict: latestVideoReview?.verdict ?? null,
          };
        }),
      };

      repository.createOrGetCreativeStep({
        runId: run.id,
        revision: run.snapshotRevision,
        step: "DELIVER",
        status: "SUCCEEDED",
        output: { deliveryManifest },
      });
      repository.updateCreativeRun(run.id, {
        status: "SUCCEEDED",
        pauseReason: null,
        pendingAction: null,
        state: { deliveryManifest },
      });
      return { status: "SUCCEEDED", nextStage: "END" };
    })

    .addEdge(START, "parse_brief")
    .addConditionalEdges("parse_brief", (s) => s.nextStage, {
      retrieve_evidence: "retrieve_evidence",
      confirm_plan: "confirm_plan",
      dispatch_frames: "dispatch_frames",
      END,
    })
    .addConditionalEdges("retrieve_evidence", (s) => s.nextStage, {
      assemble_context: "assemble_context",
      END,
    })
    .addConditionalEdges("assemble_context", (s) => s.nextStage, {
      generate_script: "generate_script",
      END,
    })
    .addEdge("generate_script", "validate_script")
    .addConditionalEdges("validate_script", (s) => s.nextStage, {
      confirm_plan: "confirm_plan",
      END,
    })
    .addConditionalEdges("confirm_plan", (s) => s.nextStage, {
      dispatch_frames: "dispatch_frames",
      END,
    })
    .addConditionalEdges("dispatch_frames", (s) => s.nextStage, {
      review_frames: "review_frames",
      END,
    })
    .addConditionalEdges("review_frames", (s) => s.nextStage, {
      dispatch_frames: "dispatch_frames",
      dispatch_videos: "dispatch_videos",
      END,
    })
    .addConditionalEdges("dispatch_videos", (s) => s.nextStage, {
      review_videos: "review_videos",
      END,
    })
    .addConditionalEdges("review_videos", (s) => s.nextStage, {
      dispatch_videos: "dispatch_videos",
      deliver: "deliver",
      END,
    })
    .addEdge("deliver", END)
    .compile({ checkpointer });

  await graph.invoke(
    {
      runId: initialRun.id,
      projectId: initialRun.projectId,
      versionId: initialRun.versionId,
      branchId: initialRun.branchId,
      snapshotRevision: initialRun.snapshotRevision,
      shots: initialRun.snapshot.shots,
      status: initialRun.status,
    },
    { configurable: { thread_id: initialRun.threadId } },
  );

  return repository.getCreativeRun(runId)!;
}

function estimateRunTotalCost(repository: EcomRepository, run: CreativeRun): {
  estimatedTotalCents: number | null;
  pricingStatus: "KNOWN" | "UNKNOWN";
} {
  let total = 0;
  let unknown = false;
  const defaultImg = parseModelKey(run.snapshot.models.imageModel);
  const defaultVid = parseModelKey(run.snapshot.models.videoModel);

  for (const shot of run.snapshot.shots) {
    if (!shot.frameJobId) {
      const ref = parseModelKey(shot.imageModel) ?? defaultImg;
      const model = ref ? repository.getProvider(ref.providerId)?.models.find((m) => m.id === ref.modelId) : undefined;
      if (model?.pricing?.perImageCents != null) total += model.pricing.perImageCents;
      else unknown = true;
    }
    if (!shot.videoJobId && (shot.videoModel || defaultVid)) {
      const ref = parseModelKey(shot.videoModel) ?? defaultVid;
      const model = ref ? repository.getProvider(ref.providerId)?.models.find((m) => m.id === ref.modelId) : undefined;
      if (model?.pricing?.perVideoSecondCents != null) total += model.pricing.perVideoSecondCents * shot.durationSec;
      else unknown = true;
    }
  }
  return {
    estimatedTotalCents: unknown ? null : total,
    pricingStatus: unknown ? "UNKNOWN" : "KNOWN",
  };
}
