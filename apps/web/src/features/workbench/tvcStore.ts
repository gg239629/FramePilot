import { modelSpecSummary } from "@ecomgen/ecom-skill";

import type { Asset, Output, ProjectDetail } from "../../api/adapters/projectDetail";
import type { EcomModel } from "../../api/hooks/useModels";
import { assetPreviewUrl, outputPreviewUrl, outputThumbnailUrl } from "../../lib/assetUrl";
import type { WorkbenchMode } from "../../lib/stages";

export const TVC_PLATFORMS = ["抖音", "小红书", "快手", "视频号 / 全平台"] as const;
export type TvcPlatform = (typeof TVC_PLATFORMS)[number];

export const TVC_DURATIONS = [15, 30, 60] as const;
export type TvcDuration = (typeof TVC_DURATIONS)[number];

export const TVC_ASPECT_RATIOS = ["9:16", "16:9", "1:1"] as const;
export type TvcAspectRatio = (typeof TVC_ASPECT_RATIOS)[number];

export const TVC_STYLES = ["都市剧情", "轻喜剧反转", "温暖生活", "电影质感", "真实纪实"] as const;
export type TvcStyle = (typeof TVC_STYLES)[number];

export const CAMERA_STYLES = [
  "中景 · 平稳推进",
  "特写 · 细节聚焦",
  "近景 · 人物表情",
  "全景 · 环境交代",
  "手持 · 临场跟拍",
  "固定 · 定格落版",
] as const;
export type CameraStyle = (typeof CAMERA_STYLES)[number];

export const AUDIO_MODEL_PRESETS = [
  "CosyVoice 2",
  "Fish Audio S1",
  "MiniMax Speech 02",
  "Suno BGM v4",
] as const;
export type AudioModelPreset = (typeof AUDIO_MODEL_PRESETS)[number];

export type ShotRenderStatus = "IDLE" | "QUEUED" | "RENDERING" | "READY" | "FAILED";

export interface CanvasPoint {
  x: number;
  y: number;
}

/** 简版 TapNow 统一节点类型：画布默认完全空白，所有节点均可自由新增、拖拽、连线与删除。 */
export type TvcNodeKind =
  | "material"
  | "prompt"
  | "cast"
  | "product"
  | "text2img"
  | "img2vid"
  | "audio"
  | "output";

export type MaterialReference = NonNullable<import("../../api/schema").components["schemas"]["CanvasJobInput"]["references"]>[number];
export type MaterialRole = MaterialReference["role"];

export const materialLabels: Record<MaterialRole, string> = { product: "商品素材", actor: "人物形象", scene: "场景图片" };

export interface TvcGraphNode {
  materialRole?: MaterialRole;
  scriptShotIndex?: number;
  reference?: Pick<MaterialReference, "id" | "kind">;
  /** 持久化分支标识：同一画布可同时承载多条独立创意分支，共享素材节点保持无分支引用 */
  branchId?: string;
  id: string;
  kind: TvcNodeKind;
  title: string;
  x: number;
  y: number;
  /** 文生图 / 图生视频节点关联到成片序列中的镜头 ID，可配对共享同一镜头 */
  shotId?: string;
  prompt: string;
  model: string;
  aspectRatio?: TvcAspectRatio;
  durationSec?: number;
  previewUrl?: string;
  /** 自由节点的生成参数与已选结果。 */
  free?: boolean;
  instruction?: string;
  imageResolution?: "1K" | "2K" | "4K";
  videoResolution?: "480p" | "720p" | "1080p";
  count?: number;
  imageJobs?: string[];
  audioFile?: { id: string; name: string };
  script?: import("../../api/schema").components["schemas"]["CanvasScript"];
  jobId?: string;
  error?: string;
  status: "IDLE" | "RENDERING" | "READY";
  progress?: number;
}

export interface TvcCanvasEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
}

export interface TvcTemplatePreset {
  id: string;
  name: string;
  durationSec: TvcDuration;
  aspectRatio: TvcAspectRatio;
  style: TvcStyle;
  directorPrompt: string;
}

export const TVC_TEMPLATE_PRESETS: readonly TvcTemplatePreset[] = [
  {
    id: "urban-story-30s",
    name: "都市生活剧情 · 30s",
    durationSec: 30,
    aspectRatio: "9:16",
    style: "都市剧情",
    directorPrompt: "30秒都市通勤剧情 TVC，自然带出商品使用体验，画面真实有电影感",
  },
  {
    id: "light-comedy-30s",
    name: "轻喜剧反转 · 30s",
    durationSec: 30,
    aspectRatio: "9:16",
    style: "轻喜剧反转",
    directorPrompt: "30秒轻喜剧反差剧情，用生活化对白引出商品亮点，节奏轻快",
  },
  {
    id: "cinema-film-15s",
    name: "质感美学大片 · 15s",
    durationSec: 15,
    aspectRatio: "16:9",
    style: "电影质感",
    directorPrompt: "15秒电影质感品牌短片，极简旁白配合光影细节，提升高级感",
  },
];

export type AdArchetypeId =
  | "pain-reversal"
  | "feature-proof"
  | "ugc-oral"
  | "scene-drama"
  | "product-film"
  | "promo-convert"
  | "custom-brief";

export type HookStyleId =
  | "pain-question"
  | "visual-contrast"
  | "result-first"
  | "benefit-direct";

export type DraftSource =
  | "AI_RUN"
  | "AI_SCRIPT"
  | "TEMPLATE"
  | "HOOK_TEMPLATE"
  | "REVIEW_TEMPLATE";

export interface ProductRef {
  kind: "asset" | "output";
  id: string;
}

export interface PreferredModels {
  script?: string;
  image?: string;
  video?: string;
}

export interface PendingHookPlan {
  count: 1 | 2 | 3;
  styles: HookStyleId[];
}

export interface TvcBrief {
  directorPrompt: string;
  templateId?: string;
  archetypeId?: AdArchetypeId;
  selectedProductRefs?: ProductRef[];
  preferredModels?: PreferredModels;
  budgetCapCents?: number | null;
  pendingHookPlan?: PendingHookPlan;
  platform: TvcPlatform;
  targetDurationSec: TvcDuration;
  aspectRatio: TvcAspectRatio;
  style: TvcStyle;
  storySummary: string;
  visualStyleLock: string;
  brandSlogan: string;
}

export interface TvcCharacter {
  id: string;
  name: string;
  /** 关联 EcomGen 全局模特库（/models）的模特 ID */
  modelId?: string;
  modelName?: string;
  specSummary?: string;
  portraitId?: string;
  portraitUrl?: string;
  hasReferenceFace?: boolean;
  wardrobe: string;
  voiceProfile: string;
}

export interface TvcFrameSlot {
  sourceKind: "OUTPUT" | "ASSET" | "MODEL_PORTRAIT" | "LOCAL_UPLOAD" | "CANVAS" | "NONE";
  sourceId?: string;
  label: string;
  localUrl?: string;
  prompt: string;
  /** 文生图节点所用模型（支持系统已配置生图模型或常用文生图模型） */
  imageModel?: string;
  status: "EMPTY" | "READY";
}

