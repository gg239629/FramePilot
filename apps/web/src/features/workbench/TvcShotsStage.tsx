import { App, Button, Dropdown, Input, Modal, Segmented, Select, Switch, Tag } from "antd";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Copy,
  Image as ImageIcon,
  ImagePlus,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  WandSparkles,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";

import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { useModels } from "../../api/hooks/useModels";
import { useProviders } from "../../api/hooks/useProviders";
import { suggestion, type Plan } from "../ads/delivery";
import {
  HOOK_STYLE_PRESETS,
  createHookVariant,
  getHookStyleSpec,
  resolveMasterVersion,
  syncMasterBodyToLockedVariants,
  syncTvcStateToCanvasGraph,
} from "./adFlowEngine";
import { canvasModels, getShotNode, useCanvasRunner } from "./canvasRunner";
import { useUploadAsset } from "../../api/hooks/useAssets";
import {
  CAMERA_STYLES,
  addNodeToTapNowCanvas,
  aiFixComplianceIssues,
  aiPlanFullTvc,
  aiRewriteShotsByInstruction,
  checkTvcCompliance,
  listFrameMediaCandidates,
  resolveFrameUrl,
  shotLabel,
  totalTvcDuration,
  versionSpecs,
  type CameraStyle,
  type DraftSource,
  type FrameMediaCandidate,
  type HookStyleId,
  type ProjectTvcState,
  type TvcShot,
  type TvcVersion,
} from "./tvcStore";
import styles from "./tvcWorkbench.module.css";

interface TvcShotsStageProps {
  detail: ProjectDetail;
  state: ProjectTvcState;
  reviewPlan?: Plan;
  onChange: (next: ProjectTvcState) => void;
  onProceedToSynthesis: () => void;
  onBackToBrief?: () => void;
  onOpenRunPanel?: () => void;
  onInspectEvidence?: (chunkId: string) => void;
}

const DRAFT_SOURCE_BADGE: Record<DraftSource, { label: string; color: string }> = {
  AI_RUN: { label: "AI 编排", color: "blue" },
  AI_SCRIPT: { label: "AI 脚本", color: "geekblue" },
  TEMPLATE: { label: "模板草稿", color: "default" },
  HOOK_TEMPLATE: { label: "Hook 模板草稿", color: "purple" },
  REVIEW_TEMPLATE: { label: "复盘草稿", color: "orange" },
};

