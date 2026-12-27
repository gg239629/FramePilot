import { Alert, App, Button, Checkbox, Input, Modal, Segmented, Select, Tag, Tooltip } from "antd";
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Copy,
  Download,
  Film,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Subtitles,
  Volume2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";

import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { useConfirmCreativeRun, useCreativeRuns, type CreativeRun } from "../../api/hooks/useCreativeRuns";
import {
  createHookVariant,
  resolveMasterVersion,
  syncMasterBodyToLockedVariants,
  syncTvcStateToCanvasGraph,
} from "./adFlowEngine";
import { canvasModels, videoSource, getShotNode, useCanvasRunner } from "./canvasRunner";
import { useProviders } from "../../api/hooks/useProviders";
import { useModels } from "../../api/hooks/useModels";
import {
  buildTvcProductionManifest,
  buildTvcSrt,
  resolveFrameUrl,
  shotLabel,
  totalTvcDuration,
  versionSpecs,
  type ProjectTvcState,
  type ShotRenderStatus,
  type TvcShot,
  type TvcVersion,
} from "./tvcStore";
import { TvcPreviewPlayer } from "./TvcPreviewPlayer";
import styles from "./tvcWorkbench.module.css";

interface TvcSynthesisStageProps {
  detail: ProjectDetail;
  state: ProjectTvcState;
  onChange: (next: ProjectTvcState) => void;
  onBackToShots: () => void;
  onOpenRunPanel?: () => void;
  onInspectEvidence?: (chunkId: string) => void;
}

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