/** 统一通用的镜头结构：镜头 1、镜头 2、镜头 3…… 一张卡管理画面、台词、音效和视频生成。 */
export interface TvcShot {
  id: string;
  /** 镜头修订号：每次编辑递增，防止过期异步结果覆盖新稿 */
  revision?: number;
  durationSec: number;
  sceneName: string;
  cameraStyle: CameraStyle;
  characterIds: string[];
  productFeatured: boolean;
  visualDesc: string;
  speaker: string;
  dialogue: string;
  subtitleOverlay: string;
  audioCue: string;
  frame: TvcFrameSlot;
  videoModel: string;
  videoUrl?: string;
  motionPrompt?: string;
  /** 对照版本复用主版本镜头时锁定，跳过重复生成与计费。 */
  locked?: boolean;
  /** 指向主版本被复用的镜头 ID，locked=true 时主版本更新画面或视频会自动同步。 */
  reusedFromShotId?: string;
  /** 关联知识库证据片段 ID 列表 */
  evidenceIds?: string[];
  /** 资料撤回或更新后标记待复核 */
  reviewRequired?: boolean;
  /** 首帧更新但下游视频尚未重做时标为过期 */
  staleVideo?: boolean;
  videoStatus: ShotRenderStatus;
  videoProgress?: number;
}

export interface TvcVersion {
  id: string;
  branchId?: string;
  name: string;
  isMaster?: boolean;
  parentVersionId?: string;
  hookStyle?: HookStyleId;
  draftSource?: DraftSource;
  platform?: TvcPlatform;
  aspectRatio?: TvcAspectRatio;
  targetDurationSec?: TvcDuration;
  archetypeId?: AdArchetypeId;
  testVariable?: string;
  showSafeZone: boolean;
  updatedAt: string;
  shots: TvcShot[];
}

export interface ProjectTvcState {
  schemaVersion: 3;
  brief: TvcBrief;
  characters: TvcCharacter[];
  activeVersionId: string;
  versions: TvcVersion[];
  /** 简版 TapNow 自由节点画布：新建项目默认完全空白，用户可自由新增或用 AI 一键生成 */
  graphNodes: TvcGraphNode[];
  graphEdges: TvcCanvasEdge[];
  /** 用户主动清空画布时置为 true，避免切回画布时自动从其他版本复活节点 */
  canvasClearedByUser?: boolean;
  lastExportedAt?: string;
}

export function versionSpecs(state: ProjectTvcState, version?: TvcVersion): {
  platform: TvcPlatform;
  aspectRatio: TvcAspectRatio;
  targetDurationSec: TvcDuration;
  archetypeId: AdArchetypeId;
} {
  return {
    platform: version?.platform ?? state.brief.platform,
    aspectRatio: version?.aspectRatio ?? state.brief.aspectRatio,
    targetDurationSec: version?.targetDurationSec ?? state.brief.targetDurationSec,
    archetypeId: version?.archetypeId ?? state.brief.archetypeId ?? "pain-reversal",
  };
}

export interface TvcComplianceIssue {
  id: string;
  shotId: string;
  shotIndex: number;
  severity: "error" | "warning";
  message: string;
}

export interface FrameMediaCandidate {
  kind: "OUTPUT" | "ASSET" | "MODEL_PORTRAIT";
  id: string;
  label: string;
  url: string;
  thumbUrl: string;
  group: "项目成图" | "模特定妆照" | "商品素材";
}

const TVC_STORAGE_PREFIX = "yingce:tvc-workbench:v3:";
const MODE_STORAGE_PREFIX = "yingce:workbench-mode:v1:";

const RISKY_PATTERNS = [
  /全网第[一1]/,
  /最[佳好强省便宜]/,
  /100%|百分百/,
  /绝对|永久|根治|零缺陷/,
  /\d+\s*(小时|天|年)(保[温冷鲜]|续航|防水)/,
];

export function makeWorkbenchId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function makeId(prefix: string): string {
  return makeWorkbenchId(prefix);
}

/** 通用镜头编号：镜头 1、镜头 2、镜头 3 ... */
export function shotLabel(index: number): string {
  return `镜头 ${index + 1}`;
}

export function loadWorkbenchMode(projectId: string): WorkbenchMode {
  try {
    return localStorage.getItem(`${MODE_STORAGE_PREFIX}${projectId}`) === "tvc" ? "tvc" : "kv";
  } catch {
    return "kv";
  }
}

export function saveWorkbenchMode(projectId: string, mode: WorkbenchMode): void {
  try {
    localStorage.setItem(`${MODE_STORAGE_PREFIX}${projectId}`, mode);
  } catch {
    // 忽略受限存储环境
  }
}

export function characterFromEcomModel(model: EcomModel, existingId?: string): TvcCharacter {
  const isMale = model.spec.gender === "MALE";
  return {
    id: existingId ?? makeId("char"),
    name: model.name,
    modelId: model.id,
    modelName: model.name,
    specSummary: modelSpecSummary(model.spec),
    portraitId: model.selectedPortrait?.id ?? undefined,
    portraitUrl: model.selectedPortrait?.url ?? model.referenceFaceUrl ?? undefined,
    hasReferenceFace: model.hasReferenceFace,
    wardrobe: "简约现代通勤穿搭，全片保持造型一致",
    voiceProfile: isMale ? "沉稳自然男声" : "清脆亲切女声",
  };
}

export function resolveCharacterPortrait(
  char: TvcCharacter,
  models: readonly EcomModel[] = [],
): string | undefined {
  if (char.modelId) {
    const live = models.find((m) => m.id === char.modelId);
    const liveUrl = live?.selectedPortrait?.url ?? live?.referenceFaceUrl;
    if (liveUrl) return liveUrl;
  }
  return char.portraitUrl;
}

export function listFrameMediaCandidates(
  detail: ProjectDetail,
  characters: readonly TvcCharacter[],
  models: readonly EcomModel[] = [],
): FrameMediaCandidate[] {
  const list: FrameMediaCandidate[] = [];
  const itemNameById = new Map<string, string>();
  for (const item of detail.items) {
    itemNameById.set(item.id, item.displayName || item.assetType);
  }

  for (const out of detail.outputs) {
    const preview = outputPreviewUrl(out);
    list.push({
      kind: "OUTPUT",
      id: out.id,
      label: itemNameById.get(out.storyboardItemId) ?? `成图 ${out.id.slice(0, 6)}`,
      url: preview,
      thumbUrl: outputThumbnailUrl(out) ?? preview,
      group: "项目成图",
    });
  }

  const seenModels = new Set<string>();
  for (const char of characters) {
    const url = resolveCharacterPortrait(char, models);
    if (!url) continue;
    const key = char.modelId ?? char.id;
    seenModels.add(key);
    list.push({
      kind: "MODEL_PORTRAIT",
      id: key,
      label: `演员 · ${char.name}`,
      url,
      thumbUrl: url,
      group: "模特定妆照",
    });
  }
  for (const model of models) {
    if (seenModels.has(model.id)) continue;
    const url = model.selectedPortrait?.url ?? model.referenceFaceUrl;
    if (!url) continue;
    list.push({
      kind: "MODEL_PORTRAIT",
      id: model.id,
      label: `模特库 · ${model.name}`,
      url,
      thumbUrl: url,
      group: "模特定妆照",
    });
  }

  for (const asset of detail.assets) {
    if (asset.mimeType.startsWith("video/")) continue;
    list.push({
      kind: "ASSET",
      id: asset.id,
      label: asset.originalName || "商品原图",
      url: assetPreviewUrl(asset),
      thumbUrl: assetPreviewUrl(asset),
      group: "商品素材",
    });
  }

  return list;
}