export function TvcShotsStage({
  detail,
  state,
  reviewPlan,
  onChange,
  onProceedToSynthesis,
  onBackToBrief,
  onOpenRunPanel,
  onInspectEvidence,
}: TvcShotsStageProps) {
  const { notification, modal } = App.useApp();
  const modelsQuery = useModels();
  const providersQuery = useProviders();
  const models = modelsQuery.data?.items ?? [];
  const providers = providersQuery.data?.items ?? [];

  const activeVersion =
    state.versions.find((v) => v.id === state.activeVersionId) ?? state.versions[0]!;

  const choices = canvasModels(providers, detail);
  const { run, running } = useCanvasRunner(detail, state, onChange, choices.video);
  const upload = useUploadAsset();
  const [aiNote, setAiNote] = useState("");
  const [pickerShotId, setPickerShotId] = useState<string | null>(null);
  const [pickerGroup, setPickerGroup] = useState<"全部" | FrameMediaCandidate["group"]>("全部");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const candidates = useMemo(
    () => listFrameMediaCandidates(detail, state.characters, models),
    [detail, state.characters, models],
  );
  const filteredCandidates = useMemo(
    () =>
      pickerGroup === "全部"
        ? candidates
        : candidates.filter((item) => item.group === pickerGroup),
    [candidates, pickerGroup],
  );
  const issues = useMemo(
    () => checkTvcCompliance(activeVersion, detail),
    [activeVersion, detail],
  );
  const blockingErrors = issues.filter((item) => item.severity === "error");
  const totalSec = totalTvcDuration(activeVersion.shots);

  const updateActiveVersion = (updater: (v: TvcVersion) => TvcVersion) => {
    const nextState: ProjectTvcState = {
      ...state,
      versions: state.versions.map((v) =>
        v.id === activeVersion.id ? { ...updater(v), updatedAt: new Date().toISOString() } : v,
      ),
    };
    onChange(syncMasterBodyToLockedVariants(nextState));
  };

  const updateShot = (shotId: string, patch: Partial<TvcShot>) => {
    const impactsVideo = Boolean(
      patch.frame || patch.durationSec || patch.videoModel || patch.motionPrompt !== undefined || patch.visualDesc !== undefined,
    );
    const contentEdited = Boolean(
      impactsVideo || patch.dialogue !== undefined || patch.subtitleOverlay !== undefined || patch.cameraStyle !== undefined,
    );
    updateActiveVersion((v) => ({
      ...v,
      shots: v.shots.map((shot) => {
        if (shot.id !== shotId) return shot;
        const resetVideo = patch.frame || patch.durationSec || patch.videoModel
          ? { videoStatus: "IDLE" as const, videoUrl: undefined, videoProgress: 0, staleVideo: Boolean(shot.videoUrl) }
          : impactsVideo && shot.videoUrl
            ? { staleVideo: true }
            : {};
        const detachLink = patch.locked === false ? { reusedFromShotId: undefined } : {};
        return {
          ...shot,
          ...resetVideo,
          ...patch,
          ...detachLink,
          revision: contentEdited ? (shot.revision ?? 1) + 1 : shot.revision ?? 1,
        };
      }),
    }));
  };

  const moveShot = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= activeVersion.shots.length) return;
    updateActiveVersion((v) => {
      const next = v.shots.slice();
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved!);
      return { ...v, shots: next };
    });
  };

  const addShot = () => {
    const { nextState } = addNodeToTapNowCanvas(state, detail, "text2img", {
      x: 160 + (state.graphNodes.length % 3) * 48,
      y: 96 + activeVersion.shots.length * 204,
    });
    onChange(nextState);
  };

  const handleAiGenerateStarter = () => {
    onChange(aiPlanFullTvc(detail, state, state.brief.directorPrompt, models));
    notification.success({ title: "已套用四镜头模板" });
  };

  const removeShot = (shotId: string) => {
    const removedNodeIds = new Set(
      state.graphNodes.filter((n) => n.shotId === shotId).map((n) => n.id),
    );
    onChange(
      syncMasterBodyToLockedVariants({
        ...state,
        graphNodes: state.graphNodes.filter((n) => n.shotId !== shotId),
        graphEdges: state.graphEdges.filter(
          (e) => !removedNodeIds.has(e.fromNodeId) && !removedNodeIds.has(e.toNodeId),
        ),
        versions: state.versions.map((v) =>
          v.id === activeVersion.id
            ? { ...v, shots: v.shots.filter((s) => s.id !== shotId), updatedAt: new Date().toISOString() }
            : v,
        ),
      }),
    );
  };

  const handleAiRewrite = (instruction: string) => {
    const note = instruction.trim();
    if (!note) return;
    updateActiveVersion((v) => aiRewriteShotsByInstruction(state, v, note, detail));
    setAiNote("");
    notification.success({ title: `AI 已按「${note}」更新全部镜头` });
  };

  const handleAiFixCompliance = () => {
    const { version, fixedCount } = aiFixComplianceIssues(activeVersion, detail);
    updateActiveVersion(() => version);
    notification.success({
      title: fixedCount > 0 ? `AI 已自动合规改写 ${fixedCount} 处表述` : "当前无违规表述",
    });
  };

  const regenerateSingleFrame = (shot: TvcShot) =>
    run("image", getShotNode(state, activeVersion, shot, "text2img"),
      choices.imageKey(shot.frame.imageModel ?? ""), shot);

  const batchGenerateFrames = () => {
    const pending = activeVersion.shots.filter((shot) => !shot.locked);
    const skippedCount = activeVersion.shots.length - pending.length;
    if (!pending.length) {
      notification.info({ title: "当前版本的镜头均为锁定复用状态，无需重复生图" });
      return;
    }
    modal.confirm({
      title: `生成 ${pending.length} 张未锁定画面`,
      content:
        skippedCount > 0
          ? `本次将调用生图模型 ${pending.length} 次，自动跳过 ${skippedCount} 个复用/锁定镜头（零重复计费）。`
          : `本次将逐镜调用所选生图模型 ${pending.length} 次，服务商可能按次计费。已有画面会重新生成。`,
      okText: "确认生成", cancelText: "取消",
      onOk: async () => {
        for (const shot of pending) {
          if (!await regenerateSingleFrame(shot)) break;
        }
      },
    });
  };

  const activeMaster = resolveMasterVersion(state, activeVersion.id);

  const handleCreateHookVariant = (hookStyle?: HookStyleId, reviewNote?: string) => {
    if (activeMaster.shots.length === 0) {
      notification.warning({ title: "请先为主版生成分镜后再裂变 Hook 变体" });
      return;
    }
    const usedStyles = new Set(
      state.versions.filter((v) => v.parentVersionId === activeMaster.id).map((v) => v.hookStyle),
    );
    const pickedStyle =
      hookStyle ??
      HOOK_STYLE_PRESETS.find((item) => !usedStyles.has(item.id))?.id ??
      HOOK_STYLE_PRESETS[state.versions.length % HOOK_STYLE_PRESETS.length]!.id;

    const cloned = createHookVariant({
      state,
      master: activeMaster,
      detail,
      hookStyle: pickedStyle,
      reviewNote,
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
    notification.success({
      title: `已创建「${cloned.name}」，镜头 2 及以后锁定复用主版（零重复计费）`,
    });
  };

  const handleUploadLocal = async (file: File) => {
    if (!pickerShotId || !file.type.startsWith("image/")) {
      notification.warning({ title: "请选择图片文件" });
      return;
    }
    const asset = await upload.mutateAsync({ projectId: detail.id, file, kind: "REFERENCE" }).catch(() => {
      notification.error({ title: "上传图片失败" });
      return undefined;
    });
    if (!asset) return;
    const current = activeVersion.shots.find((s) => s.id === pickerShotId);
    if (!current) return;
    updateShot(pickerShotId, {
      frame: {
        ...current.frame,
        sourceKind: "ASSET",
        sourceId: asset.id,
        label: file.name,
        localUrl: undefined,
        status: "READY",
      },
    });
    setPickerShotId(null);
  };

  const speakerOptions = [
    ...state.characters.map((c) => ({ value: c.name, label: c.name })),
    { value: "旁白", label: "旁白" },
    { value: "无", label: "无台词" },
  ];

  let cursor = 0;

  return (
    <div className={styles.wrap}>
      <div className={styles.topBar}>
        <div className={styles.row} style={{ gap: 8 }}>
          {onBackToBrief ? (
            <Button size="small" icon={<ArrowLeft size={13} />} onClick={onBackToBrief}>
              返回策划
            </Button>
          ) : null}
          <Dropdown
            menu={{
              items: HOOK_STYLE_PRESETS.map((preset) => ({
                key: preset.id,
                label: `${preset.name}（${preset.tagline}）`,
                onClick: () => handleCreateHookVariant(preset.id),
              })),
            }}
          >
            <Button size="small" icon={<Copy size={13} />} onClick={() => handleCreateHookVariant()}>
              + 裂变新 Hook
            </Button>
          </Dropdown>
          {reviewPlan ? (
            <Button
              size="small"
              type="primary"
              ghost
              icon={<WandSparkles size={12} />}
              onClick={() =>
                handleCreateHookVariant(
                  "result-first",
                  reviewPlan.note?.trim() || (reviewPlan.report ? suggestion(reviewPlan.report) : "优化开场画面提升点击率"),
                )
              }
            >
              按复盘建议裂变新 Hook 镜头 1
            </Button>
          ) : null}
          {onOpenRunPanel ? (
            <Button size="small" icon={<Sparkles size={12} />} onClick={onOpenRunPanel}>
              自动编排 / 视觉复检
            </Button>
          ) : null}
        </div>

        <div className={styles.actions}>
          <span className={styles.pill}>
            {activeVersion.shots.length} 镜头 · 共 {totalSec}s
          </span>
          <Button size="small" icon={<Sparkles size={13} />} disabled={Boolean(running) || !activeVersion.shots.length} onClick={batchGenerateFrames}>
            生成全部画面
          </Button>
          <Button
            type="primary"
            icon={<ArrowRight size={14} />}
            onClick={() => {
              if (blockingErrors.length > 0) {
                notification.error({
                  title: "存在禁用声明，请先点击 AI 合规修复或修改台词",
                  description: blockingErrors[0]?.message,
                });
                return;
              }
              onProceedToSynthesis();
            }}
          >
            下一步：成片与导出
          </Button>
        </div>
      </div>

      {/* Hook 变体对比条 */}
      <section className={styles.panel} style={{ gap: 10 }} aria-label="Hook 变体对比">
        <div className={styles.panelHead}>
          <div>
            <h2 className={styles.panelTitle}>Hook 版本矩阵（共 {state.versions.length} 版）</h2>
            <p className={styles.panelSub}>
              点击卡片切换版本；Hook 子变体默认仅改镜头 1，中后段与主版实时同步、不重复计费。
            </p>
          </div>
          <span className={styles.pill}>
            {versionSpecs(state, activeVersion).platform} · {versionSpecs(state, activeVersion).aspectRatio}
          </span>
        </div>

        <div className={styles.hookStrip} role="tablist" aria-label="视频版本">
          {state.versions.map((version) => {
            const firstShot = version.shots[0];
            const firstThumb = firstShot
              ? resolveFrameUrl(firstShot.frame, detail, state.characters, models)
              : undefined;
            const readyFrames = version.shots.filter((s) => s.frame.status === "READY").length;
            const reusedCount = version.shots.filter((s) => s.locked && s.reusedFromShotId).length;
            const sourceMeta = version.draftSource ? DRAFT_SOURCE_BADGE[version.draftSource] : null;
            const vSpecs = versionSpecs(state, version);
            const hookMeta = version.hookStyle ? getHookStyleSpec(version.hookStyle) : null;
            const isActive = version.id === activeVersion.id;
            return (
              <button
                key={version.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={styles.hookCard}
                data-active={isActive}
                onClick={() => onChange({ ...state, activeVersionId: version.id })}
              >
                <div className={styles.hookThumb}>
                  {firstThumb ? <img src={firstThumb} alt={version.name} /> : <ImageIcon size={16} aria-hidden />}
                </div>
                <div className={styles.colStack} style={{ gap: 4 }}>
                  <div className={styles.row} style={{ gap: 5 }}>
                    <strong style={{ fontSize: 12 }}>{version.name}</strong>
                    {version.isMaster ? (
                      <Tag color="cyan" style={{ margin: 0, fontSize: 10, lineHeight: "16px" }}>主版</Tag>
                    ) : hookMeta ? (
                      <Tag color="purple" style={{ margin: 0, fontSize: 10, lineHeight: "16px" }}>{hookMeta.badge}</Tag>
                    ) : null}
                    {sourceMeta ? (
                      <Tag color={sourceMeta.color} style={{ margin: 0, fontSize: 10, lineHeight: "16px" }}>
                        {sourceMeta.label}
                      </Tag>
                    ) : null}
                  </div>
                  <div className={styles.hookLine}>
                    {firstShot ? (firstShot.dialogue || firstShot.subtitleOverlay || firstShot.visualDesc) : "暂无分镜"}
                  </div>
                  <div className={styles.row} style={{ gap: 6, fontSize: 11, color: "var(--text-3)" }}>
                    <span>{vSpecs.aspectRatio} · {totalTvcDuration(version.shots)}s</span>
                    <span>画面 {readyFrames}/{version.shots.length}</span>
                    {reusedCount > 0 ? <span style={{ color: "var(--success)" }}>复用 {reusedCount} 镜</span> : null}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* AI 一句话改写与合规修复条 */}
      <div className={styles.banner} data-tone="accent">
        <div className={styles.row} style={{ flex: 1, minWidth: 260 }}>
          <Sparkles size={15} color="var(--accent)" aria-hidden />
          <Input
            size="small"
            aria-label="AI 改写全部镜头"
            placeholder="一句话让 AI 调整全部镜头（如：改成轻喜剧反转 / 压紧台词节奏）"
            style={{ flex: 1, minWidth: 220 }}
            value={aiNote}
            onChange={(event) => setAiNote(event.target.value)}
            onPressEnter={() => handleAiRewrite(aiNote)}
          />
          <Button size="small" type="primary" onClick={() => handleAiRewrite(aiNote || "轻喜剧反转")}>
            AI 改写
          </Button>
        </div>
        <div className={styles.chipGroup}>
          {["轻喜剧反转", "压紧节奏", "强化商品亮点"].map((cmd) => (
            <button
              key={cmd}
              type="button"
              className={styles.factBtn}
              onClick={() => handleAiRewrite(cmd)}
            >
              {cmd}
            </button>
          ))}
        </div>
      </div>

      {issues.length > 0 ? (
        <div className={styles.banner} data-tone="warning">
          <div className={styles.row}>
            <ShieldAlert size={15} color={blockingErrors.length > 0 ? "var(--danger)" : "var(--warning)"} aria-hidden />
            <span>
              {blockingErrors.length > 0
                ? `${blockingErrors.length} 项违规拦截：${blockingErrors[0]?.message}`
                : `${issues.length} 项提醒：${issues[0]?.message}`}
            </span>
          </div>
          <Button
            size="small"
            type="primary"
            danger={blockingErrors.length > 0}
            icon={<Sparkles size={12} />}
            onClick={handleAiFixCompliance}
          >
            AI 一键合规改写
          </Button>
        </div>
      ) : (
        <div className={styles.banner}>
          <div className={styles.row}>
            <CheckCircle2 size={14} color="var(--success)" aria-hidden />
            <span>全部镜头台词合规，商品卖点与禁用红线核验通过。</span>
          </div>
          <Button size="small" icon={<Plus size={13} />} onClick={addShot}>
            添加镜头
          </Button>
        </div>
      )}

      {/* 通用镜头列表：空白时给出清晰入口，有镜头时逐镜编辑 */}
      {activeVersion.shots.length === 0 ? (
        <section className={styles.panel} style={{ alignItems: "center", textAlign: "center", padding: "36px 24px" }}>
          <h3 className={styles.panelTitle}>当前画布还没有镜头</h3>
          <p className={styles.panelSub}>
            推荐回到「广告策划」选品与广告片型一键生成分镜与 Hook 矩阵，也可直接在这里套用四镜头模板或手动添加。
          </p>
          <div className={styles.actions} style={{ marginTop: 8 }}>
            {onBackToBrief ? (
              <Button type="primary" icon={<WandSparkles size={14} />} onClick={onBackToBrief}>
                去广告策划选片型（推荐）
              </Button>
            ) : null}
            <Button type={onBackToBrief ? "default" : "primary"} icon={<Sparkles size={14} />} onClick={handleAiGenerateStarter}>
              套用四镜头模板
            </Button>
            <Button icon={<Plus size={14} />} onClick={addShot}>
              添加镜头 1
            </Button>
          </div>
        </section>
      ) : (
        <div className={styles.colStack}>
        {activeVersion.shots.map((shot, index) => {
          const start = cursor;
          const end = start + shot.durationSec;
          cursor = end;
          const label = shotLabel(index);
          const frameUrl = resolveFrameUrl(shot.frame, detail, state.characters, models);

          return (
            <article
              key={shot.id}
              className={styles.shotCard}
              data-locked={Boolean(shot.locked)}
            >
              <div className={styles.panelHead}>
                <div className={styles.row}>
                  <span className={styles.sceneCode}>{label}</span>
                  <span className={styles.pill}>v{shot.revision ?? 1}</span>
                  <span className={styles.pill}>
                    {start}–{end}s
                  </span>
                  <span className={styles.pill}>{shot.cameraStyle}</span>
                  {shot.locked ? (
                    <span className={styles.pill} data-tone="accent">
                      <Lock size={10} aria-hidden />{" "}
                      {shot.reusedFromShotId
                        ? (() => {
                            const masterIdx = activeMaster.shots.findIndex((s) => s.id === shot.reusedFromShotId);
                            return masterIdx >= 0
                              ? `同步复用主版镜头 #${masterIdx + 1} · 零重复计费`
                              : "复用主版本 · 零重复计费";
                          })()
                        : "已锁定"}
                    </span>
                  ) : null}
                  {shot.reviewRequired ? (
                    <span className={styles.pill} data-tone="danger">
                      <ShieldAlert size={10} aria-hidden /> 资料已撤回·待复核
                    </span>
                  ) : null}
                  {shot.staleVideo ? (
                    <span className={styles.pill} data-tone="warning">
                      下游视频已过期
                    </span>
                  ) : null}
                </div>

                <div className={styles.actions}>
                  <label className={styles.row} style={{ fontSize: 12, color: "var(--text-2)" }}>
                    <Switch
                      size="small"
                      disabled={Boolean(shot.locked || running)}
                      checked={shot.productFeatured}
                      onChange={(productFeatured) => updateShot(shot.id, { productFeatured })}
                    />
                    商品入镜
                  </label>
                  <Button
                    size="small"
                    type="text"
                    aria-label={shot.locked ? `解锁${label}` : `锁定${label}`}
                    icon={shot.locked ? <Unlock size={13} /> : <Lock size={13} />}
                    onClick={() => updateShot(shot.id, { locked: !shot.locked })}
                  />
                  <Button
                    size="small"
                    type="text"
                    aria-label={`上移${label}`}
                    disabled={index === 0}
                    icon={<ArrowUp size={13} />}
                    onClick={() => moveShot(index, -1)}
                  />
                  <Button
                    size="small"
                    type="text"
                    aria-label={`下移${label}`}
                    disabled={index === activeVersion.shots.length - 1}
                    icon={<ArrowDown size={13} />}
                    onClick={() => moveShot(index, 1)}
                  />
                  <Button
                    size="small"
                    type="text"
                    danger
                    aria-label={`删除${label}`}
                    icon={<Trash2 size={13} />}
                    onClick={() => removeShot(shot.id)}
                  />
                </div>
              </div>

              <div className={styles.singleFrameRow}>
                {/* 左侧：单关键帧画面 */}
                <div className={styles.frameSlotBox}>
                  <div className={styles.framePreview}>
                    {frameUrl ? (
                      <img src={frameUrl} alt={`${label} 画面`} />
                    ) : (
                      <div className={styles.colStack} style={{ alignItems: "center", gap: 4 }}>
                        <ImagePlus size={18} aria-hidden />
                        <span>{shot.frame.label}</span>
                      </div>
                    )}
                  </div>
                  <div className={styles.panelHead}>
                    <div className={styles.actions}>
                      <Button
                        size="small"
                        disabled={Boolean(shot.locked)}
                        icon={<ImageIcon size={12} />}
                        onClick={() => setPickerShotId(shot.id)}
                      >
                        换图
                      </Button>
                      <Button
                        size="small"
                        disabled={Boolean(shot.locked)}
                        icon={<RefreshCw size={12} />}
                        onClick={() => regenerateSingleFrame(shot)}
                      >
                        生成画面
                      </Button>
                    </div>
                    <span className={styles.pill}>
                      <button
                        type="button"
                        aria-label={`缩短${label}时长`}
                        disabled={Boolean(shot.locked) || shot.durationSec <= 1}
                        style={{ background: "none", border: 0, color: "inherit", cursor: "pointer" }}
                        onClick={() => updateShot(shot.id, { durationSec: Math.max(1, shot.durationSec - 1) })}
                      >
                        −
                      </button>
                      <strong>{shot.durationSec}s</strong>
                      <button
                        type="button"
                        aria-label={`延长${label}时长`}
                        disabled={Boolean(shot.locked) || shot.durationSec >= 15}
                        style={{ background: "none", border: 0, color: "inherit", cursor: "pointer" }}
                        onClick={() => updateShot(shot.id, { durationSec: Math.min(15, shot.durationSec + 1) })}
                      >
                        +
                      </button>
                    </span>
                  </div>
                </div>

                {/* 右侧：极简内容编辑 */}
                <div className={styles.colStack} style={{ gap: 10 }}>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>画面内容描述</span>
                    <Input.TextArea
                      rows={2}
                      aria-label={`${label} 画面描述`}
                      disabled={Boolean(shot.locked)}
                      value={shot.visualDesc}
                      placeholder="描述这一镜拍什么、人物做什么动作"
                      onChange={(event) => updateShot(shot.id, { visualDesc: event.target.value })}
                    />
                  </label>

                  <div className={styles.formGrid}>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>文生图模型</span>
                      <Select
                        size="small"
                        aria-label={`${label} 列表文生图模型`}
                        disabled={Boolean(shot.locked)}
                        value={choices.imageKey(shot.frame.imageModel ?? "")}
                        options={choices.image} placeholder="选择生图模型"
                        onChange={(imageModel) =>
                          updateShot(shot.id, { frame: { ...shot.frame, imageModel } })
                        }
                      />
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>图生视频模型</span>
                      <Select<string>
                        size="small"
                        aria-label={`${label} 列表图生视频模型`}
                        disabled={Boolean(shot.locked)}
                        value={choices.videoKey(shot.videoModel)}
                        options={choices.video} placeholder="设置中添加方舟模型"
                        onChange={(videoModel) => updateShot(shot.id, { videoModel })}
                      />
                    </label>
                  </div>

                  <div className={styles.formGrid}>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>说话人</span>
                      <Select
                        size="small"
                        aria-label={`${label} 说话人`}
                        disabled={Boolean(shot.locked)}
                        value={shot.speaker}
                        options={speakerOptions}
                        onChange={(speaker) => updateShot(shot.id, { speaker })}
                      />
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>音效 / 配乐</span>
                      <Input
                        size="small"
                        aria-label={`${label} 音效`}
                        disabled={Boolean(shot.locked)}
                        value={shot.audioCue}
                        placeholder="如：自然环境音 + 轻快配乐"
                        onChange={(event) => updateShot(shot.id, { audioCue: event.target.value })}
                      />
                    </label>
                  </div>

                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>台词 / 旁白（用于字幕）</span>
                    <Input
                      aria-label={`${label} 台词`}
                      disabled={Boolean(shot.locked)}
                      value={shot.dialogue}
                      placeholder="输入该镜头台词或旁白（可留空）"
                      onChange={(event) => updateShot(shot.id, { dialogue: event.target.value })}
                    />
                  </label>

                  {shot.evidenceIds && shot.evidenceIds.length > 0 ? (
                    <div className={styles.row} style={{ flexWrap: "wrap", gap: 6 }}>
                      <span className={styles.fieldLabel}>引用证据：</span>
                      {shot.evidenceIds.map((chunkId) => (
                        <Button
                          key={chunkId}
                          size="small"
                          type="link"
                          style={{ padding: 0, height: "auto", fontSize: 12 }}
                          onClick={() => onInspectEvidence?.(chunkId)}
                        >
                          查看来源 [{chunkId.slice(0, 12)}]
                        </Button>
                      ))}
                    </div>
                  ) : null}

                  <details style={{ fontSize: 11, color: "var(--text-3)" }}>
                    <summary style={{ cursor: "pointer", userSelect: "none" }}>
                      展开微调镜头风格、运镜与 AI 画面提示词
                    </summary>
                    <div className={styles.colStack} style={{ gap: 8, paddingTop: 8 }}>
                      <Select<CameraStyle>
                        size="small"
                        aria-label={`${label} 镜头风格`}
                        disabled={Boolean(shot.locked)}
                        value={shot.cameraStyle}
                        options={CAMERA_STYLES.map((v) => ({ value: v, label: v }))}
                        onChange={(cameraStyle) => updateShot(shot.id, { cameraStyle })}
                      />
                      <Input
                        size="small"
                        aria-label={`${label} 运镜描述`}
                        disabled={Boolean(shot.locked)}
                        value={shot.motionPrompt ?? ""}
                        placeholder="编辑运镜动作（仅重做视频，不重画首帧）"
                        onChange={(event) => updateShot(shot.id, { motionPrompt: event.target.value })}
                      />
                      <Input.TextArea
                        rows={2}
                        size="small"
                        aria-label={`${label} 画面提示词`}
                        disabled={Boolean(shot.locked)}
                        value={shot.frame.prompt}
                        onChange={(event) =>
                          updateShot(shot.id, {
                            frame: { ...shot.frame, prompt: event.target.value },
                          })
                        }
                      />
                    </div>
                  </details>
                </div>
              </div>
            </article>
          );
        })}
        </div>
      )}

      {activeVersion.shots.length > 0 ? (
        <Button block type="dashed" icon={<Plus size={14} />} onClick={addShot}>
          添加镜头 {activeVersion.shots.length + 1}
        </Button>
      ) : null}

      <Modal
        title="选择镜头画面"
        open={Boolean(pickerShotId)}
        footer={null}
        onCancel={() => setPickerShotId(null)}
        width={660}
        destroyOnHidden
      >
        <div className={styles.colStack}>
          <div className={styles.panelHead}>
            <Segmented
              size="small"
              value={pickerGroup}
              onChange={(v) => setPickerGroup(v as typeof pickerGroup)}
              options={["全部", "项目成图", "模特定妆照", "商品素材"]}
            />
            <input
              ref={fileInputRef}
              hidden
              type="file"
              accept="image/*"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) handleUploadLocal(file);
                event.target.value = "";
              }}
            />
            <Button size="small" icon={<Upload size={13} />} onClick={() => fileInputRef.current?.click()}>
              上传本地图片
            </Button>
          </div>

          {filteredCandidates.length === 0 ? (
            <div className={styles.banner}>
              <span>该分类下暂无图片，可直接上传本地图片。</span>
            </div>
          ) : (
            <div className={styles.pickerGrid}>
              {filteredCandidates.map((item) => (
                <button
                  key={`${item.kind}-${item.id}`}
                  type="button"
                  className={styles.pickerCard}
                  onClick={() => {
                    if (!pickerShotId) return;
                    const current = activeVersion.shots.find((s) => s.id === pickerShotId);
                    if (!current) return;
                    updateShot(pickerShotId, {
                      frame: {
                        ...current.frame,
                        sourceKind: item.kind,
                        sourceId: item.id,
                        label: item.label,
                        localUrl: undefined,
                        status: "READY",
                      },
                    });
                    setPickerShotId(null);
                  }}
                >
                  <div className={styles.pickerThumb}>
                    <img src={item.thumbUrl} alt={item.label} />
                  </div>
                  <strong style={{ fontSize: 12 }}>{item.label}</strong>
                  <span className={styles.muted}>{item.group}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
