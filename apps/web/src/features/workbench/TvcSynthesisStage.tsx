import { App, Button, Checkbox, Modal, Select, Tooltip } from "antd";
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
  Sparkles,
  Subtitles,
  Volume2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";

import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { canvasModels, videoSource, getShotNode, useCanvasRunner } from "./canvasRunner";
import { useProviders } from "../../api/hooks/useProviders";
import { useModels } from "../../api/hooks/useModels";
import {
  buildTvcProductionManifest,
  buildTvcSrt,
  cloneTvcAbCut,
  resolveFrameUrl,
  shotLabel,
  totalTvcDuration,
  type ProjectTvcState,
  type ShotRenderStatus,
  type TvcVersion,
} from "./tvcStore";
import { TvcPreviewPlayer } from "./TvcPreviewPlayer";
import styles from "./tvcWorkbench.module.css";

interface TvcSynthesisStageProps {
  detail: ProjectDetail;
  state: ProjectTvcState;
  onChange: (next: ProjectTvcState) => void;
  onBackToShots: () => void;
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
}: TvcSynthesisStageProps) {
  const { notification, modal } = App.useApp();
  const modelsQuery = useModels();
  const models = modelsQuery.data?.items ?? [];

  const activeVersion =
    state.versions.find((v) => v.id === state.activeVersionId) ?? state.versions[0]!;
  const [selectedShotId, setSelectedShotId] = useState<string | undefined>(
    activeVersion.shots[0]?.id,
  );
  const [exportOpen, setExportOpen] = useState(false);
  const [includeSrt, setIncludeSrt] = useState(true);
  const [includeManifest, setIncludeManifest] = useState(true);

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
    const nextState: ProjectTvcState = {
      ...latest,
      versions: latest.versions.map((v) =>
        v.id === versionId ? { ...updater(v), updatedAt: new Date().toISOString() } : v,
      ),
    };
    stateRef.current = nextState;
    onChange(nextState);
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

  const handleExport = () => {
    const prefix = `${detail.name}-${activeVersion.name}`.replace(/[\\/:*?"<>|\s]+/g, "_");
    if (includeSrt) {
      triggerDownload(`${prefix}.srt`, buildTvcSrt(activeVersion), "text/plain;charset=utf-8");
    }
    if (includeManifest) {
      const manifest = buildTvcProductionManifest(stateRef.current, activeVersion, detail);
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
    const cloned = cloneTvcAbCut(activeVersion, state.versions.length);
    onChange({
      ...state,
      activeVersionId: cloned.id,
      versions: [...state.versions, cloned],
    });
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
              {state.brief.platform} · {state.brief.aspectRatio}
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
                              item.id === shot.id ? { ...item, videoModel, videoUrl: undefined, videoStatus: "IDLE", videoProgress: 0 } : item,
                            ),
                          }))
                        }
                      />
                    ) : (
                      <span className={styles.muted}>复用主版本成片 · 零重复计费</span>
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
                      <Tooltip title="复用主版本，无需重跑">
                        <Button size="small" disabled>
                          已复用
                        </Button>
                      </Tooltip>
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

      <div className={styles.banner}>
        <div className={styles.colStack} style={{ gap: 2 }}>
          <strong style={{ color: "var(--text-1)", fontSize: 13 }}>后续迭代与复盘</strong>
          <span>可派生仅改镜头 1 的对照版做 A/B 测试，或前往投放推荐页复盘。</span>
        </div>
        <div className={styles.actions}>
          <Button icon={<Copy size={14} />} onClick={handleCloneAb}>
            派生对照版
          </Button>
          <Link to={`/ads/recommendation?project=${encodeURIComponent(detail.id)}`}>
            <Button icon={<ArrowUpRight size={14} />}>投放推荐与复盘</Button>
          </Link>
        </div>
      </div>
        </>
      )}

      <Modal
        title="导出视频交付包"
        open={exportOpen}
        okText="立即导出"
        cancelText="取消"
        onCancel={() => setExportOpen(false)}
        onOk={handleExport}
        okButtonProps={{ disabled: !includeSrt && !includeManifest }}
        destroyOnHidden
      >
        <div className={styles.colStack}>
          <p className={styles.panelSub}>
            {activeVersion.name} · {state.brief.aspectRatio} · {totalSec}s · {totalShots} 镜头
          </p>
          <Checkbox checked={includeSrt} onChange={(event) => setIncludeSrt(event.target.checked)}>
            导出 SRT 字幕文件（.srt）
          </Checkbox>
          <Checkbox
            checked={includeManifest}
            onChange={(event) => setIncludeManifest(event.target.checked)}
          >
            导出视频制作与素材清单 JSON（含模特绑定与各镜头参数）
          </Checkbox>
          <p className={styles.muted}>可在镜头生成队列中逐段下载 MP4，字幕与分镜清单单独导出。</p>
        </div>
      </Modal>
    </div>
  );
}