export function resolveFrameUrl(
  slot: TvcFrameSlot,
  detail: ProjectDetail,
  characters: readonly TvcCharacter[],
  models: readonly EcomModel[] = [],
): string | undefined {
  if ((slot.sourceKind === "LOCAL_UPLOAD" || slot.sourceKind === "CANVAS") && slot.localUrl) return slot.localUrl;
  if (slot.sourceKind === "OUTPUT" && slot.sourceId) {
    const found = detail.outputs.find((o: Output) => o.id === slot.sourceId);
    if (found) return outputPreviewUrl(found);
  }
  if (slot.sourceKind === "ASSET" && slot.sourceId) {
    const found = detail.assets.find((a: Asset) => a.id === slot.sourceId);
    if (found) return assetPreviewUrl(found);
  }
  if (slot.sourceKind === "MODEL_PORTRAIT" && slot.sourceId) {
    const fromModel = models.find((m) => m.id === slot.sourceId);
    const liveUrl = fromModel?.selectedPortrait?.url ?? fromModel?.referenceFaceUrl;
    if (liveUrl) return liveUrl;
    const fromChar = characters.find(
      (c) => c.modelId === slot.sourceId || c.id === slot.sourceId,
    );
    if (fromChar) return resolveCharacterPortrait(fromChar, models);
  }
  return undefined;
}

export function compileShotPrompt(
  shot: Pick<
    TvcShot,
    "sceneName" | "cameraStyle" | "visualDesc" | "characterIds" | "productFeatured"
  >,
  brief: TvcBrief,
  characters: readonly TvcCharacter[],
  detail: ProjectDetail,
): string {
  const castText = shot.characterIds
    .map((id) => characters.find((c) => c.id === id))
    .filter((c): c is TvcCharacter => Boolean(c))
    .map((c) => `${c.name}${c.specSummary ? `（${c.specSummary}）` : ""}，${c.wardrobe}`)
    .join("；");

  const parts = [
    `[${brief.aspectRatio} TVC 商业短片 · ${brief.style}]`,
    shot.sceneName ? `场景：${shot.sceneName}` : "",
    `镜头：${shot.cameraStyle}`,
    castText ? `人物：${castText}` : "",
    shot.productFeatured ? `商品主体：${detail.name}（外观、颜色与细节忠实还原）` : "",
    `画面：${shot.visualDesc}`,
    `影调：${brief.visualStyleLock}`,
  ].filter(Boolean);

  return parts.join("。");
}

/** 根据项目素材与创意方向生成通用镜头列表（镜头 1、镜头 2、镜头 3、镜头 4）。 */
export function buildUniversalShots(
  detail: ProjectDetail,
  brief: TvcBrief,
  characters: readonly TvcCharacter[],
  preferredOutputIds?: readonly string[],
): TvcShot[] {
  const product = detail.name.trim() || "本品";
  const facts = (detail.verifiedFacts ?? []).map((item) => item.trim()).filter(Boolean);
  const fact1 = facts[0] || `${product}核心亮点`;
  const fact2 = facts[1] || "细节与质感经得起近看";
  const lead = characters[0];
  const leadName = lead?.name || "主角";

  const preferredOutputs =
    preferredOutputIds && preferredOutputIds.length > 0
      ? preferredOutputIds
          .map((id) => detail.outputs.find((o) => o.id === id))
          .filter((o): o is Output => Boolean(o))
      : detail.outputs;

  const firstAsset = detail.assets.find((a) => a.mimeType.startsWith("image/"));
  const isComedy = brief.style === "轻喜剧反转";
  const isCinema = brief.style === "电影质感";
  const shotDuration = brief.targetDurationSec === 15 ? 4 : brief.targetDurationSec === 60 ? 15 : 8;

  const blueprints: Array<{
    durationSec: number;
    sceneName: string;
    cameraStyle: CameraStyle;
    hasCast: boolean;
    productFeatured: boolean;
    visualDesc: string;
    speaker: string;
    dialogue: string;
    subtitleOverlay: string;
    audioCue: string;
  }> = [
    {
      durationSec: brief.targetDurationSec === 15 ? 3 : 6,
      sceneName: isCinema ? "极简光影空间" : "日常通勤场景",
      cameraStyle: isCinema ? "全景 · 环境交代" : "近景 · 人物表情",
      hasCast: !isCinema,
      productFeatured: isCinema,
      visualDesc: isComedy
        ? `${leadName}在忙碌间隙遇到小状况，略带夸张的表情立刻吸引注意力`
        : isCinema
          ? `柔光勾勒「${product}」轮廓，镜头缓缓贴近展现工艺质感`
          : `${leadName}在快节奏日常里停下脚步，自然引出使用场景`,
      speaker: isCinema ? "旁白" : leadName,
      dialogue: isComedy
        ? `每天最忙的时候，顺手真的太重要了。`
        : isCinema
          ? `好设计，从第一眼就能感受到。`
          : `每天都在赶时间，直到换上它。`,
      subtitleOverlay: "",
      audioCue: isCinema ? "低沉氛围音乐渐起" : "真实环境音 + 轻快节奏切入",
    },
    {
      durationSec: shotDuration,
      sceneName: isCinema ? "微距质感棚拍" : "日常使用桌面",
      cameraStyle: "特写 · 细节聚焦",
      hasCast: !isCinema,
      productFeatured: true,
      visualDesc: `近距离特写「${product}」细节与上手动作，自然呈现「${fact1}」`,
      speaker: "旁白",
      dialogue: `${fact1}，细节经得起近看。`,
      subtitleOverlay: fact1,
      audioCue: "清脆上手交互音效 + 旋律推起",
    },
    {
      durationSec: shotDuration,
      sceneName: isCinema ? "城市光影背景" : "阳光生活空间",
      cameraStyle: "中景 · 平稳推进",
      hasCast: true,
      productFeatured: true,
      visualDesc: `${leadName}轻松使用「${product}」，神情松弛微笑，呼应「${fact2}」`,
      speaker: leadName,
      dialogue: isComedy ? `用过一次就真的回不去了。` : `顺手、省心，这才是我想要的。`,
      subtitleOverlay: "",
      audioCue: "温暖轻快配乐上扬",
    },
    {
      durationSec: brief.targetDurationSec === 15 ? 4 : 6,
      sceneName: "品牌定格画面",
      cameraStyle: "固定 · 定格落版",
      hasCast: false,
      productFeatured: true,
      visualDesc: `「${product}」完整定格展示，画面干净留白呈现品牌口号`,
      speaker: "旁白",
      dialogue: brief.brandSlogan || `${product}，让日常更从容。`,
      subtitleOverlay: brief.brandSlogan || product,
      audioCue: "音乐干净收尾",
    },
  ];

  let outCursor = 0;
  const defaultImageModel = detail.imageProviderId + "::" + detail.imageModelId;

  return blueprints.map((bp) => {
    let frame: Omit<TvcFrameSlot, "prompt"> = {
      sourceKind: "NONE",
      label: "待 AI 生成或选图",
      status: "EMPTY",
    };

    if (bp.productFeatured && preferredOutputs.length > 0) {
      const picked = preferredOutputs[outCursor % preferredOutputs.length]!;
      outCursor += 1;
      frame = {
        sourceKind: "OUTPUT",
        sourceId: picked.id,
        label: `项目成图 #${outCursor}`,
        status: "READY",
      };
    } else if (bp.hasCast && lead?.portraitUrl) {
      frame = {
        sourceKind: "MODEL_PORTRAIT",
        sourceId: lead.modelId || lead.id,
        label: `演员 · ${lead.name}`,
        status: "READY",
      };
    } else if (bp.productFeatured && firstAsset) {
      frame = {
        sourceKind: "ASSET",
        sourceId: firstAsset.id,
        label: firstAsset.originalName || "商品原图",
        status: "READY",
      };
    }

    const characterIds = bp.hasCast && lead ? [lead.id] : [];
    const prompt = compileShotPrompt(
      {
        sceneName: bp.sceneName,
        cameraStyle: bp.cameraStyle,
        visualDesc: bp.visualDesc,
        characterIds,
        productFeatured: bp.productFeatured,
      },
      brief,
      characters,
      detail,
    );

    return {
      id: makeId("shot"),
      durationSec: bp.durationSec,
      sceneName: bp.sceneName,
      cameraStyle: bp.cameraStyle,
      characterIds,
      productFeatured: bp.productFeatured,
      visualDesc: bp.visualDesc,
      speaker: bp.speaker,
      dialogue: bp.dialogue,
      subtitleOverlay: bp.subtitleOverlay,
      audioCue: bp.audioCue,
      frame: { ...frame, imageModel: defaultImageModel, prompt },
      videoModel: "",
      locked: false,
      videoStatus: "IDLE",
    };
  });
}