function resolveInheritedReview(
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

function assessClipForDelivery(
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

const STATUS_BADGE: Record<ShotRenderStatus, { label: string; tone?: "accent" | "success" | "warning" | "danger" }> = {
  IDLE: { label: "待生成" },
  QUEUED: { label: "排队中", tone: "warning" },
  RENDERING: { label: "生成中", tone: "accent" },
  READY: { label: "已完成", tone: "success" },
  FAILED: { label: "失败", tone: "danger" },
};

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function TvcSynthesisStage({
  detail,
  state,
  onChange,
  onBackToShots,
  onOpenRunPanel,
  onInspectEvidence,
}: TvcSynthesisStageProps) {
  const { notification, modal } = App.useApp();
  const modelsQuery = useModels();
  const models = modelsQuery.data?.items ?? [];
  const runsQuery = useCreativeRuns(detail.id);
  const confirmRun = useConfirmCreativeRun(detail.id);
  const allRuns = runsQuery.data?.items ?? [];

  const activeVersion =
    state.versions.find((v) => v.id === state.activeVersionId) ?? state.versions[0]!;
  const latestRun =
    allRuns.find((r) => r.branchId === activeVersion.branchId) ?? allRuns[0];
  const activeSpecs = versionSpecs(state, activeVersion);
  const activeMaster = resolveMasterVersion(state, activeVersion.id);
  const [selectedShotId, setSelectedShotId] = useState<string | undefined>(
    activeVersion.shots[0]?.id,
  );
  const [exportOpen, setExportOpen] = useState(false);
  const [includeSrt, setIncludeSrt] = useState(true);
  const [includeManifest, setIncludeManifest] = useState(true);
  const [manualApproveUnpassed, setManualApproveUnpassed] = useState(false);
  const [manualApproveNote, setManualApproveNote] = useState("");

  const stateRef = useRef(state);
  stateRef.current = state;
  const choices = canvasModels(useProviders().data?.items ?? [], detail);
  const { run, running } = useCanvasRunner(detail, state, onChange);

  useEffect(() => {
    if (!activeVersion.shots.some((s) => s.id === selectedShotId)) {
      setSelectedShotId(activeVersion.shots[0]?.id);
    }
  }, [activeVersion.id, activeVersion.shots, selectedShotId]);

  const patchVersion = (versionId: string, updater: (v: TvcVersion) => TvcVersion) => {
    const latest = stateRef.current;
    const nextState: ProjectTvcState = syncMasterBodyToLockedVariants({
      ...latest,
      versions: latest.versions.map((v) =>
        v.id === versionId ? { ...updater(v), updatedAt: new Date().toISOString() } : v,
      ),
    });
    stateRef.current = nextState;
    onChange(nextState);
  };

  // 多版本 A/B 投放打包评估与默认去重勾选
  const packVersions = useMemo(
    () =>
      state.versions.map((version) => {
        const clips = version.shots.map((shot, idx) =>
          assessClipForDelivery(version, shot, idx, allRuns, state),
        );
        const readySelectable = clips.filter((c) => c.selectable);
        const blockedCount = clips.filter((c) => c.blockedReason !== null).length;
        return { version, clips, readySelectable, blockedCount };
      }),
    [state, allRuns],
  );

  const readyVersionCount = packVersions.filter((pv) =>
    pv.clips.some((c) => c.selectable && !c.isLockedReused),
  ).length;
  const [packMode, setPackMode] = useState<"hook-ab" | "custom">("hook-ab");
  const [customSelectedClips, setCustomSelectedClips] = useState<string[] | null>(null);

  const defaultPackClipIds = useMemo(() => {
    const ids: string[] = [];
    for (const pv of packVersions) {
      const uniqueSelectable = pv.clips.filter((c) => c.selectable && !c.isLockedReused);
      if (uniqueSelectable.length === 0) continue;
      if (readyVersionCount >= 2) {
        // 多版本 Hook A/B 测投：优先选择每版开场镜头 1（若镜头 1 未就绪则回退首个独立可投镜头），跳过复用中后段
        const hookShot = uniqueSelectable.find((c) => c.shotIndex === 0) ?? uniqueSelectable[0]!;
        ids.push(hookShot.clipId);
      } else {
        ids.push(...uniqueSelectable.map((c) => c.clipId));
      }
    }
    return ids;
  }, [packVersions, readyVersionCount]);

  const selectableClipSet = useMemo(() => {
    const set = new Set<string>();
    for (const pv of packVersions) {
      for (const c of pv.clips) {
        if (c.selectable) set.add(c.clipId);
      }
    }
    return set;
  }, [packVersions]);

  const selectedDeliveryClipIds = useMemo(() => {
    const raw = packMode === "custom" && customSelectedClips !== null ? customSelectedClips : defaultPackClipIds;
    return raw.filter((id) => selectableClipSet.has(id));
  }, [packMode, customSelectedClips, defaultPackClipIds, selectableClipSet]);

  const togglePackClip = (clipId: string, checked: boolean) => {
    if (!selectableClipSet.has(clipId)) return;
    setPackMode("custom");
    const base = new Set(selectedDeliveryClipIds);
    if (checked) base.add(clipId);
    else base.delete(clipId);
    setCustomSelectedClips([...base]);
  };

  const togglePackVersion = (versionId: string, checked: boolean) => {
    const pv = packVersions.find((item) => item.version.id === versionId);
    if (!pv) return;
    setPackMode("custom");
    const base = new Set(selectedDeliveryClipIds);
    const preferred = pv.clips.filter((c) => c.selectable && !c.isLockedReused);
    const targets = readyVersionCount >= 2 && preferred[0] ? [preferred[0]] : preferred;
    for (const c of pv.clips) {
      if (!checked) base.delete(c.clipId);
    }
    if (checked) {
      for (const c of targets) base.add(c.clipId);
    }
    setCustomSelectedClips([...base]);
  };

  const readyCount = activeVersion.shots.filter(
    (s) => Boolean(s.videoUrl),
  ).length;
  const totalShots = activeVersion.shots.length;
  const allReady = totalShots > 0 && readyCount === totalShots;
  const totalSec = totalTvcDuration(activeVersion.shots);

  const runPreviewSynthesis = async (shotIds: string[]) => {
    for (const shot of activeVersion.shots) {
      if (!shotIds.includes(shot.id) || shot.locked) continue;
      const node = getShotNode(state, activeVersion, shot, "img2vid");
      if (!await run("video", node, choices.videoKey(shot.videoModel), shot, videoSource(state, detail, shot))) break;
    }
  };

  const handleGenerateAll = () => {
    const pending = activeVersion.shots.filter((shot) => !shot.locked && !shot.videoUrl);
    if (pending.length === 0 || running) return;
    modal.confirm({
      title: "生成 " + pending.length + " 段视频",
      content: "将逐镜调用所选视频模型，服务商可能按次计费。已生成镜头会复用。",
      okText: "确认生成", cancelText: "取消", onOk: () => runPreviewSynthesis(pending.map((shot) => shot.id)),
    });
  };

  const deliveryItems = activeVersion.shots.map((shot, index) => {
    const runShot = latestRun?.snapshot.shots.find((s) => s.shotId === shot.id);
    const inherited = resolveInheritedReview(activeVersion, shot, allRuns, state);
    const reviewRequired = Boolean(shot.reviewRequired || runShot?.reviewRequired);
    const staleVideo = Boolean(shot.staleVideo || runShot?.staleVideo);
    const reviewVerdict = inherited.verdict;
    const needsManualApproval =
      reviewRequired ||
      staleVideo ||
      (reviewVerdict !== null && reviewVerdict !== "PASS" && !inherited.approved);
    return {
      index,
      shot,
      revision: Math.max(shot.revision ?? 1, runShot?.revision ?? 1),
      frameJobId: runShot?.frameJobId ?? null,
      videoJobId: runShot?.videoJobId ?? null,
      reviewVerdict,
      reviewConfidence: inherited.confidence,
      reviewRequired,
      staleVideo,
      needsManualApproval,
      evidenceIds: shot.evidenceIds ?? runShot?.evidenceIds ?? [],
    };
  });
  const unpassedItems = deliveryItems.filter((item) => item.needsManualApproval);

  const handleExport = async () => {
    if (unpassedItems.length > 0 && !manualApproveUnpassed) {
      notification.warning({ title: "存在未通过评审或待复核镜头，请勾选人工确认放行后再导出" });
      return;
    }

    if (latestRun && unpassedItems.length > 0 && manualApproveUnpassed) {
      await confirmRun
        .mutateAsync({
          runId: latestRun.id,
          body: {
            expectedRevision: latestRun.snapshotRevision,
            idempotencyKey: `approve-delivery-${Date.now()}`,
            action: "APPROVE_DELIVERY",
            approvedShotIds: unpassedItems.map((item) => item.shot.id),
            note: manualApproveNote.trim() || "成片导出页人工放行确认",
          },
        })
        .catch(() => undefined);
    }

    const prefix = `${detail.name}-${activeVersion.name}`.replace(/[\\/:*?"<>|\s]+/g, "_");
    if (includeSrt) {
      triggerDownload(`${prefix}.srt`, buildTvcSrt(activeVersion), "text/plain;charset=utf-8");
    }
    if (includeManifest) {
      const baseManifest = buildTvcProductionManifest(stateRef.current, activeVersion, detail);
      const manifest = {
        ...baseManifest,
        deliveryManifest: {
          runId: latestRun?.id ?? null,
          branchId: activeVersion.branchId ?? latestRun?.branchId ?? null,
          items: deliveryItems.map((item) => ({
            order: item.index + 1,
            shotId: item.shot.id,
            revision: item.revision,
            frameSourceId: item.shot.frame.sourceId ?? null,
            frameJobId: item.frameJobId,
            videoJobId: item.videoJobId,
            reviewVerdict: item.reviewVerdict ?? "UNREVIEWED",
            reviewRequired: item.reviewRequired,
            staleVideo: item.staleVideo,
            evidenceIds: item.evidenceIds,
          })),
          manualApproval:
            unpassedItems.length > 0
              ? {
                  confirmed: manualApproveUnpassed,
                  approvedShotIds: unpassedItems.map((item) => item.shot.id),
                  note: manualApproveNote.trim() || null,
                  approvedAt: new Date().toISOString(),
                }
              : null,
        },
      };
      triggerDownload(
        `${prefix}-tvc-manifest.json`,
        JSON.stringify(manifest, null, 2),
        "application/json;charset=utf-8",
      );
    }
    onChange({ ...stateRef.current, lastExportedAt: new Date().toISOString() });
    setExportOpen(false);
    notification.success({ title: "交付文件已导出" });
  };

  const handleCloneAb = () => {
    const cloned = createHookVariant({
      state,
      master: activeMaster,
      detail,
      hookStyle: "result-first",
      index: state.versions.length,
    });
    const nextState: ProjectTvcState = {
      ...state,
      canvasClearedByUser: false,
      activeVersionId: cloned.id,
      versions: [...state.versions, cloned],
    };
    onChange(
      nextState.graphNodes.length > 0
        ? syncTvcStateToCanvasGraph(nextState, detail, "append", { models })
        : nextState,
    );
    onBackToShots();
  };

  let trackCursor = 0;

  return (
    <div className={styles.wrap}>
      <div className={styles.topBar}>
        <div className={styles.versionTabs} role="tablist" aria-label="成片版本">
          {state.versions.map((version) => (
            <button
              key={version.id}
              type="button"
              role="tab"
              aria-selected={version.id === activeVersion.id}
              className={styles.versionTab}
              data-active={version.id === activeVersion.id}
              onClick={() => onChange({ ...state, activeVersionId: version.id })}
            >
              <span
                className={styles.dot}
                data-tone={
                  version.shots.every((s) => Boolean(s.videoUrl))
                    ? "success"
                    : "accent"
                }
                aria-hidden
              />
              <span>{version.name}</span>
            </button>
          ))}
          <Button size="small" icon={<ArrowLeft size={13} />} onClick={onBackToShots}>
            返回改镜头
          </Button>
        </div>

        <div className={styles.actions}>
          <span className={styles.pill} data-tone={allReady ? "success" : running ? "accent" : undefined}>
            {allReady ? <CheckCircle2 size={11} aria-hidden /> : null}
            就绪 {readyCount}/{totalShots} · {totalSec}s
          </span>
          <Button type="primary" icon={<Sparkles size={14} />} loading={Boolean(running)}
            disabled={!activeVersion.shots.some((shot) => !shot.locked && !shot.videoUrl)}
            onClick={handleGenerateAll}>
            生成未完成镜头
          </Button>
          <Button
            type={allReady ? "primary" : "default"}
            icon={<Download size={14} />}
            onClick={() => setExportOpen(true)}
          >
            导出交付包
          </Button>
        </div>
      </div>

      {activeVersion.shots.length === 0 ? (
        <section
          className={styles.panel}
          style={{ alignItems: "center", textAlign: "center", padding: "40px 24px" }}
        >
          <h2 className={styles.panelTitle}>画布暂无可合成的视频镜头</h2>
          <p className={styles.panelSub}>
            请先在「节点画布」中添加文生图 / 图生视频节点，或使用 AI 生成节点流后再回到此处预览与导出。
          </p>
          <Button type="primary" icon={<ArrowLeft size={14} />} onClick={onBackToShots}>
            去添加镜头
          </Button>
        </section>
      ) : (
        <>
          <div className={styles.synthGrid}>
        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <div>
              <h2 className={styles.panelTitle}>
                <Film size={15} aria-hidden />
                成片预览与三轨时间轴
              </h2>
              <p className={styles.panelSub}>
                点击时间轴定位镜头。已生成片段可播放，待生成镜头显示首帧。
              </p>
            </div>
            <span className={styles.pill}>
              {activeSpecs.platform} · {activeSpecs.aspectRatio}
            </span>
          </div>

          <TvcPreviewPlayer
            detail={detail}
            state={state}
            version={activeVersion}
            models={models}
            activeShotId={selectedShotId}
            onActiveShotChange={setSelectedShotId}
            onToggleSafeZone={(showSafeZone) =>
              patchVersion(activeVersion.id, (v) => ({ ...v, showSafeZone }))
            }
          />

          <div className={styles.nleTracks} aria-label="三轨视听时间轴">
            <div className={styles.nleRow}>
              <span className={styles.nleLabel}>
                <Film size={12} aria-hidden /> 画面轨
              </span>
              <div className={styles.nleLane}>
                {activeVersion.shots.map((shot, index) => {
                  const start = trackCursor;
                  const end = start + shot.durationSec;
                  trackCursor = end;
                  const status: ShotRenderStatus = shot.videoUrl ? "READY" : shot.videoStatus === "READY" ? "IDLE" : shot.videoStatus;
                  return (
                    <button
                      key={shot.id}
                      type="button"
                      className={styles.nleClip}
                      style={{ flex: `${shot.durationSec} 1 0` }}
                      data-active={selectedShotId === shot.id}
                      onClick={() => setSelectedShotId(shot.id)}
                    >
                      <div className={styles.panelHead} style={{ gap: 4 }}>
                        <strong>{shotLabel(index)}</strong>
                        <span
                          className={styles.dot}
                          data-tone={
                            status === "READY"
                              ? "success"
                              : status === "RENDERING"
                                ? "accent"
                                : undefined
                          }
                          aria-hidden
                        />
                      </div>
                      <div className={styles.muted}>
                        {shot.locked ? "复用" : choices.videoKey(shot.videoModel)?.split("::").pop() ?? "选择模型"} · {start}–{end}s
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className={styles.nleRow}>
              <span className={styles.nleLabel}>
                <Subtitles size={12} aria-hidden /> 配音字幕
              </span>
              <div className={styles.nleLane}>
                {activeVersion.shots.map((shot) => {
                  const line = (shot.dialogue || shot.subtitleOverlay).trim();
                  const label =
                    line && shot.speaker && shot.speaker !== "无"
                      ? `${shot.speaker}：${line}`
                      : line || "（无台词）";
                  return (
                    <div
                      key={shot.id}
                      className={styles.nleAudioBlock}
                      data-track="dialogue"
                      style={{ flex: `${shot.durationSec} 1 0` }}
                      title={label}
                    >
                      {label}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className={styles.nleRow}>
              <span className={styles.nleLabel}>
                <Volume2 size={12} aria-hidden /> 音效配乐
              </span>
              <div className={styles.nleLane}>
                {activeVersion.shots.map((shot) => (
                  <div
                    key={shot.id}
                    className={styles.nleAudioBlock}
                    data-track="sfx"
                    style={{ flex: `${shot.durationSec} 1 0` }}
                    title={shot.audioCue || "环境底噪"}
                  >
                    {shot.audioCue || "环境底噪"}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <div>
              <h2 className={styles.panelTitle}>镜头生成队列</h2>
              <p className={styles.panelSub}>可按镜头切换视频模型，单镜重抽不影响其他镜头。</p>
            </div>
          </div>

          <div className={styles.colStack} style={{ gap: 10 }}>
            {activeVersion.shots.map((shot, index) => {
              const frameUrl = resolveFrameUrl(shot.frame, detail, state.characters, models);
              const status: ShotRenderStatus = shot.videoUrl ? "READY" : shot.videoStatus === "READY" ? "IDLE" : shot.videoStatus;
              const badge = STATUS_BADGE[status];
              const progress = status === "READY" ? 100 : shot.videoProgress ?? 0;
              const label = shotLabel(index);

              return (
                <article
                  key={shot.id}
                  className={styles.queueCard}
                  style={{ gridTemplateColumns: "54px minmax(0, 1fr) auto" }}
                  data-active={selectedShotId === shot.id}
                  onClick={() => setSelectedShotId(shot.id)}
                >
                  <div className={styles.miniThumb} style={{ width: 54, height: 64 }}>
                    {frameUrl ? <img src={frameUrl} alt={label} /> : <Film size={14} />}
                  </div>

                  <div className={styles.colStack} style={{ gap: 5 }}>
                    <div className={styles.row}>
                      <strong style={{ fontSize: 12 }}>
                        {label} · {shot.durationSec}s
                      </strong>
                      <span className={styles.pill} data-tone={badge.tone}>
                        {shot.locked ? (
                          <>
                            <Lock size={10} aria-hidden /> 复用
                          </>
                        ) : (
                          badge.label
                        )}
                      </span>
                    </div>

                    {shot.videoUrl && <a download={label + ".mp4"} href={shot.videoUrl}>下载镜头 MP4</a>}
                    {!shot.locked ? (
                      <Select<string>
                        size="small"
                        aria-label={`${label} 模型`}
                        value={choices.videoKey(shot.videoModel)}
                        options={choices.video} placeholder="设置中添加方舟模型"
                        onClick={(event) => event.stopPropagation()}
                        onChange={(videoModel) =>
                          patchVersion(activeVersion.id, (v) => ({
                            ...v,
                            shots: v.shots.map((item) =>
                              item.id === shot.id
                                ? { ...item, videoModel, videoUrl: undefined, videoStatus: "IDLE", videoProgress: 0, staleVideo: false }
                                : item,
                            ),
                          }))
                        }
                      />
                    ) : shot.videoUrl ? (
                      <span className={styles.muted} style={{ color: "var(--success)" }}>
                        已复用主版视频 · 零重复计费
                      </span>
                    ) : (
                      <span className={styles.muted}>等待主版镜头生成视频（零重复计费）</span>
                    )}

                    <div className={styles.progressTrack} aria-hidden>
                      <div
                        className={styles.progressFill}
                        data-status={status}
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                  </div>

                  <div>
                    {shot.locked ? (
                      shot.videoUrl ? (
                        <Tooltip title="已同步复用主版本视频，无需重跑">
                          <Button size="small" disabled>
                            已复用
                          </Button>
                        </Tooltip>
                      ) : activeMaster.id !== activeVersion.id ? (
                        <Button
                          size="small"
                          onClick={(event) => {
                            event.stopPropagation();
                            onChange({ ...state, activeVersionId: activeMaster.id });
                          }}
                        >
                          切到主版生成
                        </Button>
                      ) : (
                        <Tooltip title="镜头已锁定">
                          <Button size="small" disabled>
                            已锁定
                          </Button>
                        </Tooltip>
                      )
                    ) : (
                      <Button
                        size="small"
                        disabled={Boolean(running)}
                        icon={status === "READY" ? <RefreshCw size={12} /> : <Play size={12} />}
                        onClick={(event) => {
                          event.stopPropagation();
                          runPreviewSynthesis([shot.id]);
                        }}
                      >
                        {status === "READY" ? "重抽" : "生成"}
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      </div>

      <section className={styles.panel} aria-label="交付清单">
        <div className={styles.panelHead}>
          <div>
            <h2 className={styles.panelTitle}>交付清单与评审状态</h2>
            <p className={styles.panelSub}>
              列明镜头顺序、素材版本与视觉评审状态；未通过或已过期镜头须经人工确认方可交付。
            </p>
          </div>
          <span className={styles.pill} data-tone={unpassedItems.length > 0 ? "warning" : "success"}>
            {unpassedItems.length > 0 ? `${unpassedItems.length} 镜待人工放行` : "全部镜头可交付"}
          </span>
        </div>

        <div className={styles.colStack} style={{ gap: 8 }}>
          {deliveryItems.map((item) => (
            <div
              key={item.shot.id}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
                padding: "8px 10px",
                borderRadius: 8,
                border: "1px solid var(--border-subtle, #e2e8f0)",
                fontSize: 12,
              }}
            >
              <div className={styles.row} style={{ flexWrap: "wrap", gap: 6 }}>
                <strong>
                  #{item.index + 1} {shotLabel(item.index)}
                </strong>
                <Tag style={{ margin: 0 }}>v{item.revision}</Tag>
                <span className={styles.muted}>{item.shot.durationSec}s</span>
                {item.reviewVerdict === "PASS" ? (
                  <Tag color="green" style={{ margin: 0 }}>评审通过</Tag>
                ) : item.reviewVerdict === "NEEDS_REPAIR" ? (
                  <Tag color="orange" style={{ margin: 0 }}>需修复（未通过）</Tag>
                ) : item.reviewVerdict === "NEEDS_MANUAL_REVIEW" ? (
                  <Tag color="red" style={{ margin: 0 }}>需人工确认</Tag>
                ) : (
                  <Tag style={{ margin: 0 }}>未评审</Tag>
                )}
                {item.reviewRequired ? <Tag color="red" style={{ margin: 0 }}>资料已撤回·待复核</Tag> : null}
                {item.staleVideo ? <Tag color="orange" style={{ margin: 0 }}>视频待重做</Tag> : null}
              </div>

              <div className={styles.row} style={{ gap: 6 }}>
                {item.evidenceIds.map((chunkId) => (
                  <Button
                    key={chunkId}
                    size="small"
                    type="link"
                    style={{ padding: 0, height: "auto", fontSize: 12 }}
                    onClick={() => onInspectEvidence?.(chunkId)}
                  >
                    引用 [{chunkId.slice(0, 10)}]
                  </Button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className={styles.panel} aria-label="多版本投放打包">
        <div className={styles.panelHead}>
          <div>
            <h2 className={styles.panelTitle}>
              <ArrowUpRight size={15} aria-hidden />
              多版本投放打包（一键建 A/B 测投计划）
            </h2>
            <p className={styles.panelSub}>
              多 Hook 测投默认每版仅勾选开场镜头 1（自动跳过复用中后段，避免建成重复计划）；未通过评审或过期镜头禁止勾选。
            </p>
          </div>
          <div className={styles.actions}>
            <Segmented<"hook-ab" | "custom">
              size="small"
              aria-label="投放打包模式"
              value={packMode}
              options={[
                { value: "hook-ab", label: "Hook A/B 去重（推荐）" },
                { value: "custom", label: "自定义单镜" },
              ]}
              onChange={(val) => {
                setPackMode(val);
                if (val === "hook-ab") setCustomSelectedClips(null);
              }}
            />
          </div>
        </div>

        <div className={styles.deliveryPackGrid}>
          {packVersions.map(({ version, clips, readySelectable, blockedCount }) => {
            const vSpecs = versionSpecs(state, version);
            const checkedInVersion = clips.filter((c) => selectedDeliveryClipIds.includes(c.clipId));
            const allNonReusedSelectable = clips.filter((c) => c.selectable && !c.isLockedReused);
            return (
              <div key={version.id} className={styles.deliveryPackCard}>
                <div className={styles.panelHead} style={{ gap: 6 }}>
                  <Checkbox
                    checked={checkedInVersion.length > 0}
                    disabled={allNonReusedSelectable.length === 0}
                    onChange={(e) => togglePackVersion(version.id, e.target.checked)}
                  >
                    <strong style={{ fontSize: 12 }}>{version.name}</strong>
                  </Checkbox>
                  <div className={styles.row} style={{ gap: 4 }}>
                    <span className={styles.pill}>{vSpecs.aspectRatio}</span>
                    <span className={styles.pill} data-tone={readySelectable.length > 0 ? "success" : undefined}>
                      可投 {readySelectable.length}/{clips.length}
                    </span>
                  </div>
                </div>

                {blockedCount > 0 ? (
                  <div className={styles.row} style={{ gap: 6, fontSize: 11, color: "var(--danger)" }}>
                    <ShieldAlert size={12} aria-hidden />
                    <span>{blockedCount} 镜未通过评审/已过期，已禁用勾选</span>
                    {onOpenRunPanel ? (
                      <Button size="small" type="link" style={{ padding: 0, height: "auto", fontSize: 11 }} onClick={onOpenRunPanel}>
                        去修复
                      </Button>
                    ) : null}
                  </div>
                ) : null}

                <div className={styles.colStack} style={{ gap: 5 }}>
                  {clips.map((clip) => {
                    const checked = selectedDeliveryClipIds.includes(clip.clipId);
                    return (
                      <div key={clip.clipId} className={styles.deliveryClipRow}>
                        <Checkbox
                          checked={checked}
                          disabled={!clip.selectable}
                          aria-label={`勾选投放素材 ${version.name} ${shotLabel(clip.shotIndex)}`}
                          onChange={(e) => togglePackClip(clip.clipId, e.target.checked)}
                        >
                          <span>
                            {shotLabel(clip.shotIndex)}（{clip.shot.durationSec}s）
                          </span>
                        </Checkbox>
                        <div className={styles.row} style={{ gap: 4 }}>
                          {clip.isLockedReused ? (
                            <Tag style={{ margin: 0, fontSize: 10 }}>复用主版</Tag>
                          ) : null}
                          {clip.blockedReason ? (
                            <Tag color="red" style={{ margin: 0, fontSize: 10 }}>{clip.blockedReason}</Tag>
                          ) : !clip.hasVideo ? (
                            <Tag style={{ margin: 0, fontSize: 10 }}>未出视频</Tag>
                          ) : (
                            <Tag color="green" style={{ margin: 0, fontSize: 10 }}>可投放</Tag>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className={styles.panelHead} style={{ paddingTop: 4 }}>
          <div className={styles.actions}>
            <Button icon={<Copy size={14} />} onClick={handleCloneAb}>
              派生新 Hook 对照版
            </Button>
          </div>
          <div className={styles.actions}>
            {selectedDeliveryClipIds.length > 0 ? (
              <Link
                to={
                  "?" +
                  new URLSearchParams([
                    ["mode", "tvc"],
                    ["view", "synthesis"],
                    ["delivery", "1"],
                    ...selectedDeliveryClipIds.map((id) => ["media", id]),
                  ])
                }
              >
                <Button type="primary" icon={<ArrowUpRight size={14} />}>
                  带已选 {selectedDeliveryClipIds.length} 个素材新建 A/B 投放计划
                </Button>
              </Link>
            ) : (
              <Button type="primary" disabled icon={<ArrowUpRight size={14} />}>
                请先生成至少 1 个可投放视频镜头
              </Button>
            )}
            <Link to={"?" + new URLSearchParams([["mode", "tvc"], ["view", "synthesis"], ["delivery", "1"]])}>
              <Button icon={<ArrowUpRight size={14} />}>广告投放</Button>
            </Link>
          </div>
        </div>
      </section>
        </>
      )}

      <Modal
        title="导出视频交付包"
        open={exportOpen}
        okText="立即导出"
        cancelText="取消"
        onCancel={() => setExportOpen(false)}
        onOk={() => void handleExport()}
        okButtonProps={{
          disabled: (!includeSrt && !includeManifest) || (unpassedItems.length > 0 && !manualApproveUnpassed),
        }}
        destroyOnHidden
      >
        <div className={styles.colStack}>
          <p className={styles.panelSub}>
            {activeVersion.name} · {activeSpecs.aspectRatio} · {totalSec}s · {totalShots} 镜头
          </p>
          {unpassedItems.length > 0 ? (
            <Alert
              type="warning"
              showIcon
              title={`有 ${unpassedItems.length} 个镜头未通过视觉评审或处于待复核/视频过期状态`}
              description="导出交付包前须经人工确认放行，本次人工处理将写入交付清单审计记录。"
            />
          ) : null}
          <Checkbox checked={includeSrt} onChange={(event) => setIncludeSrt(event.target.checked)}>
            导出 SRT 字幕文件（.srt）
          </Checkbox>
          <Checkbox
            checked={includeManifest}
            onChange={(event) => setIncludeManifest(event.target.checked)}
          >
            导出视频制作与交付清单 JSON（含素材版本、镜头顺序、评审状态与人工放行记录）
          </Checkbox>
          {unpassedItems.length > 0 ? (
            <>
              <Checkbox
                checked={manualApproveUnpassed}
                onChange={(event) => setManualApproveUnpassed(event.target.checked)}
              >
                人工确认放行未通过/待复核镜头并记录审计说明
              </Checkbox>
              <Input
                size="small"
                aria-label="人工放行说明"
                placeholder="可选：填写人工放行原因"
                value={manualApproveNote}
                onChange={(event) => setManualApproveNote(event.target.value)}
              />
            </>
          ) : null}
          <p className={styles.muted}>可在镜头生成队列中逐段下载 MP4，字幕与交付清单单独导出。</p>
        </div>
      </Modal>
    </div>
  );
}
