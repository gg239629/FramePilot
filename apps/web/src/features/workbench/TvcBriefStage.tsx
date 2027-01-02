import { Alert, App, Button, Input, InputNumber, Modal, Segmented, Select, Tag } from "antd";
import {
  ArrowRight,
  BookOpen,
  Check,
  Image as ImageIcon,
  Layers,
  Package,
  Settings,
  ShieldAlert,
  Sparkles,
  Upload,
  UserRound,
  WandSparkles,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { useUploadAsset } from "../../api/hooks/useAssets";
import { useKnowledgeDocuments } from "../../api/hooks/useKnowledge";
import { useModels, type EcomModel } from "../../api/hooks/useModels";
import { useProviders } from "../../api/hooks/useProviders";
import { assetPreviewUrl, outputPreviewUrl, outputThumbnailUrl } from "../../lib/assetUrl";
import { errorText } from "../../lib/errorText";
import { suggestion, type Plan } from "../ads/delivery";
import {
  AD_ARCHETYPES,
  HOOK_STYLE_PRESETS,
  aiPlanAdCampaign,
  enforceReferenceCap,
  getAdArchetype,
  syncTvcStateToCanvasGraph,
} from "./adFlowEngine";
import { canvasModels, submitBriefScriptJob } from "./canvasRunner";
import {
  TVC_ASPECT_RATIOS,
  TVC_DURATIONS,
  TVC_PLATFORMS,
  characterFromEcomModel,
  type AdArchetypeId,
  type HookStyleId,
  type MaterialReference,
  type ProductRef,
  type ProjectTvcState,
  type TvcAspectRatio,
  type TvcCharacter,
  type TvcDuration,
  type TvcPlatform,
} from "./tvcStore";
import styles from "./tvcWorkbench.module.css";

export interface TvcBriefStageProps {
  detail: ProjectDetail;
  state: ProjectTvcState;
  reviewPlan?: Plan;
  allowReviewHook?: boolean;
  onChange: (next: ProjectTvcState) => void;
  onProceedToShots: () => void;
  onOpenKnowledge: () => void;
  onOpenRunPanel: () => void;
  onOpenSettings: () => void;
  onOpenProCanvas: () => void;
}

interface ProductCandidate {
  ref: ProductRef;
  label: string;
  thumbUrl: string;
  group: "项目成图" | "商品原图";
}

function modelHasImageRef(model?: EcomModel, char?: TvcCharacter): boolean {
  if (model) return Boolean(model.selectedPortrait?.id || model.hasReferenceFace);
  return Boolean(char?.portraitId || char?.portraitUrl || char?.hasReferenceFace);
}

export function TvcBriefStage({
  detail,
  state,
  reviewPlan,
  allowReviewHook = true,
  onChange,
  onProceedToShots,
  onOpenKnowledge,
  onOpenRunPanel,
  onOpenSettings,
}: TvcBriefStageProps) {
  const { notification } = App.useApp();
  const modelsQuery = useModels();
  const providersQuery = useProviders();
  const docsQuery = useKnowledgeDocuments(detail.id);
  const uploadAsset = useUploadAsset();

  const models = modelsQuery.data?.items ?? [];
  const providers = providersQuery.data?.items ?? [];
  const activeDocs = (docsQuery.data?.items ?? []).filter((d) => d.status === "ACTIVE");
  const choices = useMemo(() => canvasModels(providers, detail), [providers, detail]);

  const productCandidates = useMemo<ProductCandidate[]>(() => {
    const items: ProductCandidate[] = [];
    for (const asset of detail.assets) {
      if (asset.mimeType.startsWith("video/")) continue;
      items.push({
        ref: { kind: "asset", id: asset.id },
        label: asset.originalName || "商品原图",
        thumbUrl: assetPreviewUrl(asset),
        group: "商品原图",
      });
    }
    detail.outputs.forEach((out, idx) => {
      items.push({
        ref: { kind: "output", id: out.id },
        label: `成图 #${idx + 1}`,
        thumbUrl: outputThumbnailUrl(out) ?? outputPreviewUrl(out),
        group: "项目成图",
      });
    });
    return items;
  }, [detail.assets, detail.outputs]);

  const [archetypeId, setArchetypeId] = useState<AdArchetypeId>(
    state.brief.archetypeId ?? "pain-reversal",
  );
  const [platform, setPlatform] = useState<TvcPlatform>(state.brief.platform ?? "抖音");
  const [aspectRatio, setAspectRatio] = useState<TvcAspectRatio>(state.brief.aspectRatio ?? "9:16");
  const [targetDurationSec, setTargetDurationSec] = useState<TvcDuration>(
    state.brief.targetDurationSec ?? 15,
  );
  const [directorPrompt, setDirectorPrompt] = useState(state.brief.directorPrompt ?? "");
  const [hookCount, setHookCount] = useState<1 | 2 | 3>(state.brief.pendingHookPlan?.count ?? 1);
  const [hookStyles, setHookStyles] = useState<HookStyleId[]>(
    state.brief.pendingHookPlan?.styles ?? ["pain-question", "result-first", "visual-contrast"],
  );
  const [selectedModelId, setSelectedModelId] = useState<string | null>(
    state.characters[0]?.modelId ?? null,
  );
  const [selectedProductRefs, setSelectedProductRefs] = useState<ProductRef[]>(() => {
    if (state.brief.selectedProductRefs && state.brief.selectedProductRefs.length > 0) {
      return state.brief.selectedProductRefs;
    }
    return productCandidates[0] ? [productCandidates[0].ref] : [];
  });

  const [scriptModel, setScriptModel] = useState<string>(
    state.brief.preferredModels?.script ?? "",
  );
  const [imageModel, setImageModel] = useState<string>(
    state.brief.preferredModels?.image ?? "",
  );
  const [videoModel, setVideoModel] = useState<string>(
    state.brief.preferredModels?.video ?? "",
  );
  const [budgetCapYuan, setBudgetCapYuan] = useState<number | null>(
    state.brief.budgetCapCents != null ? state.brief.budgetCapCents / 100 : 20,
  );

  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [confirmModeModal, setConfirmModeModal] = useState<"ai" | "template" | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (selectedProductRefs.length === 0 && productCandidates.length > 0) {
      setSelectedProductRefs([productCandidates[0]!.ref]);
    }
  }, [productCandidates, selectedProductRefs.length]);

  const selectedModel = useMemo(
    () => (selectedModelId ? models.find((m) => m.id === selectedModelId) : undefined),
    [models, selectedModelId],
  );
  const hasActorImage = modelHasImageRef(selectedModel, selectedModelId ? state.characters[0] : undefined);
  const { maxProductRefs } = enforceReferenceCap(selectedProductRefs, hasActorImage);
  const resolvedScriptModel = choices.scriptKey(scriptModel);
  const resolvedImageModel = choices.imageKey(imageModel);
  const resolvedVideoModel = choices.videoKey(videoModel);
  const currentArchetype = getAdArchetype(archetypeId);
  const hasExistingShots = state.versions.some((v) => v.shots.length > 0);
  const verifiedFacts = (detail.verifiedFacts ?? []).map((f) => f.trim()).filter(Boolean);
  const prohibitedClaims = (detail.prohibitedClaims ?? []).map((c) => c.trim()).filter(Boolean);

  const resolvedCharacters = (): TvcCharacter[] => {
    if (!selectedModelId) return [];
    if (selectedModel) return [characterFromEcomModel(selectedModel, state.characters[0]?.id)];
    return state.characters.filter((c) => c.modelId === selectedModelId);
  };

  const handleSelectArchetype = (nextId: AdArchetypeId) => {
    setArchetypeId(nextId);
    const spec = getAdArchetype(nextId);
    if (nextId !== "custom-brief") {
      setPlatform(spec.defaultPlatform);
      setAspectRatio(spec.defaultAspectRatio);
      setTargetDurationSec(spec.defaultDurationSec);
    }
  };

  const handleToggleProductRef = (ref: ProductRef) => {
    const key = `${ref.kind}:${ref.id}`;
    const exists = selectedProductRefs.some((item) => `${item.kind}:${item.id}` === key);
    if (exists) {
      setSelectedProductRefs(selectedProductRefs.filter((item) => `${item.kind}:${item.id}` !== key));
      return;
    }
    if (selectedProductRefs.length >= maxProductRefs) {
      notification.warning({
        title: hasActorImage
          ? "已绑定出镜模特（占 1 个参考图位），最多选择 5 张商品图"
          : "单次最多选择 6 张参考图",
      });
      return;
    }
    setSelectedProductRefs([...selectedProductRefs, ref]);
  };

  const handleSelectModel = (modelId: string | null) => {
    setSelectedModelId(modelId);
    const nextModel = modelId ? models.find((m) => m.id === modelId) : undefined;
    const nextHasActorImage = modelHasImageRef(nextModel);
    const capped = enforceReferenceCap(selectedProductRefs, nextHasActorImage);
    if (capped.trimmed) {
      setSelectedProductRefs(capped.refs);
      notification.info({
        title: "已自动调整参考图数量至上限 6 张",
        description: "为满足单节点最多 6 张参考图限制，已自动保留前 5 张商品图 + 1 张模特参考图。",
      });
    }
  };

  const handleUploadProduct = async (file: File) => {
    if (!file.type.startsWith("image/")) {
      notification.warning({ title: "请选择图片文件" });
      return;
    }
    const uploaded = await uploadAsset
      .mutateAsync({ projectId: detail.id, file, kind: "PRODUCT" })
      .catch(() => {
        notification.error({ title: "上传商品图失败" });
        return undefined;
      });
    if (!uploaded) return;
    const ref: ProductRef = { kind: "asset", id: uploaded.id };
    if (selectedProductRefs.length < maxProductRefs) {
      setSelectedProductRefs((prev) => [...prev, ref]);
    }
    notification.success({ title: "商品图已上传并可用于广告生成" });
  };

  const handleApplyReviewSuggestion = () => {
    if (!reviewPlan) return;
    const tip = reviewPlan.note?.trim() || (reviewPlan.report ? suggestion(reviewPlan.report) : "优化开场画面并保留原卖点做对照");
    setDirectorPrompt((prev) => (prev.trim() ? `${prev.trim()}；复盘优化：${tip}` : `复盘优化：${tip}`));
    if (!allowReviewHook) {
      notification.success({ title: "已将复盘建议带入策划要求" });
      return;
    }
    setHookCount(2);
    setHookStyles(["pain-question", "result-first", "visual-contrast"]);
    notification.success({ title: "已带入投放复盘建议并预选双 Hook 对照" });
  };

  const buildBriefMaterialReferences = (): MaterialReference[] => {
    const capped = enforceReferenceCap(selectedProductRefs, hasActorImage).refs;
    const refs: MaterialReference[] = capped.map((ref) => ({
      kind: ref.kind,
      id: ref.id,
      role: "product",
      description: `${detail.name} 商品参考图`,
    }));
    if (selectedModel?.selectedPortrait?.id) {
      refs.push({
        kind: "portrait",
        id: selectedModel.selectedPortrait.id,
        role: "actor",
        description: `出镜模特 ${selectedModel.name}`,
      });
    } else if (selectedModel?.hasReferenceFace) {
      refs.push({
        kind: "face",
        id: selectedModel.id,
        role: "actor",
        description: `出镜模特 ${selectedModel.name}`,
      });
    }
    return refs.slice(0, 6);
  };

  const executeTemplateDraft = (mode: "new_master" | "overwrite_master") => {
    setAiError(null);
    const next = aiPlanAdCampaign({
      detail,
      state,
      models,
      archetypeId,
      platform,
      aspectRatio,
      targetDurationSec,
      directorPrompt,
      hookCount,
      hookStyles,
      selectedProductRefs,
      characters: resolvedCharacters(),
      preferredModels: {
        script: resolvedScriptModel,
        image: resolvedImageModel,
        video: resolvedVideoModel,
      },
      budgetCapCents: budgetCapYuan != null ? Math.round(budgetCapYuan * 100) : null,
      mode,
      draftSource: "TEMPLATE",
    });
    onChange(next);
    notification.success({
      title:
        hookCount > 1
          ? `已生成「${currentArchetype.name}」主版 + ${hookCount - 1} 个 Hook 对照草稿`
          : `已生成「${currentArchetype.name}」分镜模板草稿`,
    });
    onProceedToShots();
  };

  const executeAiScript = async (mode: "new_master" | "overwrite_master") => {
    if (!resolvedScriptModel) {
      setAiError("尚未配置可用的编剧/推理模型，请前往模型设置添加，或先点击「快速套用电商结构草稿」。");
      return;
    }
    setAiError(null);
    setAiGenerating(true);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const factsText = verifiedFacts.length > 0 ? `已核实商品事实：${verifiedFacts.join("；")}。` : "";
    const prohibitText = prohibitedClaims.length > 0 ? `严格禁止出现以下表述：${prohibitedClaims.join("、")}。` : "";
    const promptPayload = [
      `广告片型：${currentArchetype.name}（${currentArchetype.scriptGuidance}）`,
      `投放规格：${platform} · ${aspectRatio} · 总时长 ${targetDurationSec} 秒`,
      `商品名称：${detail.name}`,
      factsText,
      prohibitText,
      `创意与卖点要求：${directorPrompt.trim() || currentArchetype.promptHint}`,
    ]
      .filter(Boolean)
      .join("\n");

    try {
      const { script } = await submitBriefScriptJob({
        projectId: detail.id,
        modelKey: resolvedScriptModel,
        prompt: promptPayload,
        platform,
        ratio: aspectRatio,
        duration: targetDurationSec,
        references: buildBriefMaterialReferences(),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      const next = aiPlanAdCampaign({
        detail,
        state,
        models,
        archetypeId,
        platform,
        aspectRatio,
        targetDurationSec,
        directorPrompt,
        hookCount,
        hookStyles,
        selectedProductRefs,
        characters: resolvedCharacters(),
        preferredModels: {
          script: resolvedScriptModel,
          image: resolvedImageModel,
          video: resolvedVideoModel,
        },
        budgetCapCents: budgetCapYuan != null ? Math.round(budgetCapYuan * 100) : null,
        mode,
        draftSource: "AI_SCRIPT",
        scriptOverride: script,
      });
      onChange(next);
      notification.success({
        title:
          hookCount > 1
            ? `AI 脚本已生成，并同步派生 ${hookCount - 1} 个 Hook 对照草稿`
            : "AI 广告脚本已生成并进入分镜",
      });
      onProceedToShots();
    } catch (error) {
      if (!controller.signal.aborted) {
        const msg = errorText(error);
        setAiError(msg);
        notification.error({ title: "AI 生成脚本失败", description: msg });
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setAiGenerating(false);
      }
    }
  };

  const triggerGeneration = (kind: "ai" | "template") => {
    if (hasExistingShots) {
      setConfirmModeModal(kind);
      return;
    }
    if (kind === "ai") {
      void executeAiScript("overwrite_master");
    } else {
      executeTemplateDraft("overwrite_master");
    }
  };

  const handleOpenAutoOrchestrator = () => {
    const chars = resolvedCharacters();
    const { refs: cappedRefs } = enforceReferenceCap(selectedProductRefs, hasActorImage);
    const updatedState: ProjectTvcState = {
      ...state,
      characters: chars.length > 0 ? chars : state.characters,
      brief: {
        ...state.brief,
        archetypeId,
        platform,
        aspectRatio,
        targetDurationSec,
        style: currentArchetype.defaultStyle,
        directorPrompt:
          directorPrompt.trim() || `${targetDurationSec}秒${currentArchetype.name}广告，展示「${detail.name}」核心卖点`,
        selectedProductRefs: cappedRefs,
        preferredModels: {
          script: resolvedScriptModel,
          image: resolvedImageModel,
          video: resolvedVideoModel,
        },
        budgetCapCents: budgetCapYuan != null ? Math.round(budgetCapYuan * 100) : null,
        pendingHookPlan: { count: hookCount, styles: hookStyles.slice(0, 3) },
      },
    };
    const synced =
      updatedState.graphNodes.length > 0
        ? syncTvcStateToCanvasGraph(updatedState, detail, "append", { models })
        : updatedState;
    onChange(synced);
    onOpenRunPanel();
  };

  const hookSlotCount = Math.max(0, hookCount - 1);

  return (
    <div className={styles.wrap} aria-label="广告策划工作台">
      <div className={styles.topBar}>
        <div className={styles.row} style={{ gap: 10 }}>
          <span className={styles.pill} data-tone="accent">
            <WandSparkles size={11} aria-hidden /> 电商广告流 · 第 1 步
          </span>
          <strong style={{ fontSize: 14, color: "var(--text-1)" }}>
            选品定片型，一键产出多套广告分镜与前 3 秒 Hook
          </strong>
        </div>
        <div className={styles.actions}>
          {hasExistingShots ? (
            <Button size="small" icon={<ArrowRight size={13} />} onClick={onProceedToShots}>
              直接看已有分镜（{state.versions.length} 版）
            </Button>
          ) : null}
        </div>
      </div>

      {reviewPlan ? (
        <div className={styles.banner} data-tone="accent">
          <div className={styles.colStack} style={{ gap: 2, flex: 1, minWidth: 240 }}>
            <strong style={{ color: "var(--text-1)", fontSize: 13 }}>
              来自投放复盘 · {reviewPlan.name}
            </strong>
            <span>
              {reviewPlan.note || (reviewPlan.report ? suggestion(reviewPlan.report) : "可基于复盘建议生成新一轮开场 Hook 对照版本。")}
            </span>
          </div>
          <Button size="small" type="primary" icon={<Sparkles size={12} />} onClick={handleApplyReviewSuggestion}>
            {allowReviewHook ? "采用复盘建议并预选双 Hook 对照" : "采用复盘建议"}
          </Button>
        </div>
      ) : null}

      <div className={styles.adBriefLayout}>
        {/* 左栏：资产真值锚点 */}
        <aside className={styles.colStack} aria-label="资产真值锚点">
          <section className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <h2 className={styles.panelTitle}>
                  <Package size={15} aria-hidden />
                  商品真值图
                </h2>
                <p className={styles.panelSub}>
                  锁定商品外观与颜色，供脚本、生图与视觉复检参考
                </p>
              </div>
              <span className={styles.pill} data-tone="accent">
                {selectedProductRefs.length}/{maxProductRefs} 张
              </span>
            </div>

            {hasActorImage ? (
              <p className={styles.muted} style={{ margin: 0, fontSize: 11 }}>
                已绑定带图出镜模特（占 1/6 参考图位），商品图上限 5 张。
              </p>
            ) : null}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void handleUploadProduct(file);
              }}
            />

            {productCandidates.length === 0 ? (
              <div className={styles.banner} data-tone="warning">
                <span>项目暂未上传商品图。可先写分镜草稿，生图前请补充商品真值图。</span>
                <Button
                  size="small"
                  icon={<Upload size={12} />}
                  loading={uploadAsset.isPending}
                  onClick={() => fileInputRef.current?.click()}
                >
                  上传商品图
                </Button>
              </div>
            ) : (
              <>
                <div className={styles.refThumbGrid}>
                  {productCandidates.map((item) => {
                    const key = `${item.ref.kind}:${item.ref.id}`;
                    const checked = selectedProductRefs.some(
                      (ref) => `${ref.kind}:${ref.id}` === key,
                    );
                    return (
                      <button
                        key={key}
                        type="button"
                        className={styles.refThumbBtn}
                        data-selected={checked}
                        aria-pressed={checked}
                        aria-label={`选择商品参考图 ${item.label}`}
                        onClick={() => handleToggleProductRef(item.ref)}
                      >
                        <img src={item.thumbUrl} alt={item.label} />
                        {checked ? (
                          <span className={styles.refThumbCheck} aria-hidden>
                            <Check size={11} />
                          </span>
                        ) : null}
                        <span className={styles.refThumbLabel}>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
                <Button
                  size="small"
                  icon={<Upload size={12} />}
                  loading={uploadAsset.isPending}
                  onClick={() => fileInputRef.current?.click()}
                >
                  上传更多商品图
                </Button>
              </>
            )}
          </section>

          <section className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <h2 className={styles.panelTitle}>
                  <UserRound size={15} aria-hidden />
                  出镜人物 / 模特（可选）
                </h2>
                <p className={styles.panelSub}>纯商品大片可选不出镜，口播/剧情片可绑定模特库锁脸</p>
              </div>
            </div>
            <div className={styles.chipGroup}>
              <button
                type="button"
                className={styles.versionTab}
                data-active={selectedModelId === null}
                aria-pressed={selectedModelId === null}
                onClick={() => handleSelectModel(null)}
              >
                纯商品不出镜
              </button>
              {models.map((model) => {
                const active = selectedModelId === model.id;
                const thumb = model.selectedPortrait?.url ?? model.referenceFaceUrl;
                return (
                  <button
                    key={model.id}
                    type="button"
                    className={styles.versionTab}
                    data-active={active}
                    aria-pressed={active}
                    aria-label={`绑定出镜模特 ${model.name}`}
                    onClick={() => handleSelectModel(model.id)}
                  >
                    {thumb ? (
                      <img
                        src={thumb}
                        alt=""
                        style={{ width: 18, height: 18, borderRadius: "50%", objectFit: "cover" }}
                      />
                    ) : (
                      <UserRound size={13} aria-hidden />
                    )}
                    <span>{model.name}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <h2 className={styles.panelTitle}>
                  <BookOpen size={15} aria-hidden />
                  品牌知识库与红线
                </h2>
                <p className={styles.panelSub}>
                  {activeDocs.length > 0
                    ? `当前生效 ${activeDocs.length} 份项目资料，已接入核验`
                    : "可导入商品规格与品牌规范防止夸大宣传"}
                </p>
              </div>
              <Button size="small" onClick={onOpenKnowledge}>
                管理知识库
              </Button>
            </div>

            {verifiedFacts.length > 0 ? (
              <div className={styles.colStack} style={{ gap: 6 }}>
                <span className={styles.muted} style={{ fontSize: 11 }}>
                  点击已核实卖点直接填入创意要求：
                </span>
                <div className={styles.chipGroup}>
                  {verifiedFacts.map((fact) => (
                    <button
                      key={fact}
                      type="button"
                      className={styles.factBtn}
                      onClick={() =>
                        setDirectorPrompt((prev) =>
                          prev.includes(fact) ? prev : prev.trim() ? `${prev.trim()}，突出「${fact}」` : `突出「${fact}」`,
                        )
                      }
                    >
                      + {fact}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {prohibitedClaims.length > 0 ? (
              <div className={styles.row} style={{ gap: 6 }}>
                <ShieldAlert size={13} color="var(--danger)" aria-hidden />
                <span style={{ fontSize: 11, color: "var(--text-2)" }}>禁用红线：</span>
                {prohibitedClaims.map((claim) => (
                  <Tag key={claim} color="red" style={{ margin: 0 }}>
                    {claim}
                  </Tag>
                ))}
              </div>
            ) : null}
          </section>
        </aside>

        {/* 右栏：电商广告策划台 */}
        <div className={styles.colStack}>
          <section className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <h2 className={styles.panelTitle}>
                  <Layers size={15} aria-hidden />
                  1. 选择广告视频类型
                </h2>
                <p className={styles.panelSub}>
                  覆盖主流电商投流、实测、种草、剧情、主图大片与大促场景，也可自由定制
                </p>
              </div>
              <span className={styles.pill}>{currentArchetype.useCase}</span>
            </div>

            <div className={styles.archetypeGrid} role="radiogroup" aria-label="广告视频类型">
              {AD_ARCHETYPES.map((item) => {
                const active = item.id === archetypeId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={styles.archetypeCard}
                    data-active={active}
                    onClick={() => handleSelectArchetype(item.id)}
                  >
                    <div className={styles.panelHead} style={{ gap: 6, width: "100%" }}>
                      <strong className={styles.archetypeName}>{item.name}</strong>
                      <span className={styles.pill} style={{ height: 20, fontSize: 10 }}>
                        {item.id === "custom-brief"
                          ? "自由规格"
                          : `${item.defaultAspectRatio} · ${item.defaultDurationSec}s`}
                      </span>
                    </div>
                    <span className={styles.archetypeTagline}>{item.tagline}</span>
                    <span className={styles.muted} style={{ fontSize: 11 }}>
                      {item.useCase}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <h2 className={styles.panelTitle}>
                  <Sparkles size={15} aria-hidden />
                  2. 投放规格与前 3 秒 Hook 裂变
                </h2>
                <p className={styles.panelSub}>
                  一次策划可同时出 1–3 套开场版本做 A/B 测投，中后段默认复用主版不重复计费
                </p>
              </div>
            </div>

            <div className={styles.specRow}>
              <label className={styles.field}>
                <span className={styles.muted} style={{ fontSize: 11 }}>投放平台</span>
                <Select<TvcPlatform>
                  aria-label="投放平台"
                  size="small"
                  value={platform}
                  options={TVC_PLATFORMS.map((p) => ({ value: p, label: p }))}
                  onChange={setPlatform}
                />
              </label>

              <label className={styles.field}>
                <span className={styles.muted} style={{ fontSize: 11 }}>画幅比例</span>
                <Segmented<TvcAspectRatio>
                  aria-label="画幅比例"
                  size="small"
                  value={aspectRatio}
                  options={TVC_ASPECT_RATIOS.map((r) => ({ value: r, label: r }))}
                  onChange={setAspectRatio}
                />
              </label>

              <label className={styles.field}>
                <span className={styles.muted} style={{ fontSize: 11 }}>目标时长</span>
                <Segmented<TvcDuration>
                  aria-label="目标时长"
                  size="small"
                  value={targetDurationSec}
                  options={TVC_DURATIONS.map((d) => ({ value: d, label: `${d}s` }))}
                  onChange={setTargetDurationSec}
                />
              </label>

              <label className={styles.field}>
                <span className={styles.muted} style={{ fontSize: 11 }}>同时产出 Hook 版本数</span>
                <Segmented<1 | 2 | 3>
                  aria-label="Hook 版本数量"
                  size="small"
                  value={hookCount}
                  options={[
                    { value: 1, label: "1 版主推" },
                    { value: 2, label: "2 版 A/B" },
                    { value: 3, label: "3 版矩阵" },
                  ]}
                  onChange={setHookCount}
                />
              </label>
            </div>

            {hookSlotCount > 0 ? (
              <div className={styles.banner} data-tone="accent" style={{ alignItems: "flex-start" }}>
                <div className={styles.colStack} style={{ gap: 8, width: "100%" }}>
                  <div className={styles.panelHead}>
                    <strong style={{ fontSize: 12, color: "var(--text-1)" }}>
                      前 3 秒对照 Hook 策略（仅改镜头 1，镜头 2 及后续锁定复用主版 · 零重复计费）
                    </strong>
                    <span className={styles.pill} data-tone="success">
                      节省中后段重复生图/视频费用
                    </span>
                  </div>
                  <div className={styles.formGrid}>
                    {Array.from({ length: hookSlotCount }, (_, idx) => {
                      const slotIndex = idx + 1;
                      const letter = String.fromCharCode(66 + idx);
                      const currentStyle = hookStyles[slotIndex] ?? HOOK_STYLE_PRESETS[slotIndex % HOOK_STYLE_PRESETS.length]!.id;
                      return (
                        <label key={letter} className={styles.field}>
                          <span className={styles.muted} style={{ fontSize: 11 }}>
                            Hook {letter} 开场策略
                          </span>
                          <Select<HookStyleId>
                            size="small"
                            aria-label={`Hook ${letter} 开场策略`}
                            value={currentStyle}
                            options={HOOK_STYLE_PRESETS.map((h) => ({
                              value: h.id,
                              label: `${h.name} · ${h.tagline}`,
                            }))}
                            onChange={(val) =>
                              setHookStyles((prev) => {
                                const next = [...prev];
                                next[slotIndex] = val;
                                return next;
                              })
                            }
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : null}
          </section>

          <section className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <h2 className={styles.panelTitle}>
                  <ImageIcon size={15} aria-hidden />
                  3. 卖点与创意要求
                </h2>
                <p className={styles.panelSub}>{currentArchetype.scriptGuidance}</p>
              </div>
            </div>

            <Input.TextArea
              aria-label="广告卖点与创意要求"
              rows={3}
              placeholder={currentArchetype.promptHint}
              value={directorPrompt}
              onChange={(event) => setDirectorPrompt(event.target.value)}
            />

            {/* 模型与预算配置条 */}
            <div className={styles.modelConfigBar}>
              <label className={styles.field}>
                <span className={styles.muted} style={{ fontSize: 11 }}>编剧模型</span>
                <Select<string>
                  size="small"
                  aria-label="策划编剧模型"
                  value={resolvedScriptModel}
                  options={choices.script}
                  placeholder="未配置编剧模型"
                  onChange={setScriptModel}
                />
              </label>
              <label className={styles.field}>
                <span className={styles.muted} style={{ fontSize: 11 }}>生图模型</span>
                <Select<string>
                  size="small"
                  aria-label="策划生图模型"
                  value={resolvedImageModel}
                  options={choices.image}
                  placeholder="未配置生图模型"
                  onChange={setImageModel}
                />
              </label>
              <label className={styles.field}>
                <span className={styles.muted} style={{ fontSize: 11 }}>视频模型</span>
                <Select<string>
                  size="small"
                  aria-label="策划视频模型"
                  value={resolvedVideoModel}
                  options={choices.video}
                  placeholder="未配置视频模型"
                  onChange={setVideoModel}
                />
              </label>
              <label className={styles.field}>
                <span className={styles.muted} style={{ fontSize: 11 }}>预算上限（元）</span>
                <InputNumber
                  size="small"
                  aria-label="策划预算上限"
                  style={{ width: "100%" }}
                  min={0}
                  step={5}
                  value={budgetCapYuan}
                  onChange={setBudgetCapYuan}
                />
              </label>
            </div>

            {!providersQuery.isPending && (!resolvedScriptModel || !resolvedImageModel || !resolvedVideoModel) ? (
              <div className={styles.row} style={{ justifyContent: "space-between" }}>
                <span className={styles.muted} style={{ fontSize: 12 }}>
                  部分生成模型尚未配置，你仍可先用「快速套用电商结构草稿」排好分镜，随时补配模型。
                </span>
                <Button size="small" icon={<Settings size={12} />} onClick={onOpenSettings}>
                  去设置模型
                </Button>
              </div>
            ) : null}

            {aiError ? (
              <Alert
                type="error"
                showIcon
                title="AI 生成广告脚本未完成"
                description={aiError}
                action={
                  <div className={styles.actions}>
                    <Button size="small" onClick={() => triggerGeneration("ai")}>
                      重试 AI 生成
                    </Button>
                    <Button size="small" type="primary" onClick={() => triggerGeneration("template")}>
                      改用电商结构草稿继续
                    </Button>
                  </div>
                }
              />
            ) : null}

            <div className={styles.briefFooterActions}>
              <Button
                type={resolvedScriptModel ? "primary" : "default"}
                icon={<Sparkles size={14} />}
                loading={aiGenerating || providersQuery.isPending}
                disabled={providersQuery.isPending}
                onClick={() => triggerGeneration("ai")}
              >
                AI 生成广告脚本并进入分镜
              </Button>
              <Button
                icon={<WandSparkles size={14} />}
                disabled={aiGenerating}
                onClick={handleOpenAutoOrchestrator}
              >
                启动 AI 自动编排（知识库核验与复检）
              </Button>
              <Button
                type={resolvedScriptModel ? "default" : "primary"}
                icon={<ArrowRight size={14} />}
                disabled={aiGenerating}
                onClick={() => triggerGeneration("template")}
              >
                快速套用电商结构草稿
              </Button>
            </div>
          </section>
        </div>
      </div>

      <Modal
        title="当前项目已有分镜，如何保存新方案？"
        open={confirmModeModal !== null}
        footer={null}
        onCancel={() => setConfirmModeModal(null)}
        destroyOnHidden
      >
        <div className={styles.colStack} style={{ gap: 12 }}>
          <p className={styles.panelSub} style={{ margin: 0 }}>
            推荐使用「保留原稿，新建主版本」，同一项目可同时保留多套片型与画幅（例如 9:16 信息流 + 1:1 主图大片）；若覆盖当前主版，旧主版已派生的 Hook 变体会自动解绑为独立历史版本保留。
          </p>
          <div className={styles.actions} style={{ justifyContent: "flex-end" }}>
            <Button onClick={() => setConfirmModeModal(null)}>取消</Button>
            <Button
              onClick={() => {
                const kind = confirmModeModal;
                setConfirmModeModal(null);
                if (kind === "ai") void executeAiScript("overwrite_master");
                else if (kind === "template") executeTemplateDraft("overwrite_master");
              }}
            >
              覆盖当前主版本分镜
            </Button>
            <Button
              type="primary"
              onClick={() => {
                const kind = confirmModeModal;
                setConfirmModeModal(null);
                if (kind === "ai") void executeAiScript("new_master");
                else if (kind === "template") executeTemplateDraft("new_master");
              }}
            >
              保留原稿，新建主版本（推荐）
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