/** 将一组镜头编排为简版 TapNow 节点工作流（AI 一键搭建或从成图带入时调用）。 */
export function buildTapNowGraphForShots(
  shots: readonly TvcShot[],
  brief: TvcBrief,
  detail: ProjectDetail,
  includeLegacyReferences = true,
): { graphNodes: TvcGraphNode[]; graphEdges: TvcCanvasEdge[] } {
  const defaultImageModel = detail.imageProviderId + "::" + detail.imageModelId;
  const firstAsset = detail.assets.find((a) => a.mimeType.startsWith("image/"));
  const rowH = 320;
  const startY = 76;
  const midY = Math.max(120, startY + Math.floor(((Math.max(shots.length, 2) - 1) * rowH) / 2));

  const promptNodeId = makeId("node");
  const castNodeId = makeId("node");
  const productNodeId = makeId("node");
  const outputNodeId = makeId("node");

  const nodes: TvcGraphNode[] = [
    {
      id: promptNodeId,
      kind: "prompt",
      title: "剧本大纲",
      x: 40,
      y: midY,
      prompt: brief.storySummary || brief.directorPrompt,
      model: detail.reasoningProviderId + "::" + detail.reasoningModelId,
      status: "READY",
    },
    {
      id: castNodeId,
      kind: "cast",
      title: "演员（模特库）",
      x: 480,
      y: Math.max(76, midY - 160),
      prompt: "保持人物形象、穿搭与音色跨镜头一致",
      model: "模特库参考锁",
      status: "READY",
    },
    {
      id: productNodeId,
      kind: "product",
      title: "商品参考图",
      x: 480,
      y: Math.max(276, midY + 160),
      prompt: `锁定「${detail.name}」外观与细节真值`,
      model: "商品真值锁",
      previewUrl: firstAsset ? assetPreviewUrl(firstAsset) : undefined,
      status: firstAsset ? "READY" : "IDLE",
    },
  ];

  const edges: TvcCanvasEdge[] = [
    { id: makeId("edge"), fromNodeId: promptNodeId, toNodeId: castNodeId },
    { id: makeId("edge"), fromNodeId: promptNodeId, toNodeId: productNodeId },
  ];

  if (!includeLegacyReferences) {
    nodes.splice(1);
    edges.length = 0;
  }

  shots.forEach((shot, index) => {
    const y = startY + index * rowH;
    const t2iId = makeId("node");
    const i2vId = makeId("node");
    const label = shotLabel(index);

    nodes.push({
      id: t2iId,
      kind: "text2img",
      title: `${label} · 文生图`,
      scriptShotIndex: includeLegacyReferences ? undefined : index,
      x: 920,
      y,
      shotId: shot.id,
      prompt: shot.frame.prompt,
      model: shot.frame.imageModel || defaultImageModel,
      aspectRatio: brief.aspectRatio,
      status: shot.frame.status === "READY" ? "READY" : "IDLE",
    });

    nodes.push({
      id: i2vId,
      kind: "img2vid",
      title: `${label} · 图生视频`,
      scriptShotIndex: includeLegacyReferences ? undefined : index,
      x: 1360,
      y,
      shotId: shot.id,
      prompt: shot.motionPrompt || shot.visualDesc,
      model: shot.videoModel,
      durationSec: shot.durationSec,
      status: shot.videoStatus === "READY" ? "READY" : "IDLE",
      progress: shot.videoProgress ?? 0,
    });

    if (includeLegacyReferences && shot.characterIds.length > 0) {
      edges.push({ id: makeId("edge"), fromNodeId: castNodeId, toNodeId: t2iId });
    }
    if (includeLegacyReferences && (shot.productFeatured || shot.characterIds.length === 0)) {
      edges.push({ id: makeId("edge"), fromNodeId: productNodeId, toNodeId: t2iId });
    }
    edges.push({ id: makeId("edge"), fromNodeId: promptNodeId, toNodeId: t2iId });
    edges.push({ id: makeId("edge"), fromNodeId: t2iId, toNodeId: i2vId });
    edges.push({ id: makeId("edge"), fromNodeId: i2vId, toNodeId: outputNodeId });
  });

  nodes.push({
    id: outputNodeId,
    kind: "output",
    title: "成片合成",
    x: 1800,
    y: midY,
    prompt: "串联已连接的视频镜头、配音字幕与配乐音效",
    model: "三轨合成输出",
    status: shots.length > 0 && shots.every((s) => s.videoStatus === "READY") ? "READY" : "IDLE",
  });

  return { graphNodes: nodes, graphEdges: edges };
}

/**
 * 新建项目默认是完全空白的 TapNow 节点画布（0 节点、0 连线）。
 * 仅当用户从「电商套图结果」显式勾选成图带入 TVC 时，才把对应成图作为文生图节点铺到画布上。
 */
export function createInitialTvcState(
  detail: ProjectDetail,
  preferredOutputIds?: readonly string[],
): ProjectTvcState {
  const product = detail.name.trim() || "本品";
  const brief: TvcBrief = {
    directorPrompt: "",
    platform: "抖音",
    targetDurationSec: 30,
    aspectRatio: "9:16",
    style: "都市剧情",
    storySummary: "",
    visualStyleLock: "自然电影光影，浅景深，柔和胶片质感，商品外观色彩准确还原",
    brandSlogan: `${product}，让日常更从容`,
  };

  const characters: TvcCharacter[] = [
    {
      id: makeId("char"),
      name: "主角",
      wardrobe: "简约现代通勤穿搭，全片保持造型一致",
      voiceProfile: "自然女声",
    },
  ];

  // 从电商套图显式带入图片：仅把带入的图生成对应镜头节点放到画布上
  if (preferredOutputIds && preferredOutputIds.length > 0) {
    const pickedOutputs = preferredOutputIds
      .map((id) => detail.outputs.find((o) => o.id === id))
      .filter((o): o is Output => Boolean(o));
    const defaultImageModel = detail.imageProviderId + "::" + detail.imageModelId;

    const shots: TvcShot[] = pickedOutputs.map((out, index) => {
      const desc = `展示「${product}」画面细节（来自项目成图 #${index + 1}）`;
      return {
        id: makeId("shot"),
        durationSec: 5,
        sceneName: `画面 ${index + 1}`,
        cameraStyle: "中景 · 平稳推进",
        characterIds: [],
        productFeatured: true,
        visualDesc: desc,
        speaker: "旁白",
        dialogue: "",
        subtitleOverlay: "",
        audioCue: "自然环境音",
        frame: {
          sourceKind: "OUTPUT",
          sourceId: out.id,
          label: `项目成图 #${index + 1}`,
          imageModel: defaultImageModel,
          prompt: desc,
          status: "READY",
        },
        videoModel: "",
        locked: false,
        videoStatus: "IDLE",
      };
    });

    const graphNodes: TvcGraphNode[] = [];
    const graphEdges: TvcCanvasEdge[] = [];
    shots.forEach((shot, index) => {
      const y = 96 + index * 206;
      const t2iId = makeId("node");
      const i2vId = makeId("node");
      graphNodes.push({
        id: t2iId,
        kind: "text2img",
        title: `${shotLabel(index)} · 文生图`,
        x: 120,
        y,
        shotId: shot.id,
        prompt: shot.frame.prompt,
        model: shot.frame.imageModel || defaultImageModel,
        aspectRatio: brief.aspectRatio,
        status: "READY",
      });
      graphNodes.push({
        id: i2vId,
        kind: "img2vid",
        title: `${shotLabel(index)} · 图生视频`,
        x: 460,
        y,
        shotId: shot.id,
        prompt: shot.visualDesc,
        model: shot.videoModel,
        durationSec: shot.durationSec,
        status: "IDLE",
        progress: 0,
      });
      graphEdges.push({ id: makeId("edge"), fromNodeId: t2iId, toNodeId: i2vId });
    });

    const cut: TvcVersion = {
      id: makeId("cut"),
      branchId: makeId("branch"),
      name: "版本 A（主推）",
      isMaster: true,
      platform: brief.platform,
      aspectRatio: brief.aspectRatio,
      targetDurationSec: brief.targetDurationSec,
      showSafeZone: true,
      updatedAt: new Date().toISOString(),
      shots,
    };
    return {
      schemaVersion: 3,
      brief,
      characters,
      activeVersionId: cut.id,
      versions: [cut],
      graphNodes,
      graphEdges,
    };
  }

  // 默认空白画布：0 节点、0 连线、0 镜头
  const emptyCut: TvcVersion = {
    id: makeId("cut"),
    branchId: makeId("branch"),
    name: "版本 A（主推）",
    isMaster: true,
    platform: brief.platform,
    aspectRatio: brief.aspectRatio,
    targetDurationSec: brief.targetDurationSec,
    showSafeZone: true,
    updatedAt: new Date().toISOString(),
    shots: [],
  };

  return {
    schemaVersion: 3,
    brief,
    characters,
    activeVersionId: emptyCut.id,
    versions: [emptyCut],
    graphNodes: [],
    graphEdges: [],
  };
}

