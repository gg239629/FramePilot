import { Alert, App, Button, Checkbox, Collapse, Divider, Drawer, Empty, Input, InputNumber, Select, Space, Tag } from "antd";
import {
  AlertTriangle,
  CheckCircle2,
  Pause,
  Play,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Wrench,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import type { ProjectDetail } from "../../api/adapters/projectDetail";
import {
  useCancelCreativeRun,
  useConfirmCreativeRun,
  useCreateCreativeRun,
  useCreativeRun,
  useCreativeRuns,
  usePauseCreativeRun,
  useRepairCreativeRun,
  useResumeCreativeRun,
  type CreativeRun,
  type CreativeSnapshot,
} from "../../api/hooks/useCreativeRuns";
import type { ProviderConfig } from "../../api/hooks/useProviders";
import { API_BASE_URL } from "../../config/env";
import { errorText } from "../../lib/errorText";
import { embeddingModelOptions, visualReviewModelOptions } from "../../lib/modelOptions";
import { canvasModels } from "./canvasRunner";
import {
  createHookVariant,
  enforceReferenceCap,
  syncMasterBodyToLockedVariants,
  syncTvcStateToCanvasGraph,
} from "./adFlowEngine";
import {
  ensureCanvasBranchIds,
  versionSpecs,
  type HookStyleId,
  type ProjectTvcState,
  type TvcShot,
  type TvcVersion,
} from "./tvcStore";

interface CreativeRunPanelProps {
  detail: ProjectDetail;
  state: ProjectTvcState;
  providers: ProviderConfig[];
  open: boolean;
  onClose: () => void;
  onApplyRunToCanvas: (next: ProjectTvcState) => void;
  onOpenSettings?: () => void;
  onInspectEvidence?: (chunkId: string) => void;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const RUN_STATUS_META: Record<string, { color: string; label: string }> = {
  QUEUED: { color: "processing", label: "排队中" },
  RUNNING: { color: "processing", label: "编排执行中" },
  AWAITING_EVIDENCE: { color: "orange", label: "等待补证或改写" },
  AWAITING_CONFIRMATION: { color: "gold", label: "等待人工确认剧本与预算" },
  AWAITING_MANUAL_REVIEW: { color: "red", label: "转人工核实" },
  PAUSED: { color: "default", label: "已暂停" },
  SUCCEEDED: { color: "green", label: "已完成" },
  FAILED: { color: "red", label: "失败" },
  CANCELLED: { color: "default", label: "已取消" },
};

const VERDICT_META: Record<string, { color: string; label: string }> = {
  PASS: { color: "green", label: "评审通过" },
  NEEDS_REPAIR: { color: "orange", label: "需定向修复" },
  NEEDS_MANUAL_REVIEW: { color: "red", label: "需人工确认" },
};

function formatYuan(cents: number | null | undefined): string {
  if (typeof cents !== "number") return "未知";
  return `¥${(cents / 100).toFixed(2)}`;
}

function makeIdempotencyKey(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function buildSnapshotFromCanvas(params: {
  detail: ProjectDetail;
  state: ProjectTvcState;
  activeVersion: TvcVersion;
  branchId: string;
  rootNodeId: string | null;
  productId: string | null;
  brandId: string | null;
  skipScript: boolean;
  scriptModel: string | null;
  imageModel: string | null;
  videoModel: string | null;
  embeddingModel: string | null;
  reviewModel: string | null;
  budgetCapCents: number | null;
}): CreativeSnapshot {
  const normalized = ensureCanvasBranchIds(params.state);
  const assets: CreativeSnapshot["assets"] = [];
  const seenAssets = new Set<string>();
  const pushAsset = (entry: CreativeSnapshot["assets"][number]) => {
    if (assets.length >= 6) return;
    if (!UUID_RE.test(entry.id)) return;
    const key = `${entry.kind}:${entry.id}`;
    if (seenAssets.has(key)) return;
    seenAssets.add(key);
    assets.push(entry);
  };

  // 1. 优先写入策划页选中的商品参考图（遵循 6 张总上限）与绑定的出镜模特参考图
  const lead = normalized.characters[0];
  const actorPortraitId = lead?.portraitId && UUID_RE.test(lead.portraitId) ? lead.portraitId : undefined;
  const actorFaceId =
    !actorPortraitId && lead?.hasReferenceFace && lead.modelId && UUID_RE.test(lead.modelId)
      ? lead.modelId
      : undefined;
  const hasActorRef = Boolean(actorPortraitId || actorFaceId);

  const selectedProductRefs = normalized.brief.selectedProductRefs ?? [];
  const { refs: cappedProductRefs } = enforceReferenceCap(selectedProductRefs, hasActorRef);
  for (const ref of cappedProductRefs) {
    if (ref.kind === "output") {
      pushAsset({
        kind: "output",
        id: ref.id,
        role: "product",
        description: `${params.detail.name} 选中商品成图`,
      });
    } else {
      const matched = params.detail.assets.find((a) => a.id === ref.id);
      if (matched && !matched.mimeType.startsWith("image/")) continue;
      pushAsset({
        kind: "asset",
        id: ref.id,
        role: "product",
        description: matched?.originalName || `${params.detail.name} 商品参考图`,
      });
    }
  }

  if (actorPortraitId) {
    pushAsset({
      kind: "portrait",
      id: actorPortraitId,
      role: "actor",
      description: `出镜模特 ${lead?.name ?? "主角"}`,
    });
  } else if (actorFaceId) {
    pushAsset({
      kind: "face",
      id: actorFaceId,
      role: "actor",
      description: `出镜模特 ${lead?.name ?? "主角"}`,
    });
  }

  // 2. 补充画布已挂载节点的有效图片引用
  for (const node of normalized.graphNodes) {
    if (node.reference && UUID_RE.test(node.reference.id)) {
      pushAsset({
        kind: node.reference.kind,
        id: node.reference.id,
        role: node.materialRole ?? "product",
        description: node.title,
      });
    }
  }

  // 3. 回退补充项目图片类素材（严格过滤掉 video/* 避免后端 VALIDATION_ERROR 400）
  for (const asset of params.detail.assets) {
    if (!asset.mimeType.startsWith("image/")) continue;
    pushAsset({
      kind: "asset",
      id: asset.id,
      role: asset.kind === "PRODUCT" ? "product" : "scene",
      description: asset.originalName,
    });
  }

  const rootPromptNode = normalized.graphNodes.find((n) => n.id === params.rootNodeId);
  const promptText =
    rootPromptNode?.prompt.trim() ||
    normalized.brief.directorPrompt.trim() ||
    `${params.detail.name} 15秒短视频广告`;
  const specs = versionSpecs(normalized, params.activeVersion);

  return {
    schemaVersion: 1,
    projectId: params.detail.id,
    versionId: params.activeVersion.id,
    branchId: params.branchId,
    productId: params.productId,
    brandId: params.brandId,
    rootNodeId: params.rootNodeId,
    skipScript: params.skipScript,
    brief: {
      prompt: promptText,
      platform: specs.platform,
      ratio: specs.aspectRatio,
      durationSec: specs.targetDurationSec,
      style: normalized.brief.style,
      storySummary: normalized.brief.storySummary,
    },
    models: {
      scriptModel: params.scriptModel,
      imageModel: params.imageModel,
      videoModel: params.videoModel,
      embeddingModel: params.embeddingModel,
      reviewModel: params.reviewModel,
    },
    assets: assets.slice(0, 6),
    nodes: normalized.graphNodes.map((node) => ({
      id: node.id,
      kind: node.kind,
      title: node.title,
      branchId: node.branchId,
      shotId: node.shotId,
      materialRole: node.materialRole,
      scriptShotIndex: node.scriptShotIndex,
      reference: node.reference && UUID_RE.test(node.reference.id) ? node.reference : undefined,
      prompt: node.prompt,
      model: node.model,
      aspectRatio: node.aspectRatio,
      durationSec: node.durationSec,
      jobId: node.jobId && UUID_RE.test(node.jobId) ? node.jobId : undefined,
      status: node.status,
    })),
    edges: normalized.graphEdges.map((edge) => ({
      id: edge.id,
      fromNodeId: edge.fromNodeId,
      toNodeId: edge.toNodeId,
    })),
    shots: params.activeVersion.shots.map((shot) => ({
      shotId: shot.id,
      revision: shot.revision ?? 1,
      durationSec: shot.durationSec,
      visualDesc: shot.visualDesc,
      motionPrompt: shot.motionPrompt ?? shot.cameraStyle,
      dialogue: shot.dialogue,
      subtitleOverlay: shot.subtitleOverlay,
      locked: Boolean(shot.locked),
      frameSourceKind:
        shot.frame.sourceKind === "LOCAL_UPLOAD" ? "NONE" : shot.frame.sourceKind,
      frameSourceId: shot.frame.sourceId && UUID_RE.test(shot.frame.sourceId) ? shot.frame.sourceId : null,
      imageModel: shot.frame.imageModel,
      videoModel: shot.videoModel,
      evidenceIds: shot.evidenceIds,
      reviewRequired: Boolean(shot.reviewRequired),
      staleVideo: Boolean(shot.staleVideo),
    })),
    budget: {
      capCents: params.budgetCapCents,
      currency: "CNY",
      maxRepairRoundsPerShot: 2,
    },
  };
}

/**
 * 画布自动编排与运行恢复抽屉：以服务端 SQLite 持久化状态为唯一真相源，
 * 支持分支运行、暂停/恢复/取消、补证或改写、剧本与预算确认、定向局部修复及单向写回画布。
 */
export function CreativeRunPanel({
  detail,
  state,
  providers,
  open,
  onClose,
  onApplyRunToCanvas,
  onOpenSettings,
  onInspectEvidence,
}: CreativeRunPanelProps) {
  const { notification } = App.useApp();
  const activeVersion = state.versions.find((v) => v.id === state.activeVersionId) ?? state.versions[0]!;
  const choices = useMemo(() => canvasModels(providers, detail), [providers, detail]);
  const embedOptions = useMemo(() => embeddingModelOptions(providers), [providers]);
  const reviewOptions = useMemo(() => visualReviewModelOptions(providers), [providers]);

  const runsQuery = useCreativeRuns(open ? detail.id : undefined);
  const runs = runsQuery.data?.items ?? [];
  const [selectedRunId, setSelectedRunId] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!selectedRunId && runs[0]) {
      setSelectedRunId(runs[0].id);
    }
  }, [runs, selectedRunId]);

  const runDetailQuery = useCreativeRun(open ? selectedRunId : undefined);
  const activeRun: CreativeRun | undefined = runDetailQuery.data ?? runs.find((r) => r.id === selectedRunId);

  const createRun = useCreateCreativeRun(detail.id);
  const confirmRun = useConfirmCreativeRun(detail.id);
  const pauseRun = usePauseCreativeRun(detail.id);
  const resumeRun = useResumeCreativeRun(detail.id);
  const cancelRun = useCancelCreativeRun(detail.id);
  const repairRun = useRepairCreativeRun(detail.id);

  // 分支启动参数
  const branchOptions = useMemo(() => {
    const normalized = ensureCanvasBranchIds(state);
    const items: Array<{ value: string; label: string; rootNodeId: string | null }> = [];
    const seen = new Set<string>();
    for (const node of normalized.graphNodes) {
      if (node.branchId && !seen.has(node.branchId)) {
        seen.add(node.branchId);
        items.push({
          value: node.branchId,
          label: `${node.title} (${node.branchId})`,
          rootNodeId: node.kind === "prompt" ? node.id : null,
        });
      }
    }
    const fallbackBranch = activeVersion.branchId ?? "branch-main";
    if (!seen.has(fallbackBranch)) {
      items.unshift({
        value: fallbackBranch,
        label: `${activeVersion.name} (${fallbackBranch})`,
        rootNodeId: null,
      });
    }
    return items;
  }, [state, activeVersion]);

  const [branchId, setBranchId] = useState<string>(branchOptions[0]?.value ?? "branch-main");
  const [productId, setProductId] = useState("");
  const [brandId, setBrandId] = useState("");
  const [budgetCapYuan, setBudgetCapYuan] = useState<number | null>(
    state.brief.budgetCapCents != null ? state.brief.budgetCapCents / 100 : 20,
  );
  const [skipScript, setSkipScript] = useState(false);
  const [embeddingModel, setEmbeddingModel] = useState<string>("");
  const [reviewModel, setReviewModel] = useState<string>("");
  const [missingModelWarning, setMissingModelWarning] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (activeVersion.branchId && branchOptions.some((b) => b.value === activeVersion.branchId)) {
      setBranchId(activeVersion.branchId);
    } else if (branchOptions[0]) {
      setBranchId(branchOptions[0].value);
    }
    if (state.brief.budgetCapCents != null) {
      setBudgetCapYuan(state.brief.budgetCapCents / 100);
    }
  }, [open, activeVersion.branchId, branchOptions, state.brief.budgetCapCents]);

  // 暂停交互状态
  const [supplementTitle, setSupplementTitle] = useState("补充商品说明");
  const [supplementText, setSupplementText] = useState("");
  const [rewrittenPrompt, setRewrittenPrompt] = useState("");
  const [confirmCapYuan, setConfirmCapYuan] = useState<number | null>(20);
  const [repairChangeKind, setRepairChangeKind] = useState<"visual" | "motion" | "dialogue" | "subtitle">("visual");
  const [repairInstruction, setRepairInstruction] = useState("");

  useEffect(() => {
    if (!embeddingModel && embedOptions[0]) setEmbeddingModel(embedOptions[0].value);
  }, [embedOptions, embeddingModel]);

  useEffect(() => {
    if (!reviewModel && reviewOptions[0]) setReviewModel(reviewOptions[0].value);
  }, [reviewOptions, reviewModel]);

  useEffect(() => {
    if (activeRun) {
      setConfirmCapYuan(activeRun.budget.capCents != null ? activeRun.budget.capCents / 100 : null);
      setRewrittenPrompt(activeRun.snapshot.brief.prompt);
    }
  }, [activeRun?.id, activeRun?.snapshotRevision]);

  const handleStartBranch = async () => {
    const scriptKey = choices.scriptKey(state.brief.preferredModels?.script ?? "") ?? choices.script[0]?.value ?? null;
    const imageKey = choices.imageKey(state.brief.preferredModels?.image ?? "") ?? choices.image[0]?.value ?? null;
    const videoKey = choices.videoKey(state.brief.preferredModels?.video ?? "") ?? choices.video[0]?.value ?? null;
    if (!skipScript && !scriptKey) {
      setMissingModelWarning("缺少可用的导演/剧本模型，请先前往模型设置完成配置。");
      return;
    }
    if (!imageKey && !videoKey) {
      setMissingModelWarning("缺少可用的生图或视频模型，请先前往模型设置完成配置。");
      return;
    }
    setMissingModelWarning(null);

    const branchMeta = branchOptions.find((item) => item.value === branchId);
    const snapshot = buildSnapshotFromCanvas({
      detail,
      state,
      activeVersion,
      branchId,
      rootNodeId: branchMeta?.rootNodeId ?? null,
      productId: productId.trim() || null,
      brandId: brandId.trim() || null,
      skipScript,
      scriptModel: scriptKey,
      imageModel: imageKey,
      videoModel: videoKey,
      embeddingModel: embeddingModel || null,
      reviewModel: reviewModel || null,
      budgetCapCents: budgetCapYuan != null ? Math.round(budgetCapYuan * 100) : null,
    });

    try {
      const created = await createRun.mutateAsync({
        versionId: activeVersion.id,
        branchId,
        productId: productId.trim() || null,
        brandId: brandId.trim() || null,
        rootNodeId: branchMeta?.rootNodeId ?? null,
        skipScript,
        autoStart: true,
        idempotencyKey: makeIdempotencyKey("run"),
        snapshot,
      });
      setSelectedRunId(created.id);
      notification.success({ title: `已创建分支运行（${created.branchId}）` });
    } catch (error) {
      const msg = errorText(error);
      if (msg.includes("MODEL_NOT_CONFIGURED") || msg.includes("未配置")) {
        setMissingModelWarning(msg);
      }
      notification.error({ title: "创建分支运行失败", description: msg });
    }
  };

  const handleConfirm = async (
    action: "CONFIRM" | "SUPPLEMENT_EVIDENCE" | "REWRITE_BRIEF" | "RESOLVE_MANUAL",
  ) => {
    if (!activeRun) return;
    try {
      await confirmRun.mutateAsync({
        runId: activeRun.id,
        body: {
          expectedRevision: activeRun.snapshotRevision,
          idempotencyKey: makeIdempotencyKey(action.toLowerCase()),
          action,
          budgetCapCents: confirmCapYuan != null ? Math.round(confirmCapYuan * 100) : activeRun.budget.capCents,
          budgetCurrency: activeRun.budget.currency,
          supplementTitle: action === "SUPPLEMENT_EVIDENCE" ? supplementTitle.trim() || "补充资料" : undefined,
          supplementText: action === "SUPPLEMENT_EVIDENCE" ? supplementText.trim() : undefined,
          rewrittenPrompt: action === "REWRITE_BRIEF" ? rewrittenPrompt.trim() : undefined,
        },
      });
      setSupplementText("");
      notification.success({ title: "已提交确认指令" });
    } catch (error) {
      notification.error({ title: "提交确认失败", description: errorText(error) });
    }
  };

  const handleRepairShot = async (shotId: string, shotRevision: number) => {
    if (!activeRun) return;
    try {
      await repairRun.mutateAsync({
        runId: activeRun.id,
        body: {
          shotId,
          expectedRevision: shotRevision,
          idempotencyKey: makeIdempotencyKey(`repair-${shotId}`),
          changeKind: repairChangeKind,
          instruction: repairInstruction.trim() || undefined,
        },
      });
      setRepairInstruction("");
      notification.success({ title: `已发起镜头 ${shotId} 的定向修复` });
    } catch (error) {
      notification.error({ title: "定向修复失败", description: errorText(error) });
    }
  };

  const handleSyncRunShotsToCanvas = () => {
    if (!activeRun) return;
    const runShots = activeRun.snapshot.shots;
    if (!runShots.length) return;
    const targetVersion =
      state.versions.find((v) => v.id === activeRun.versionId) ?? activeVersion;
    const nextShots: TvcShot[] = runShots.map((shot, idx) => {
      const existing = targetVersion.shots.find((s) => s.id === shot.shotId);
      // 过期版本不覆盖更新的本地镜头草稿
      if (existing && (existing.revision ?? 1) > shot.revision) {
        return existing;
      }
      const frameSourceId = shot.frameSourceId ?? existing?.frame.sourceId;
      const keepExistingFrameUrl =
        Boolean(existing?.frame.localUrl) &&
        (!shot.frameSourceId || shot.frameSourceId === existing?.frame.sourceId);
      const nextFrameKind = shot.frameSourceKind ?? existing?.frame.sourceKind ?? "NONE";
      const derivedFrameUrl =
        nextFrameKind === "CANVAS" && frameSourceId && !keepExistingFrameUrl
          ? `${API_BASE_URL}/files/canvas/${frameSourceId}`
          : keepExistingFrameUrl
            ? existing?.frame.localUrl
            : undefined;
      const derivedVideoUrl = shot.videoJobId
        ? `${API_BASE_URL}/files/canvas/${shot.videoJobId}`
        : existing?.videoUrl;
      return {
        id: shot.shotId,
        revision: shot.revision,
        durationSec: shot.durationSec,
        sceneName: existing?.sceneName ?? `画面 ${idx + 1}`,
        cameraStyle: existing?.cameraStyle ?? "中景 · 平稳推进",
        characterIds: existing?.characterIds ?? [],
        productFeatured: existing?.productFeatured ?? true,
        visualDesc: shot.visualDesc,
        motionPrompt: shot.motionPrompt,
        speaker: existing?.speaker ?? "旁白",
        dialogue: shot.dialogue,
        subtitleOverlay: shot.subtitleOverlay ?? shot.dialogue,
        audioCue: existing?.audioCue ?? "自然环境音",
        frame: {
          sourceKind: nextFrameKind,
          sourceId: frameSourceId,
          localUrl: derivedFrameUrl,
          label: existing?.frame.label ?? `镜头 ${idx + 1}`,
          prompt: shot.visualDesc,
          imageModel: shot.imageModel ?? existing?.frame.imageModel,
          status: frameSourceId ? "READY" : existing?.frame.status ?? "EMPTY",
        },
        videoModel: shot.videoModel ?? existing?.videoModel ?? "",
        videoUrl: derivedVideoUrl,
        locked: Boolean(shot.locked),
        reusedFromShotId: existing?.reusedFromShotId,
        evidenceIds: shot.evidenceIds ?? [],
        reviewRequired: Boolean(shot.reviewRequired),
        staleVideo: Boolean(shot.staleVideo),
        videoStatus: derivedVideoUrl ? "READY" : existing?.videoStatus ?? "IDLE",
      };
    });

    const updatedMaster: TvcVersion = {
      ...targetVersion,
      branchId: activeRun.branchId,
      draftSource: "AI_RUN",
      shots: nextShots,
      updatedAt: new Date().toISOString(),
    };
    let nextState: ProjectTvcState = syncMasterBodyToLockedVariants({
      ...state,
      canvasClearedByUser: false,
      brief: { ...state.brief, pendingHookPlan: undefined },
      versions: state.versions.map((version) =>
        version.id === targetVersion.id ? updatedMaster : version,
      ),
    });

    const pendingHooks = state.brief.pendingHookPlan;
    let derivedCount = 0;
    if (pendingHooks && pendingHooks.count > 1) {
      const cycle: HookStyleId[] = ["pain-question", "result-first", "visual-contrast", "benefit-direct"];
      const created: TvcVersion[] = [];
      for (let i = 0; i < pendingHooks.count - 1; i += 1) {
        const style = pendingHooks.styles[i + 1] ?? pendingHooks.styles[i] ?? cycle[(i + 1) % cycle.length]!;
        created.push(
          createHookVariant({
            state: { ...nextState, versions: [...nextState.versions, ...created] },
            master: updatedMaster,
            detail,
            hookStyle: style,
            index: nextState.versions.length + created.length,
          }),
        );
      }
      derivedCount = created.length;
      nextState = {
        ...nextState,
        versions: [...nextState.versions, ...created],
      };
    }

    onApplyRunToCanvas(
      syncTvcStateToCanvasGraph(nextState, detail, "append", {
        replaceBranchId: updatedMaster.branchId,
      }),
    );
    notification.success({
      title:
        derivedCount > 0
          ? `已同步主版分镜并派生 ${derivedCount} 个 Hook 对照版`
          : "已将本次运行的分镜与引用证据同步到工作台",
    });
  };

  const stateRecord = (activeRun?.state ?? {}) as Record<string, unknown>;
  const claims = Array.isArray(stateRecord.claims)
    ? (stateRecord.claims as Array<{ claimId: string; shotId: string; claimText: string; evidenceIds: string[]; verified?: boolean; issues?: string[] }>)
    : [];
  const validationIssues = Array.isArray(stateRecord.validationIssues)
    ? (stateRecord.validationIssues as Array<{ code: string; shotId?: string | null; field: string; message: string; hardBlock?: boolean }>)
    : [];
  const evidenceDegraded = Boolean(stateRecord.evidenceDegraded);
  const evidenceDegradedReason = typeof stateRecord.evidenceDegradedReason === "string" ? stateRecord.evidenceDegradedReason : null;

  return (
    <Drawer
      title={
        <Space>
          <Sparkles size={16} aria-hidden />
          <span>分支自动编排与运行恢复</span>
        </Space>
      }
      open={open}
      onClose={onClose}
      size={600}
      destroyOnHidden={false}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {missingModelWarning ? (
          <Alert
            type="error"
            showIcon
            title={missingModelWarning}
            action={
              onOpenSettings ? (
                <Button size="small" icon={<Settings size={12} />} onClick={onOpenSettings}>
                  前往设置
                </Button>
              ) : undefined
            }
          />
        ) : null}

        {/* 新建分支运行表单 */}
        <section
          aria-label="分支运行配置"
          style={{
            border: "1px solid var(--border-subtle, #e2e8f0)",
            borderRadius: 10,
            padding: 12,
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong style={{ fontSize: 13 }}>启动分支编排</strong>
            <Checkbox checked={skipScript} onChange={(e) => setSkipScript(e.target.checked)}>
              跳过剧本，直接用现有画面生视频
            </Checkbox>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 120px", gap: 8 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              目标创意分支
              <Select
                aria-label="选择创意分支"
                size="small"
                value={branchId}
                options={branchOptions}
                onChange={setBranchId}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              预算上限（元）
              <InputNumber
                aria-label="预算上限"
                size="small"
                style={{ width: "100%" }}
                min={0}
                step={1}
                value={budgetCapYuan}
                onChange={(val) => setBudgetCapYuan(val)}
              />
            </label>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              商品型号（检索隔离）
              <Input
                aria-label="运行商品型号"
                size="small"
                placeholder="如 M1"
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              品牌标识
              <Input
                aria-label="运行品牌标识"
                size="small"
                placeholder="如 MetroPods"
                value={brandId}
                onChange={(e) => setBrandId(e.target.value)}
              />
            </label>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              Embedding 模型（可选）
              <Select
                aria-label="运行 Embedding 模型"
                size="small"
                allowClear
                placeholder="仅 BM25"
                value={embeddingModel || undefined}
                options={embedOptions}
                onChange={(v) => setEmbeddingModel(v ?? "")}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              视觉评审模型（可选）
              <Select
                aria-label="运行视觉评审模型"
                size="small"
                allowClear
                placeholder="未配置时转人工"
                value={reviewModel || undefined}
                options={reviewOptions}
                onChange={(v) => setReviewModel(v ?? "")}
              />
            </label>
          </div>

          <Space>
            <Button
              type="primary"
              icon={<Play size={13} />}
              loading={createRun.isPending}
              onClick={() => void handleStartBranch()}
            >
              运行分支
            </Button>
            {onOpenSettings ? (
              <Button size="small" icon={<Settings size={12} />} onClick={onOpenSettings}>
                模型与价格设置
              </Button>
            ) : null}
          </Space>
        </section>

        <Divider style={{ margin: "2px 0" }} />

        {/* 已持久化的运行历史选择器 */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <strong style={{ fontSize: 13 }}>服务端运行记录（刷新可恢复）</strong>
          <Select
            size="small"
            style={{ minWidth: 260 }}
            aria-label="切换运行记录"
            placeholder="暂无运行记录"
            value={activeRun?.id}
            options={runs.map((run) => ({
              value: run.id,
              label: `${run.branchId} · ${RUN_STATUS_META[run.status]?.label ?? run.status} · rev ${run.snapshotRevision}`,
            }))}
            onChange={setSelectedRunId}
          />
        </div>

        {!activeRun ? (
          <Empty description="暂无运行记录，点击上方「运行分支」发起可追溯自动编排" />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {/* 状态与控制条 */}
            <div
              style={{
                border: "1px solid var(--border-subtle, #e2e8f0)",
                borderRadius: 10,
                padding: 12,
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <Space size={6}>
                  <Tag color={RUN_STATUS_META[activeRun.status]?.color ?? "default"}>
                    {RUN_STATUS_META[activeRun.status]?.label ?? activeRun.status}
                  </Tag>
                  <span style={{ fontSize: 12, color: "var(--text-2, #64748b)" }}>
                    分支：{activeRun.branchId} · 快照版本 rev {activeRun.snapshotRevision}
                  </span>
                </Space>
                <Space size={6}>
                  {activeRun.status === "RUNNING" || activeRun.status === "QUEUED" ? (
                    <Button
                      size="small"
                      icon={<Pause size={12} />}
                      loading={pauseRun.isPending}
                      onClick={() => void pauseRun.mutateAsync(activeRun.id)}
                    >
                      暂停
                    </Button>
                  ) : null}
                  {activeRun.status === "PAUSED" ? (
                    <Button
                      size="small"
                      type="primary"
                      icon={<Play size={12} />}
                      loading={resumeRun.isPending}
                      onClick={() => void resumeRun.mutateAsync(activeRun.id)}
                    >
                      继续
                    </Button>
                  ) : null}
                  {activeRun.status !== "CANCELLED" && activeRun.status !== "SUCCEEDED" ? (
                    <Button
                      size="small"
                      danger
                      icon={<XCircle size={12} />}
                      loading={cancelRun.isPending}
                      onClick={() => void cancelRun.mutateAsync(activeRun.id)}
                    >
                      取消
                    </Button>
                  ) : null}
                  {activeRun.snapshot.shots.length > 0 ? (
                    <Button size="small" icon={<RefreshCw size={12} />} onClick={handleSyncRunShotsToCanvas}>
                      写回画布分镜
                    </Button>
                  ) : null}
                </Space>
              </div>

              <div style={{ fontSize: 12, color: "var(--text-2, #64748b)" }}>
                运行 ID：{activeRun.id}
              </div>

              {activeRun.pauseReason ? (
                <Alert
                  type={activeRun.status === "AWAITING_MANUAL_REVIEW" ? "error" : "warning"}
                  showIcon
                  title={`暂停原因：${activeRun.pauseReason}`}
                />
              ) : null}

              {evidenceDegraded ? (
                <Alert
                  type="info"
                  showIcon
                  title="检索降级为 BM25 关键词模式"
                  description={evidenceDegradedReason ?? undefined}
                />
              ) : null}

              {/* 预算摘要 */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                  gap: 6,
                  background: "var(--surface-2, #f8fafc)",
                  padding: 8,
                  borderRadius: 6,
                  fontSize: 12,
                }}
              >
                <div>
                  <div style={{ color: "var(--text-2, #64748b)" }}>费用上限</div>
                  <strong>{formatYuan(activeRun.budget.capCents)}</strong>
                </div>
                <div>
                  <div style={{ color: "var(--text-2, #64748b)" }}>已预留</div>
                  <strong>{formatYuan(activeRun.budget.reservedCents)}</strong>
                </div>
                <div>
                  <div style={{ color: "var(--text-2, #64748b)" }}>已结算</div>
                  <strong>{formatYuan(activeRun.budget.settledCents)}</strong>
                </div>
                <div>
                  <div style={{ color: "var(--text-2, #64748b)" }}>定价状态</div>
                  <Tag color={activeRun.budget.pricingStatus === "UNKNOWN" ? "orange" : "green"} style={{ margin: 0 }}>
                    {activeRun.budget.pricingStatus === "UNKNOWN" ? "价格未知" : "已知定价"}
                  </Tag>
                </div>
              </div>
            </div>

            {/* 证据不足 / 冲突：补证或改写操作区 */}
            {activeRun.status === "AWAITING_EVIDENCE" ? (
              <section
                aria-label="证据核验处理"
                style={{
                  border: "1px solid #f59e0b",
                  borderRadius: 10,
                  padding: 12,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <strong style={{ fontSize: 13 }}>
                  <AlertTriangle size={14} style={{ marginRight: 4, verticalAlign: -2 }} />
                  卖点缺少依据或存在规范冲突，请补充资料或改写创意后重新检索
                </strong>
                {validationIssues.map((issue, idx) => (
                  <Alert
                    key={`${issue.code}-${idx}`}
                    type="error"
                    title={`${issue.field}（${issue.code}）`}
                    description={issue.message}
                  />
                ))}
                <Input
                  size="small"
                  aria-label="补充资料标题"
                  placeholder="补充资料标题"
                  value={supplementTitle}
                  onChange={(e) => setSupplementTitle(e.target.value)}
                />
                <Input.TextArea
                  rows={3}
                  aria-label="补充资料正文"
                  placeholder="输入可证实的商品事实补充资料..."
                  value={supplementText}
                  onChange={(e) => setSupplementText(e.target.value)}
                />
                <Button
                  type="primary"
                  size="small"
                  disabled={!supplementText.trim()}
                  loading={confirmRun.isPending}
                  onClick={() => void handleConfirm("SUPPLEMENT_EVIDENCE")}
                >
                  补充资料并重新检索
                </Button>
                <Divider style={{ margin: "4px 0" }}>或改写广告简报</Divider>
                <Input.TextArea
                  rows={2}
                  aria-label="改写后的创意说明"
                  value={rewrittenPrompt}
                  onChange={(e) => setRewrittenPrompt(e.target.value)}
                />
                <Button
                  size="small"
                  disabled={!rewrittenPrompt.trim()}
                  loading={confirmRun.isPending}
                  onClick={() => void handleConfirm("REWRITE_BRIEF")}
                >
                  改写创意并重新检索
                </Button>
              </section>
            ) : null}

            {/* 人工确认剧本与预算 */}
            {activeRun.status === "AWAITING_CONFIRMATION" ? (
              <section
                aria-label="人工确认剧本与预算"
                style={{
                  border: "1px solid #2563eb",
                  borderRadius: 10,
                  padding: 12,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <strong style={{ fontSize: 13 }}>
                  <ShieldCheck size={14} style={{ marginRight: 4, verticalAlign: -2 }} />
                  待确认剧本、证据与费用上限（确认后才会进入付费生成）
                </strong>
                {activeRun.budget.pricingStatus === "UNKNOWN" ? (
                  <Alert
                    type="warning"
                    showIcon
                    title="部分模型未配置可靠单价，请设置本次费用上限并人工确认后再继续"
                  />
                ) : null}
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 12 }}>确认本次费用上限（元）：</span>
                  <InputNumber
                    aria-label="确认费用上限"
                    size="small"
                    min={0}
                    value={confirmCapYuan}
                    onChange={(val) => setConfirmCapYuan(val)}
                  />
                </div>
                <Button
                  type="primary"
                  icon={<CheckCircle2 size={14} />}
                  loading={confirmRun.isPending}
                  onClick={() => void handleConfirm("CONFIRM")}
                >
                  确认剧本与预算并开始生成
                </Button>
              </section>
            ) : null}

            {/* 转人工核实 */}
            {activeRun.status === "AWAITING_MANUAL_REVIEW" ? (
              <section
                aria-label="人工核实处理"
                style={{
                  border: "1px solid #dc2626",
                  borderRadius: 10,
                  padding: 12,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <strong style={{ fontSize: 13 }}>需人工核实后方可继续</strong>
                <div style={{ fontSize: 12, color: "var(--text-2, #64748b)" }}>
                  系统已暂停自动重试与付费调用，防止重复扣费或低置信度误改。核对后可手动恢复或前往画布修改。
                </div>
                <Button
                  size="small"
                  type="primary"
                  loading={confirmRun.isPending}
                  onClick={() => void handleConfirm("RESOLVE_MANUAL")}
                >
                  已完成人工核实，标记继续
                </Button>
              </section>
            ) : null}

            {/* 卖点与证据来源 */}
            {claims.length > 0 ? (
              <section style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <strong style={{ fontSize: 13 }}>卖点与引用出处</strong>
                {claims.map((claim) => (
                  <div
                    key={claim.claimId}
                    style={{
                      border: "1px solid var(--border-subtle, #e2e8f0)",
                      borderRadius: 8,
                      padding: "8px 10px",
                      fontSize: 12,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <span>{claim.claimText}</span>
                      <Tag color={claim.verified === false ? "red" : "green"}>
                        {claim.verified === false ? "待核验" : "已核验"}
                      </Tag>
                    </div>
                    <Space size={4} wrap style={{ marginTop: 4 }}>
                      {claim.evidenceIds.map((chunkId) => (
                        <Button
                          key={chunkId}
                          size="small"
                          type="link"
                          style={{ padding: 0, height: "auto", fontSize: 12 }}
                          onClick={() => onInspectEvidence?.(chunkId)}
                        >
                          查看原文 [{chunkId.slice(0, 12)}]
                        </Button>
                      ))}
                    </Space>
                  </div>
                ))}
              </section>
            ) : null}

            {/* 视觉评审结果与定向局部修复 */}
            {activeRun.snapshot.shots.length > 0 ? (
              <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <strong style={{ fontSize: 13 }}>镜头评审与定向修复</strong>
                  <Space size={4}>
                    <Select
                      size="small"
                      aria-label="修复范围"
                      value={repairChangeKind}
                      style={{ width: 128 }}
                      options={[
                        { value: "visual", label: "画面（首帧+视频）" },
                        { value: "motion", label: "运镜（仅视频）" },
                        { value: "dialogue", label: "台词（仅字幕）" },
                        { value: "subtitle", label: "字幕（仅字幕）" },
                      ]}
                      onChange={setRepairChangeKind}
                    />
                    <Input
                      size="small"
                      aria-label="定向修复说明"
                      style={{ width: 150 }}
                      placeholder="修复说明（可选）"
                      value={repairInstruction}
                      onChange={(e) => setRepairInstruction(e.target.value)}
                    />
                  </Space>
                </div>

                {activeRun.snapshot.shots.map((shot, idx) => {
                  const shotReviews = activeRun.reviews.filter((r) => r.shotId === shot.shotId);
                  const latestReview = shotReviews[shotReviews.length - 1];
                  return (
                    <div
                      key={shot.shotId}
                      style={{
                        border: "1px solid var(--border-subtle, #e2e8f0)",
                        borderRadius: 8,
                        padding: 10,
                        fontSize: 12,
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                        <Space size={4} wrap>
                          <strong>
                            镜头 {idx + 1}（{shot.shotId} · v{shot.revision}）
                          </strong>
                          <Tag>{shot.durationSec}s</Tag>
                          {shot.locked ? <Tag color="blue">已锁定</Tag> : null}
                          {shot.reviewRequired ? <Tag color="red">资料待复核</Tag> : null}
                          {shot.staleVideo ? <Tag color="orange">视频待更新</Tag> : null}
                          {latestReview ? (
                            <Tag color={VERDICT_META[latestReview.verdict]?.color ?? "default"}>
                              {latestReview.stage === "FRAME" ? "首帧" : "视频"} ·{" "}
                              {VERDICT_META[latestReview.verdict]?.label ?? latestReview.verdict} (
                              {Math.round(latestReview.confidence * 100)}%)
                            </Tag>
                          ) : null}
                        </Space>
                        <Button
                          size="small"
                          icon={<Wrench size={12} />}
                          disabled={Boolean(shot.locked)}
                          loading={repairRun.isPending}
                          onClick={() => void handleRepairShot(shot.shotId, shot.revision)}
                        >
                          定向修复
                        </Button>
                      </div>

                      <div style={{ color: "var(--text-2, #64748b)" }}>{shot.visualDesc}</div>

                      {latestReview && latestReview.issues.length > 0 ? (
                        <div style={{ color: "var(--warning)" }}>
                          评审问题：{latestReview.issues.map((i) => `${i.category}: ${i.message}`).join("；")}
                        </div>
                      ) : null}
                      {shotReviews.length > 1 ? (
                        <div style={{ color: "var(--text-2, #64748b)" }}>
                          历史评审对比：{shotReviews.map((r) => `v${r.revision}/${r.stage}:${r.verdict}`).join(" → ")}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </section>
            ) : null}

            {/* 步骤与上下文审计折叠区 */}
            <Collapse
              size="small"
              items={[
                {
                  key: "steps",
                  label: `执行步骤与任务映射 (${activeRun.steps.length})`,
                  children: (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
                      {activeRun.steps.length === 0 ? (
                        <span style={{ color: "var(--text-2, #64748b)" }}>暂无步骤记录</span>
                      ) : (
                        activeRun.steps.map((step) => (
                          <div key={step.id} style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                            <span>
                              {step.step} · {step.shotId} (v{step.revision} #{step.attempt})
                            </span>
                            <Space size={4}>
                              <Tag>{step.status}</Tag>
                              {step.jobId ? <code>{step.jobId.slice(0, 8)}</code> : null}
                            </Space>
                          </div>
                        ))
                      )}
                    </div>
                  ),
                },
                {
                  key: "context",
                  label: `上下文 Token 预算审计 (${activeRun.contextAudits.length})`,
                  children: (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12 }}>
                      {activeRun.contextAudits.length === 0 ? (
                        <span style={{ color: "var(--text-2, #64748b)" }}>暂无上下文装配记录</span>
                      ) : (
                        activeRun.contextAudits.map((audit, idx) => (
                          <div key={`${audit.contextVersion}-${idx}`}>
                            <div>
                              <strong>{audit.modelId}</strong> · {audit.estimatedTokens} / {audit.inputBudget} tokens（
                              {audit.countingMethod}）
                              {audit.textOnlyDowngraded ? <Tag color="orange" style={{ marginLeft: 4 }}>纯文本降级</Tag> : null}
                            </div>
                            <div style={{ color: "var(--text-2, #64748b)" }}>
                              保留 {audit.includedIds.length} 项 · 裁剪 {audit.droppedIds.length} 项 · 图片 {audit.imageCount} 张
                            </div>
                            {audit.reason.length > 0 ? (
                              <div style={{ color: "var(--text-2, #64748b)" }}>说明：{audit.reason.join("；")}</div>
                            ) : null}
                          </div>
                        ))
                      )}
                    </div>
                  ),
                },
              ]}
            />
          </div>
        )}
      </div>
    </Drawer>
  );
}