/** 在自由画布上新增单个节点，并按需自动配对/创建镜头与连线。 */
export function addNodeToTapNowCanvas(
  state: ProjectTvcState,
  detail: ProjectDetail,
  kind: TvcNodeKind,
  position: CanvasPoint,
  linkFromNodeId?: string,
  materialRole: MaterialRole = "scene",
): { nextState: ProjectTvcState; createdNode: TvcGraphNode } {
  const activeVersion =
    state.versions.find((v) => v.id === state.activeVersionId) ?? state.versions[0]!;
  const existingOfKind = state.graphNodes.filter((n) => n.kind === kind).length;
  const defaultImageModel = detail.imageProviderId + "::" + detail.imageModelId;
  const firstAsset = detail.assets.find((a) => a.mimeType.startsWith("image/"));
  const product = detail.name.trim() || "本品";

  let nextShots = activeVersion.shots.slice();
  let createdNode: TvcGraphNode;
  const nextEdges = state.graphEdges.slice();
  const sourceNode = state.graphNodes.find((node) => node.id === linkFromNodeId);
  const inheritedBranchId = sourceNode?.branchId;
  const isSharedMaterialKind = kind === "material" || kind === "product" || kind === "cast";
  const resolvedBranchId = isSharedMaterialKind
    ? undefined
    : kind === "prompt"
      ? (inheritedBranchId ?? makeId("branch"))
      : (inheritedBranchId ?? activeVersion.branchId ?? "branch-main");

  if (kind === "material") {
    const asset = materialRole === "product" ? detail.assets.find((a) => a.mimeType.startsWith("image/")) : undefined;
    const prompts = {
      product: "商品棚拍，清晰展示外观、材质与颜色",
      actor: "自然写实的人物定妆照，五官清晰，服装完整，纯色背景",
      scene: "真实生活场景，电影感自然光，环境细节清晰",
    };
    createdNode = {
      id: makeId("node"), kind, materialRole, title: materialLabels[materialRole],
      x: Math.round(position.x), y: Math.round(position.y),
      prompt: asset ? asset.originalName || product : prompts[materialRole],
      model: defaultImageModel, status: asset ? "READY" : "IDLE",
      reference: asset ? { kind: "asset", id: asset.id } : undefined,
      previewUrl: asset && assetPreviewUrl(asset),
    };
  } else if (kind === "text2img") {
    const newShot = createEmptyShot(nextShots.length, state, detail);
    const part = sourceNode?.script?.shots[0];
    if (part) {
      newShot.visualDesc = part.visual;
      newShot.motionPrompt = part.motion;
      newShot.dialogue = part.dialogue;
      newShot.durationSec = part.seconds;
      newShot.frame.prompt = part.visual;
    }
    nextShots = [...nextShots, newShot];
    const shotIdx = nextShots.length - 1;
    createdNode = {
      id: makeId("node"),
      kind: "text2img",
      title: `${shotLabel(shotIdx)} · 文生图`,
      x: Math.round(position.x),
      y: Math.round(position.y),
      shotId: newShot.id,
      scriptShotIndex: part ? 0 : undefined,
      prompt: newShot.frame.prompt,
      model: newShot.frame.imageModel || defaultImageModel,
      aspectRatio: state.brief.aspectRatio,
      status: "IDLE",
    };
  } else if (kind === "img2vid") {
    // 若是从某个文生图节点点「+ 接图生视频」，且该镜头尚未绑定视频节点，则共享同一 shotId
    const canReuseShot =
      sourceNode?.kind === "text2img" &&
      sourceNode.shotId &&
      !state.graphNodes.some((n) => n.kind === "img2vid" && n.shotId === sourceNode.shotId);

    let boundShotId: string;
    let boundShotIndex: number;
    if (canReuseShot && sourceNode?.shotId) {
      boundShotId = sourceNode.shotId;
      boundShotIndex = Math.max(
        0,
        nextShots.findIndex((s) => s.id === boundShotId),
      );
    } else {
      const newShot = createEmptyShot(nextShots.length, state, detail);
      const part = sourceNode?.script?.shots[0];
      if (part) {
        newShot.motionPrompt = part.motion;
        newShot.durationSec = part.seconds;
        newShot.dialogue = part.dialogue;
      }
      nextShots = [...nextShots, newShot];
      boundShotId = newShot.id;
      boundShotIndex = nextShots.length - 1;
    }

    const targetShot = nextShots[boundShotIndex];
    createdNode = {
      id: makeId("node"),
      kind: "img2vid",
      title: `${shotLabel(boundShotIndex)} · 图生视频`,
      x: Math.round(position.x),
      y: Math.round(position.y),
      shotId: boundShotId,
      scriptShotIndex: sourceNode?.script ? 0 : undefined,
      prompt: targetShot?.motionPrompt || targetShot?.visualDesc || "镜头平稳推进，光影自然流动",
      model: targetShot?.videoModel ?? "",
      durationSec: targetShot?.durationSec ?? 5,
      status: "IDLE",
      progress: 0,
    };
  } else if (kind === "prompt") {
    createdNode = {
      id: makeId("node"),
      kind: "prompt",
      title: existingOfKind === 0 ? "剧本 / 提示词" : `提示词 #${existingOfKind + 1}`,
      x: Math.round(position.x),
      y: Math.round(position.y),
      prompt: `真实都市生活氛围，温暖侧逆光，自然展示「${product}」核心体验`,
      model: detail.reasoningProviderId + "::" + detail.reasoningModelId,
      status: "IDLE",
    };
  } else if (kind === "cast") {
    createdNode = {
      id: makeId("node"),
      kind: "cast",
      title: existingOfKind === 0 ? "演员（模特库）" : `演员 #${existingOfKind + 1}`,
      x: Math.round(position.x),
      y: Math.round(position.y),
      prompt: "关联全局模特库，锁定跨镜头人脸与穿搭",
      model: "模特库参考锁",
      status: state.characters.some((c) => c.modelId) ? "READY" : "IDLE",
    };
  } else if (kind === "product") {
    createdNode = {
      id: makeId("node"),
      kind: "product",
      title: existingOfKind === 0 ? "商品参考图" : `商品参考 #${existingOfKind + 1}`,
      x: Math.round(position.x),
      y: Math.round(position.y),
      prompt: `锁定「${product}」外观、颜色与核心卖点`,
      model: "商品真值锁",
      previewUrl: firstAsset ? assetPreviewUrl(firstAsset) : undefined,
      status: firstAsset ? "READY" : "IDLE",
    };
  } else if (kind === "audio") {
    createdNode = {
      id: makeId("node"),
      kind: "audio",
      title: existingOfKind === 0 ? "配音 / 配乐" : `配音 / 配乐 #${existingOfKind + 1}`,
      x: Math.round(position.x),
      y: Math.round(position.y),
      prompt: "轻快都市节奏配乐，自然人声口播",
      model: AUDIO_MODEL_PRESETS[0],
      status: "IDLE",
    };
  } else {
    createdNode = {
      id: makeId("node"),
      kind: "output",
      title: "成片合成",
      x: Math.round(position.x),
      y: Math.round(position.y),
      prompt: "自动串联画面、配音字幕与音效配乐导出成片",
      model: "三轨合成输出",
      status: "IDLE",
    };
  }

  const createdWithBranch: TvcGraphNode = resolvedBranchId && !createdNode.branchId
    ? { ...createdNode, branchId: resolvedBranchId }
    : createdNode;

  if (linkFromNodeId) {
    nextEdges.push({
      id: makeId("edge"),
      fromNodeId: linkFromNodeId,
      toNodeId: createdWithBranch.id,
    });
  }

  const nextState: ProjectTvcState = {
    ...state,
    graphNodes: [...state.graphNodes, createdWithBranch],
    graphEdges: nextEdges,
    versions: state.versions.map((v) =>
      v.id === activeVersion.id
        ? { ...v, shots: nextShots, updatedAt: new Date().toISOString() }
        : v,
    ),
  };

  return { nextState, createdNode: createdWithBranch };
}

/** 按节点类型列拓扑一键整理画布坐标，适配任意自由搭建的节点组合。 */
export function autoLayoutTapNowNodes(nodes: readonly TvcGraphNode[]): TvcGraphNode[] {
  const colOrder: Record<TvcNodeKind, number> = {
    material: 0,
    prompt: 1,
    cast: 0,
    product: 0,
    text2img: 2,
    img2vid: 3,
    audio: 3,
    output: 4,
  };
  const colX = [44, 484, 924, 1364, 1804];
  const colCounters = [0, 0, 0, 0, 0];

  // 仅对存在节点的列压缩水平间距，避免少量节点时画面偏右
  const presentCols = Array.from(new Set(nodes.map((n) => colOrder[n.kind]))).sort((a, b) => a - b);
  const compactX = new Map<number, number>();
  presentCols.forEach((col, compactIdx) => {
    compactX.set(col, colX[compactIdx] ?? 44 + compactIdx * 440);
  });

  return nodes.map((node) => {
    const col = colOrder[node.kind];
    const row = colCounters[col] ?? 0;
    colCounters[col] = row + 1;
    return {
      ...node,
      x: compactX.get(col) ?? colX[col] ?? 60,
      y: 84 + row * 320,
    };
  });
}

export function cloneTvcAbCut(source: TvcVersion, totalVersions: number): TvcVersion {
  const letter = String.fromCharCode(65 + Math.min(totalVersions, 25));
  return {
    id: makeId("cut"),
    branchId: makeId("branch"),
    name: `版本 ${letter}（对照版）`,
    isMaster: false,
    parentVersionId: source.id,
    draftSource: "HOOK_TEMPLATE",
    platform: source.platform,
    aspectRatio: source.aspectRatio,
    targetDurationSec: source.targetDurationSec,
    archetypeId: source.archetypeId,
    testVariable: "仅替换镜头 1，其余镜头复用主版本",
    showSafeZone: source.showSafeZone,
    updatedAt: new Date().toISOString(),
    shots: source.shots.map((shot, index) => ({
      ...shot,
      id: makeId("shot"),
      locked: index > 0,
      reusedFromShotId: index > 0 ? shot.id : undefined,
      videoUrl: index > 0 ? shot.videoUrl : undefined,
      videoStatus: index > 0 && shot.videoStatus === "READY" ? "READY" : "IDLE",
      videoProgress: index > 0 && shot.videoStatus === "READY" ? 100 : undefined,
    })),
  };
}

/**
 * 兼容旧版 schemaVersion=3 画布：保留全部原节点、连线和镜头，仅为缺少 branchId / revision 的
 * 实体按拓扑补齐稳定标识；共享素材节点（material/product/cast）保持引用而不强行归属单分支。
 */
export function ensureCanvasBranchIds(state: ProjectTvcState): ProjectTvcState {
  const sharedKinds = new Set<TvcNodeKind>(["material", "product", "cast"]);
  const assigned = new Map<string, string>();
  for (const node of state.graphNodes) {
    if (sharedKinds.has(node.kind)) continue;
    if (node.branchId) assigned.set(node.id, node.branchId);
    else if (node.kind === "prompt") assigned.set(node.id, `branch-${node.id}`);
  }
  // 沿有向边向下游传播分支 ID
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of state.graphEdges) {
      const fromBranch = assigned.get(edge.fromNodeId);
      if (!fromBranch) continue;
      const toNode = state.graphNodes.find((n) => n.id === edge.toNodeId);
      if (!toNode || sharedKinds.has(toNode.kind)) continue;
      if (!assigned.has(toNode.id)) {
        assigned.set(toNode.id, fromBranch);
        changed = true;
      }
    }
  }
  const graphNodes = state.graphNodes.map((node) => {
    if (sharedKinds.has(node.kind)) return node;
    const branchId = assigned.get(node.id) ?? node.branchId ?? `branch-${state.activeVersionId}`;
    return node.branchId === branchId ? node : { ...node, branchId };
  });
  const versions = state.versions.map((version) => ({
    ...version,
    branchId: version.branchId ?? `branch-${version.id}`,
    shots: version.shots.map((shot) => ({
      ...shot,
      revision: shot.revision ?? 1,
    })),
  }));
  return { ...state, graphNodes, versions };
}

export function loadProjectTvcState(detail: ProjectDetail): ProjectTvcState {
  try {
    const raw = localStorage.getItem(`${TVC_STORAGE_PREFIX}${detail.id}`);
    if (raw) {
      const parsed = JSON.parse(raw) as ProjectTvcState;
      if (
        parsed?.schemaVersion === 3 &&
        parsed.brief &&
        Array.isArray(parsed.versions) &&
        parsed.versions.length > 0
      ) {
        const hasActive = parsed.versions.some((v) => v.id === parsed.activeVersionId);
        const fallbackImageModel = detail.imageProviderId + "::" + detail.imageModelId;
        const hasAnyMaster = parsed.versions.some((v) => v.isMaster);
        const versionById = new Map(parsed.versions.map((v) => [v.id, v]));
        return ensureCanvasBranchIds({
          ...parsed,
          activeVersionId: hasActive ? parsed.activeVersionId : parsed.versions[0]!.id,
          graphNodes: Array.isArray(parsed.graphNodes) ? parsed.graphNodes : [],
          graphEdges: Array.isArray(parsed.graphEdges) ? parsed.graphEdges : [],
          versions: parsed.versions.map((version, versionIdx) => {
            const parent = version.parentVersionId ? versionById.get(version.parentVersionId) : undefined;
            const isMaster = version.isMaster ?? (!version.parentVersionId && (!hasAnyMaster ? versionIdx === 0 : false));
            return {
              ...version,
              isMaster,
              shots: version.shots.map((shot, shotIdx) => ({
                ...shot,
                revision: shot.revision ?? 1,
                reusedFromShotId:
                  shot.reusedFromShotId ??
                  (shot.locked && parent?.shots[shotIdx] ? parent.shots[shotIdx]!.id : undefined),
                frame: {
                  ...shot.frame,
                  imageModel: shot.frame.imageModel || fallbackImageModel,
                },
              })),
            };
          }),
        });
      }
    }
  } catch {
    // 忽略存储异常并重建初始空白态
  }
  return ensureCanvasBranchIds(createInitialTvcState(detail));
}

export function saveProjectTvcState(projectId: string, state: ProjectTvcState): void {
  try {
    const clean: ProjectTvcState = {
      ...state,
      versions: state.versions.map((version) => ({
        ...version,
        shots: version.shots.map((shot) => ({
          ...shot,
          frame:
            shot.frame.sourceKind === "LOCAL_UPLOAD"
              ? { ...shot.frame, localUrl: undefined }
              : shot.frame,
        })),
      })),
    };
    localStorage.setItem(`${TVC_STORAGE_PREFIX}${projectId}`, JSON.stringify(clean));
  } catch {
    // 忽略存储禁用
  }
}

export function totalTvcDuration(shots: readonly TvcShot[]): number {
  return shots.reduce((sum, shot) => sum + shot.durationSec, 0);
}

export function checkTvcCompliance(
  version: TvcVersion,
  detail: ProjectDetail,
): TvcComplianceIssue[] {
  const issues: TvcComplianceIssue[] = [];
  const prohibited = (detail.prohibitedClaims ?? []).map((item) => item.trim()).filter(Boolean);
  const verifiedText = (detail.verifiedFacts ?? []).join(" ");

  version.shots.forEach((shot, index) => {
    const text = `${shot.visualDesc} ${shot.dialogue} ${shot.subtitleOverlay}`;
    for (const claim of prohibited) {
      if (text.includes(claim)) {
        issues.push({
          id: `${shot.id}-prohibited-${claim}`,
          shotId: shot.id,
          shotIndex: index,
          severity: "error",
          message: `${shotLabel(index)} 命中禁用声明「${claim}」`,
        });
      }
    }
    for (const pattern of RISKY_PATTERNS) {
      const match = text.match(pattern);
      if (match && !verifiedText.includes(match[0])) {
        issues.push({
          id: `${shot.id}-risk-${match[0]}`,
          shotId: shot.id,
          shotIndex: index,
          severity: "warning",
          message: `${shotLabel(index)} 出现未核实表述「${match[0]}」`,
        });
        break;
      }
    }
  });

  return issues;
}

export function aiSmartCastFromModels(
  models: readonly EcomModel[],
  currentCharacters: readonly TvcCharacter[],
  brief: TvcBrief,
): TvcCharacter[] {
  if (models.length === 0) return [...currentCharacters];
  const sorted = [...models].sort((a, b) => {
    const scoreA = (a.hasReferenceFace ? 4 : 0) + (a.selectedPortrait?.url ? 2 : 0) + a.portraitCount;
    const scoreB = (b.hasReferenceFace ? 4 : 0) + (b.selectedPortrait?.url ? 2 : 0) + b.portraitCount;
    return scoreB - scoreA;
  });
  const top = sorted[0]!;
  const cast = characterFromEcomModel(top);
  return [
    {
      ...cast,
      wardrobe:
        brief.style === "电影质感"
          ? "极简高级大衣，利落廓形，全片服饰一致"
          : brief.style === "温暖生活"
            ? "柔和针织日常穿搭，自然松弛"
            : "干练简约都市穿搭，全片保持一致",
    },
  ];
}

/** AI 一键生成整套 TapNow TVC 节点工作流：自动搭建剧情大纲、演员、商品参考、逐镜文生图/图生视频与成片合成。 */
export function aiPlanFullTvc(
  detail: ProjectDetail,
  currentState: ProjectTvcState,
  directorPrompt: string,
  models: readonly EcomModel[],
  templateId?: string,
): ProjectTvcState {
  const product = detail.name.trim() || "本品";
  const promptText =
    directorPrompt.trim() || currentState.brief.directorPrompt || `拍一条 30 秒${product}剧情 TVC`;
  const template = templateId
    ? TVC_TEMPLATE_PRESETS.find((item) => item.id === templateId)
    : undefined;

  const style: TvcStyle =
    template?.style ??
    (/幽默|搞笑|喜剧|反转/.test(promptText)
      ? "轻喜剧反转"
      : /温暖|治愈|居家|生活/.test(promptText)
        ? "温暖生活"
        : /大片|电影|高级|质感/.test(promptText)
          ? "电影质感"
          : /纪实|真实|测评/.test(promptText)
            ? "真实纪实"
            : currentState.brief.style);

  const targetDurationSec: TvcDuration =
    template?.durationSec ??
    (/15\s*秒|15s/i.test(promptText)
      ? 15
      : /60\s*秒|60s/i.test(promptText)
        ? 60
        : currentState.brief.targetDurationSec);

  const aspectRatio: TvcAspectRatio =
    template?.aspectRatio ??
    (/16:9|横屏/.test(promptText) ? "16:9" : currentState.brief.aspectRatio);

  const brief: TvcBrief = {
    ...currentState.brief,
    directorPrompt: promptText,
    templateId: template?.id ?? currentState.brief.templateId,
    style,
    targetDurationSec,
    aspectRatio,
    storySummary: `AI 按「${promptText}」规划：用 ${targetDurationSec} 秒轻量剧情展现「${product}」核心体验。`,
    visualStyleLock:
      style === "电影质感"
        ? "宽银幕电影光影，高对比微距质感，商品色彩精准"
        : style === "温暖生活"
          ? "柔和暖色调自然光，轻松空气感，画面干净真实"
          : "电影级自然光影，浅景深，人物与商品跨镜保持一致",
    brandSlogan: `${product} · 让好体验自然发生`,
  };

  const characters =
    models.length > 0
      ? aiSmartCastFromModels(models, currentState.characters, brief)
      : currentState.characters;

  const shots = buildUniversalShots(detail, brief, characters);
  const { graphNodes, graphEdges } = buildTapNowGraphForShots(shots, brief, detail);
  const activeVersion =
    currentState.versions.find((v) => v.id === currentState.activeVersionId) ??
    currentState.versions[0]!;

  return {
    ...currentState,
    canvasClearedByUser: false,
    brief,
    characters,
    graphNodes,
    graphEdges,
    versions: currentState.versions.map((v) =>
      v.id === activeVersion.id
        ? {
            ...v,
            name: template ? template.name : v.name,
            updatedAt: new Date().toISOString(),
            shots,
          }
        : v,
    ),
  };
}

export function aiRewriteShotsByInstruction(
  state: ProjectTvcState,
  version: TvcVersion,
  instruction: string,
  detail: ProjectDetail,
): TvcVersion {
  const note = instruction.trim();
  if (!note) return version;
  const facts = (detail.verifiedFacts ?? []).map((item) => item.trim()).filter(Boolean);
  const heroFact = facts[0] || detail.name;
  const isHumor = /幽默|搞笑|反差|喜剧/.test(note);
  const isFast = /节奏|紧凑|精简|简短/.test(note);

  const nextShots = version.shots.map((shot, index) => {
    if (shot.locked) return shot;
    let dialogue = shot.dialogue;
    let visualDesc = shot.visualDesc;
    let durationSec = shot.durationSec;

    if (index === 0 && isHumor) {
      dialogue = `每天和旧${detail.name}较劲？换个顺手的轻松多了。`;
      visualDesc = `${shot.visualDesc}（AI 调整：加入轻喜剧表情反差）`;
    } else if (index === 1) {
      dialogue = `${heroFact}，关键细节一次看清。`;
    } else if (isFast && dialogue.length > 16) {
      dialogue = `${dialogue.slice(0, 14)}。`;
      durationSec = Math.max(2, shot.durationSec - 1);
    }

    const updated = { ...shot, dialogue, visualDesc, durationSec };
    return {
      ...updated,
      frame: {
        ...shot.frame,
        prompt: compileShotPrompt(updated, state.brief, state.characters, detail),
      },
    };
  });

  return {
    ...version,
    updatedAt: new Date().toISOString(),
    shots: nextShots,
  };
}

export function aiRedesignSingleShot(
  shot: TvcShot,
  instruction: string,
  state: ProjectTvcState,
  detail: ProjectDetail,
): TvcShot {
  const note = instruction.trim();
  const cameraStyle: CameraStyle = /特写|微距/.test(note)
    ? "特写 · 细节聚焦"
    : /全景|远景/.test(note)
      ? "全景 · 环境交代"
      : /手持|紧张|跟拍/.test(note)
        ? "手持 · 临场跟拍"
        : /近景|表情/.test(note)
          ? "近景 · 人物表情"
          : shot.cameraStyle;

  const visualDesc = note
    ? `${shot.visualDesc.split("｜AI 调整：")[0]}｜AI 调整：${note}`
    : shot.visualDesc;

  const updated = { ...shot, cameraStyle, visualDesc };
  return {
    ...updated,
    frame: {
      ...shot.frame,
      prompt: compileShotPrompt(updated, state.brief, state.characters, detail),
    },
    videoStatus: "IDLE",
    videoProgress: 0,
  };
}

export function aiFixComplianceIssues(
  version: TvcVersion,
  detail: ProjectDetail,
): { version: TvcVersion; fixedCount: number } {
  const prohibited = (detail.prohibitedClaims ?? []).map((item) => item.trim()).filter(Boolean);
  const safeReplacement = detail.verifiedFacts?.[0]?.trim() || "真实好用体验";
  let fixedCount = 0;

  const sanitize = (input: string): string => {
    let out = input;
    for (const claim of prohibited) {
      if (out.includes(claim)) {
        out = out.split(claim).join(safeReplacement);
        fixedCount += 1;
      }
    }
    for (const pattern of RISKY_PATTERNS) {
      if (pattern.test(out)) {
        out = out.replace(pattern, safeReplacement);
        fixedCount += 1;
      }
    }
    return out;
  };

  return {
    fixedCount,
    version: {
      ...version,
      updatedAt: new Date().toISOString(),
      shots: version.shots.map((shot) => ({
        ...shot,
        visualDesc: sanitize(shot.visualDesc),
        dialogue: sanitize(shot.dialogue),
        subtitleOverlay: sanitize(shot.subtitleOverlay),
      })),
    },
  };
}

export function createEmptyShot(
  index: number,
  state: ProjectTvcState,
  detail: ProjectDetail,
): TvcShot {
  const lead = state.characters[0];
  const draft = {
    sceneName: `画面 ${index + 1}`,
    cameraStyle: "中景 · 平稳推进" as CameraStyle,
    visualDesc: `展示「${detail.name}」的使用画面`,
    characterIds: lead ? [lead.id] : [],
    productFeatured: true,
  };
  return {
    id: makeId("shot"),
    durationSec: 5,
    ...draft,
    speaker: lead?.name ?? "旁白",
    dialogue: "",
    subtitleOverlay: "",
    audioCue: "自然环境音",
    frame: {
      sourceKind: "NONE",
      label: `${shotLabel(index)} 待生成`,
      imageModel: detail.imageProviderId + "::" + detail.imageModelId,
      prompt: compileShotPrompt(draft, state.brief, state.characters, detail),
      status: "EMPTY",
    },
    videoModel: "",
    locked: false,
    videoStatus: "IDLE",
  };
}

export function buildTvcSrt(version: TvcVersion): string {
  let cursor = 0;
  const blocks: string[] = [];
  const fmt = (sec: number) => {
    const msTotal = Math.round(sec * 1000);
    const h = String(Math.floor(msTotal / 3600000)).padStart(2, "0");
    const m = String(Math.floor((msTotal % 3600000) / 60000)).padStart(2, "0");
    const s = String(Math.floor((msTotal % 60000) / 1000)).padStart(2, "0");
    const ms = String(msTotal % 1000).padStart(3, "0");
    return `${h}:${m}:${s},${ms}`;
  };

  version.shots.forEach((shot, index) => {
    const start = cursor;
    const end = cursor + shot.durationSec;
    cursor = end;
    const text = (shot.dialogue || shot.subtitleOverlay).trim();
    if (!text) return;
    const prefix =
      shot.speaker && shot.speaker !== "旁白" && shot.speaker !== "无" ? `[${shot.speaker}] ` : "";
    blocks.push(`${index + 1}\n${fmt(start)} --> ${fmt(end)}\n${prefix}${text}`);
  });

  return blocks.join("\n\n") + (blocks.length > 0 ? "\n" : "");
}

export function buildTvcProductionManifest(
  state: ProjectTvcState,
  version: TvcVersion,
  detail: ProjectDetail,
) {
  let cursor = 0;
  return {
    schemaVersion: 3,
    pipelineType: "TAPNOW_LITE_TVC",
    exportedAt: new Date().toISOString(),
    project: {
      id: detail.id,
      name: detail.name,
      verifiedFacts: detail.verifiedFacts ?? [],
      prohibitedClaims: detail.prohibitedClaims ?? [],
    },
    brief: state.brief,
    cast: state.characters.map((c) => ({
      id: c.id,
      name: c.name,
      linkedModelId: c.modelId ?? null,
      wardrobe: c.wardrobe,
      voiceProfile: c.voiceProfile,
    })),
    version: {
      id: version.id,
      name: version.name,
      parentVersionId: version.parentVersionId ?? null,
      testVariable: version.testVariable ?? null,
      totalDurationSec: totalTvcDuration(version.shots),
    },
    shots: version.shots.map((shot, index) => {
      const startSec = cursor;
      const endSec = cursor + shot.durationSec;
      cursor = endSec;
      return {
        label: shotLabel(index),
        startSec,
        endSec,
        durationSec: shot.durationSec,
        sceneName: shot.sceneName,
        cameraStyle: shot.cameraStyle,
        productFeatured: shot.productFeatured,
        visualDesc: shot.visualDesc,
        speaker: shot.speaker,
        dialogue: shot.dialogue,
        subtitleOverlay: shot.subtitleOverlay,
        audioCue: shot.audioCue,
        frame: {
          sourceKind: shot.frame.sourceKind,
          sourceId: shot.frame.sourceId ?? null,
          imageModel: shot.frame.imageModel ?? "",
          prompt: shot.frame.prompt,
        },
        videoModel: shot.videoModel,
        reusedFromParent: Boolean(shot.locked),
        videoStatus: shot.videoStatus,
      };
    }),
    graph: {
      nodes: state.graphNodes.map((n) => ({
        id: n.id,
        kind: n.kind,
        title: n.title,
        x: n.x,
        y: n.y,
        shotId: n.shotId ?? null,
        model: n.model,
        prompt: n.prompt,
        status: n.status,
      })),
      edges: state.graphEdges,
    },
  };
}
