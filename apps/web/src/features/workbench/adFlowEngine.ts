import { MAX_CANVAS_NODE_REFERENCES } from "@ecomgen/contracts";

import type { Output, ProjectDetail } from "../../api/adapters/projectDetail";
import type { EcomModel } from "../../api/hooks/useModels";
import { assetPreviewUrl, outputPreviewUrl } from "../../lib/assetUrl";
import {
  aiSmartCastFromModels,
  compileShotPrompt,
  ensureCanvasBranchIds,
  makeWorkbenchId,
  resolveFrameUrl,
  shotLabel,
  versionSpecs,
  type AdArchetypeId,
  type CameraStyle,
  type DraftSource,
  type HookStyleId,
  type PreferredModels,
  type ProductRef,
  type ProjectTvcState,
  type TvcAspectRatio,
  type TvcBrief,
  type TvcCanvasEdge,
  type TvcCharacter,
  type TvcDuration,
  type TvcFrameSlot,
  type TvcGraphNode,
  type TvcPlatform,
  type TvcShot,
  type TvcStyle,
  type TvcVersion,
} from "./tvcStore";

export interface AdArchetypeSpec {
  id: AdArchetypeId;
  name: string;
  tagline: string;
  useCase: string;
  defaultPlatform: TvcPlatform;
  defaultAspectRatio: TvcAspectRatio;
  defaultDurationSec: TvcDuration;
  defaultStyle: TvcStyle;
  promptHint: string;
  scriptGuidance: string;
}

export const AD_ARCHETYPES: readonly AdArchetypeSpec[] = [
  {
    id: "pain-reversal",
    name: "痛点反转带货",
    tagline: "前 3 秒痛点反差 · 高点击转化",
    useCase: "抖音/快手信息流爆款投流",
    defaultPlatform: "抖音",
    defaultAspectRatio: "9:16",
    defaultDurationSec: 15,
    defaultStyle: "轻喜剧反转",
    promptHint: "例如：通勤太吵听不清播客，戴上白色耳机轻触即播，突出便捷与颜值",
    scriptGuidance: "结构：开场强痛点反差钩子 → 商品登场化解痛点 → 核心卖点细节实证 → 实用收益与行动号召",
  },
  {
    id: "feature-proof",
    name: "卖点实测对比",
    tagline: "结果前置 · 直观实测建立信任",
    useCase: "3C 数码、小家电、功能日百转化",
    defaultPlatform: "抖音",
    defaultAspectRatio: "9:16",
    defaultDurationSec: 15,
    defaultStyle: "真实纪实",
    promptHint: "例如：近景直观演示操作手感、外观材质与核心功能对比",
    scriptGuidance: "结构：结果前置直观开场 → 关键卖点场景实测 → 工艺与细节微距 → 结论复述与引导",
  },
  {
    id: "ugc-oral",
    name: "达人口播种草",
    tagline: "真人第一视角 · 降低广告感",
    useCase: "小红书/抖音日常种草与复购拉新",
    defaultPlatform: "小红书",
    defaultAspectRatio: "9:16",
    defaultDurationSec: 30,
    defaultStyle: "温暖生活",
    promptHint: "例如：真人自然分享一周真实使用感受，顺手展示商品细节",
    scriptGuidance: "结构：真人直视镜头强提问 → 日常真实场景上手演示 → 细节近景特写 → 口播总结与引导点击",
  },
  {
    id: "scene-drama",
    name: "场景生活剧情",
    tagline: "轻量反转短剧 · 拉高完播率",
    useCase: "抖音/视频号软植入与品牌心智",
    defaultPlatform: "视频号 / 全平台",
    defaultAspectRatio: "9:16",
    defaultDurationSec: 30,
    defaultStyle: "都市剧情",
    promptHint: "例如：职场/通勤/居家轻量冲突剧情，自然带出商品解决问题",
    scriptGuidance: "结构：生活冲突切入 → 情绪转折与商品登场 → 沉浸使用高光 → 品牌态度定格落版",
  },
  {
    id: "product-film",
    name: "商品质感大片",
    tagline: "光影微距美学 · 提升客单与品牌感",
    useCase: "详情页主图视频、新品发布与品牌宣发",
    defaultPlatform: "抖音",
    defaultAspectRatio: "1:1",
    defaultDurationSec: 15,
    defaultStyle: "电影质感",
    promptHint: "例如：极简棚拍光影与微距质感推镜，凸显外观工艺与材质细节",
    scriptGuidance: "结构：极简光影轮廓揭示 → 材质工艺微距推镜 → 场景氛围定格 → 品牌口号收尾",
  },
  {
    id: "promo-convert",
    name: "大促强转化",
    tagline: "快节奏亮卖点 · 直播间与节点引流",
    useCase: "618 / 双 11 / 节庆大促放量测投",
    defaultPlatform: "抖音",
    defaultAspectRatio: "9:16",
    defaultDurationSec: 15,
    defaultStyle: "轻喜剧反转",
    promptHint: "例如：开场直给核心卖点与高频多场景展示，强化下单理由（避开禁用极限词）",
    scriptGuidance: "结构：强视觉亮牌开场 → 多场景高频切镜展示 → 核心优势背书 → 强行动号召收口",
  },
  {
    id: "custom-brief",
    name: "自定义自由简报",
    tagline: "按你的任意创意脚本自由定制",
    useCase: "特殊题材、跨品类或自定义结构广告",
    defaultPlatform: "抖音",
    defaultAspectRatio: "9:16",
    defaultDurationSec: 15,
    defaultStyle: "都市剧情",
    promptHint: "自由描述想要的广告画面、受众人群、情绪节奏和必须展示的商品细节",
    scriptGuidance: "严格按用户创意简报拆分为清晰可执行分镜，单镜时长保持在 4–15 秒",
  },
];

export interface HookStyleSpec {
  id: HookStyleId;
  name: string;
  tagline: string;
  badge: string;
}

export const HOOK_STYLE_PRESETS: readonly HookStyleSpec[] = [
  {
    id: "pain-question",
    name: "痛点反问 Hook",
    tagline: "用受众高频痛点提问抓住前 3 秒",
    badge: "痛点反问",
  },
  {
    id: "visual-contrast",
    name: "视觉反差 Hook",
    tagline: "旧体验与使用商品后的瞬间反差",
    badge: "视觉反差",
  },
  {
    id: "result-first",
    name: "结果前置 Hook",
    tagline: "第 1 秒直给商品高质感特写与核实卖点",
    badge: "结果前置",
  },
  {
    id: "benefit-direct",
    name: "利益点直给 Hook",
    tagline: "直接讲清场景实用价值与省心体验",
    badge: "利益直给",
  },
];

export function getAdArchetype(id?: AdArchetypeId): AdArchetypeSpec {
  return AD_ARCHETYPES.find((item) => item.id === id) ?? AD_ARCHETYPES[0]!;
}

export function getHookStyleSpec(id?: HookStyleId): HookStyleSpec {
  return HOOK_STYLE_PRESETS.find((item) => item.id === id) ?? HOOK_STYLE_PRESETS[0]!;
}

/**
 * 严格对齐后端单节点 MAX_CANVAS_NODE_REFERENCES = 6 硬上限：
 * 若已绑定带图模特（定妆照/参考人脸占 1 个图位），商品图上限自动收紧为 5 张。
 */
export function enforceReferenceCap(
  productRefs: readonly ProductRef[],
  hasActorImageRef: boolean,
): { refs: ProductRef[]; trimmed: boolean; maxProductRefs: number } {
  const maxProductRefs = Math.max(1, MAX_CANVAS_NODE_REFERENCES - (hasActorImageRef ? 1 : 0));
  const unique: ProductRef[] = [];
  const seen = new Set<string>();
  for (const ref of productRefs) {
    const key = `${ref.kind}:${ref.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(ref);
  }
  const trimmed = unique.length > maxProductRefs;
  return {
    refs: unique.slice(0, maxProductRefs),
    trimmed,
    maxProductRefs,
  };
}

export function resolveMasterVersion(state: ProjectTvcState, versionId?: string): TvcVersion {
  const target =
    state.versions.find((v) => v.id === (versionId ?? state.activeVersionId)) ??
    state.versions[0]!;
  if (target.isMaster || !target.parentVersionId) return target;
  return state.versions.find((v) => v.id === target.parentVersionId) ?? target;
}

/**
 * 将主版本镜头的画面、视频和文案变更自动同步到所有通过 reusedFromShotId 锁定的子变体镜头；
 * 若主版本某镜头被删除，则自动解绑对应子变体镜头（保留原快照，不删除子镜头）。
 */
export function syncMasterBodyToLockedVariants(state: ProjectTvcState): ProjectTvcState {
  const versionMap = new Map(state.versions.map((v) => [v.id, v]));
  let anyChanged = false;

  const nextVersions = state.versions.map((version) => {
    if (!version.parentVersionId) return version;
    const master = versionMap.get(version.parentVersionId);
    if (!master) return version;
    const masterShotById = new Map(master.shots.map((s) => [s.id, s]));
    let versionChanged = false;

    const nextShots = version.shots.map((shot) => {
      if (!shot.reusedFromShotId) return shot;
      const masterShot = masterShotById.get(shot.reusedFromShotId);
      if (!masterShot) {
        // 主版对应镜头已被删除 -> 自动解绑但保留子变体自身快照
        versionChanged = true;
        return {
          ...shot,
          locked: false,
          reusedFromShotId: undefined,
        };
      }
      if (!shot.locked) return shot;

      const synced: TvcShot = {
        ...shot,
        revision: Math.max(shot.revision ?? 1, masterShot.revision ?? 1),
        durationSec: masterShot.durationSec,
        sceneName: masterShot.sceneName,
        cameraStyle: masterShot.cameraStyle,
        characterIds: [...masterShot.characterIds],
        productFeatured: masterShot.productFeatured,
        visualDesc: masterShot.visualDesc,
        speaker: masterShot.speaker,
        dialogue: masterShot.dialogue,
        subtitleOverlay: masterShot.subtitleOverlay,
        audioCue: masterShot.audioCue,
        motionPrompt: masterShot.motionPrompt,
        frame: { ...masterShot.frame },
        videoModel: masterShot.videoModel,
        videoUrl: masterShot.videoUrl,
        videoStatus: masterShot.videoStatus,
        videoProgress: masterShot.videoProgress,
        evidenceIds: masterShot.evidenceIds ? [...masterShot.evidenceIds] : undefined,
        reviewRequired: masterShot.reviewRequired,
        staleVideo: masterShot.staleVideo,
      };
      if (JSON.stringify(synced) !== JSON.stringify(shot)) {
        versionChanged = true;
        return synced;
      }
      return shot;
    });

    if (!versionChanged) return version;
    anyChanged = true;
    return {
      ...version,
      updatedAt: new Date().toISOString(),
      shots: nextShots,
    };
  });

  return anyChanged ? { ...state, versions: nextVersions } : state;
}

/** 覆盖主版时，把旧主版派生出的 Hook 子变体解绑为独立历史版本，避免丢失原稿或错位绑定。 */
export function detachMasterChildren(versions: readonly TvcVersion[], masterId: string): TvcVersion[] {
  return versions.map((version) => {
    if (version.parentVersionId !== masterId) return version;
    return {
      ...version,
      parentVersionId: undefined,
      isMaster: true,
      testVariable: version.testVariable ? `${version.testVariable}（已独立保留）` : "独立历史版本",
      shots: version.shots.map((shot) => ({
        ...shot,
        locked: false,
        reusedFromShotId: undefined,
      })),
    };
  });
}

function durationSlotsFor(targetDurationSec: TvcDuration): number[] {
  if (targetDurationSec === 15) return [4, 5, 6];
  if (targetDurationSec === 60) return [8, 10, 10, 10, 12, 10];
  return [6, 8, 8, 8];
}

function sanitizeBriefText(text: string, detail: ProjectDetail): string {
  let out = text.trim();
  const safe = detail.verifiedFacts?.[0]?.trim() || "真实好用体验";
  for (const claim of detail.prohibitedClaims ?? []) {
    const c = claim.trim();
    if (c && out.includes(c)) {
      out = out.split(c).join(safe);
    }
  }
  return out;
}

function pickInitialFrameForShot(
  shotIndex: number,
  productFeatured: boolean,
  hasCast: boolean,
  selectedProductRefs: readonly ProductRef[],
  detail: ProjectDetail,
  lead?: TvcCharacter,
): Omit<TvcFrameSlot, "prompt" | "imageModel"> {
  if (productFeatured && selectedProductRefs.length > 0) {
    const picked = selectedProductRefs[shotIndex % selectedProductRefs.length]!;
    if (picked.kind === "output") {
      const out = detail.outputs.find((o: Output) => o.id === picked.id);
      if (out) {
        return { sourceKind: "OUTPUT", sourceId: out.id, label: `已选成图 #${shotIndex + 1}`, status: "READY" };
      }
    } else {
      const asset = detail.assets.find((a) => a.id === picked.id);
      if (asset) {
        return { sourceKind: "ASSET", sourceId: asset.id, label: asset.originalName || "商品参考图", status: "READY" };
      }
    }
  }
  if (hasCast && lead?.portraitUrl) {
    return {
      sourceKind: "MODEL_PORTRAIT",
      sourceId: lead.modelId || lead.id,
      label: `演员 · ${lead.name}`,
      status: "READY",
    };
  }
  const fallbackOutput = detail.outputs[shotIndex % Math.max(detail.outputs.length, 1)];
  if (productFeatured && fallbackOutput) {
    return { sourceKind: "OUTPUT", sourceId: fallbackOutput.id, label: `项目成图 #${shotIndex + 1}`, status: "READY" };
  }
  const firstAsset = detail.assets.find((a) => !a.mimeType.startsWith("video/"));
  if (productFeatured && firstAsset) {
    return { sourceKind: "ASSET", sourceId: firstAsset.id, label: firstAsset.originalName || "商品原图", status: "READY" };
  }
  return { sourceKind: "NONE", label: "待生成首帧", status: "EMPTY" };
}

interface ArchetypeBeat {
  sceneName: string;
  cameraStyle: CameraStyle;
  hasCast: boolean;
  productFeatured: boolean;
  visualDesc: string;
  motionPrompt: string;
  speaker: string;
  dialogue: string;
  subtitleOverlay: string;
  audioCue: string;
}

function buildArchetypeBeats(
  archetypeId: AdArchetypeId,
  slotCount: number,
  product: string,
  fact1: string,
  fact2: string,
  promptNote: string,
  leadName: string,
  hasActor: boolean,
  slogan: string,
): ArchetypeBeat[] {
  const speaker = hasActor ? leadName : "旁白";
  const focus = promptNote || fact1;

  const baseFour: Record<AdArchetypeId, ArchetypeBeat[]> = {
    "pain-reversal": [
      {
        sceneName: "高频痛点开场",
        cameraStyle: "近景 · 人物表情",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `${hasActor ? `${leadName}在忙碌场景中面露困扰` : "日常困扰画面切入"}，紧接着「${product}」入画化解痛点（聚焦：${focus}）`,
        motionPrompt: "手持微抖快推进至商品入画，节奏利落",
        speaker,
        dialogue: `每次遇到这种麻烦都很抓狂？试试「${product}」。`,
        subtitleOverlay: `换上${product}，顺手多了`,
        audioCue: "短促反差音效 + 轻快鼓点切入",
      },
      {
        sceneName: "核心卖点实证",
        cameraStyle: "特写 · 细节聚焦",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `近距特写「${product}」核心外观与上手操作，清晰呈现「${fact1}」`,
        motionPrompt: "平稳微距推镜，突出材质与交互细节",
        speaker: "旁白",
        dialogue: `${fact1}，一眼看清关键细节。`,
        subtitleOverlay: fact1,
        audioCue: "清脆上手交互音效 + 节奏推进",
      },
      {
        sceneName: "反转体验高潮",
        cameraStyle: "中景 · 平稳推进",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `${hasActor ? `${leadName}松弛微笑使用` : "真实使用场景展示"}「${product}」，呈现「${fact2}」带来的顺畅体验`,
        motionPrompt: "顺滑中景横移，光线温暖通透",
        speaker,
        dialogue: `${fact2}，日常用起来确实省心。`,
        subtitleOverlay: fact2,
        audioCue: "欢快轻电子节奏上扬",
      },
      {
        sceneName: "行动号召落版",
        cameraStyle: "固定 · 定格落版",
        hasCast: false,
        productFeatured: true,
        visualDesc: `「${product}」完整定格，干净留白突出核心卖点与引导信息`,
        motionPrompt: "柔和微推定格，光晕轻扫",
        speaker: "旁白",
        dialogue: `${slogan}，点击下方了解详情。`,
        subtitleOverlay: `${product} · 点击了解`,
        audioCue: "音乐干脆收尾 + 提示音",
      },
    ],
    "feature-proof": [
      {
        sceneName: "结果前置实测",
        cameraStyle: "特写 · 细节聚焦",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `开场直给「${product}」关键卖点实测画面，聚焦「${fact1}」（${focus}）`,
        motionPrompt: "微距直推，焦点利落落在商品主体",
        speaker: "旁白",
        dialogue: `直接看实测：「${product}」的${fact1}有多直观？`,
        subtitleOverlay: `实测：${fact1}`,
        audioCue: "利落科技感节奏开场",
      },
      {
        sceneName: "场景对比验证",
        cameraStyle: "中景 · 平稳推进",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `真实日常桌面/场景直观演示「${product}」使用过程，突出「${fact2}」`,
        motionPrompt: "平稳中景跟拍操作动作",
        speaker,
        dialogue: `上手对比一下，${fact2}用起来就是顺手。`,
        subtitleOverlay: fact2,
        audioCue: "真实操作音 + 轻快底鼓",
      },
      {
        sceneName: "工艺微距细看",
        cameraStyle: "特写 · 细节聚焦",
        hasCast: false,
        productFeatured: true,
        visualDesc: `多角度微距细看「${product}」做工、配色与外观细节，颜色忠实还原`,
        motionPrompt: "缓慢环绕微距移动，高光自然流转",
        speaker: "旁白",
        dialogue: `近看外观和做工，细节同样扎实。`,
        subtitleOverlay: "细节做工看得见",
        audioCue: "柔和环境氛围音",
      },
      {
        sceneName: "实测结论收口",
        cameraStyle: "固定 · 定格落版",
        hasCast: false,
        productFeatured: true,
        visualDesc: `「${product}」与核心核实卖点同框定格，信息清晰易读`,
        motionPrompt: "稳定定格轻微景深过渡",
        speaker: "旁白",
        dialogue: `${fact1}，看重实用体验的可以直接入手。`,
        subtitleOverlay: `${product} · ${fact1}`,
        audioCue: "干净节奏收束",
      },
    ],
    "ugc-oral": [
      {
        sceneName: "真人直视开场",
        cameraStyle: "近景 · 人物表情",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `${hasActor ? `${leadName}自然手持「${product}」面向镜头聊天` : `第一视角手持展示「${product}」`}，亲切引入「${focus}」`,
        motionPrompt: "自然轻手持镜头，真实生活感",
        speaker,
        dialogue: `最近被问爆的「${product}」，真实用了一周来聊聊值不值。`,
        subtitleOverlay: "真实用了一周聊聊感受",
        audioCue: "自然人声口播 + 轻量温暖吉他",
      },
      {
        sceneName: "日常上手体验",
        cameraStyle: "中景 · 平稳推进",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `真实居家或通勤环境自然演示「${product}」的「${fact1}」`,
        motionPrompt: "跟随手部动作柔和移动",
        speaker,
        dialogue: `最打动我的是${fact1}，出门带它特别顺手。`,
        subtitleOverlay: fact1,
        audioCue: "清脆日常环境音 + 柔和配乐",
      },
      {
        sceneName: "近景细节种草",
        cameraStyle: "特写 · 细节聚焦",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `近距离展示「${product}」上手颜值与「${fact2}」`,
        motionPrompt: "自然近景特写轻晃",
        speaker,
        dialogue: `细节也很耐看，${fact2}，日常搭配不挑风格。`,
        subtitleOverlay: fact2,
        audioCue: "轻松明快旋律持续",
      },
      {
        sceneName: "真诚总结引导",
        cameraStyle: "近景 · 人物表情",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `${hasActor ? `${leadName}微笑展示「${product}」` : `「${product}」特写定格`}，自然引导点击查看`,
        motionPrompt: "平稳缓推定格",
        speaker,
        dialogue: `如果你也在找同类好物，同款放在下面可以看看。`,
        subtitleOverlay: `同款「${product}」在下方`,
        audioCue: "温暖配乐自然渐弱",
      },
    ],
    "scene-drama": [
      {
        sceneName: "都市生活起承",
        cameraStyle: "全景 · 环境交代",
        hasCast: hasActor,
        productFeatured: false,
        visualDesc: `${hasActor ? `${leadName}在都市通勤或生活场景中遇到节奏小插曲` : "快节奏都市生活环境切入"}，自然铺垫「${focus}」`,
        motionPrompt: "电影感平稳跟拍推进",
        speaker,
        dialogue: `每天都在赶时间，总想给自己留一点从容。`,
        subtitleOverlay: "给忙碌日常一点从容",
        audioCue: "城市氛围声 + 电影感钢琴渐入",
      },
      {
        sceneName: "情绪转折切入",
        cameraStyle: "特写 · 细节聚焦",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `画面切换至「${product}」上手特写，以「${fact1}」瞬间扭转状态`,
        motionPrompt: "细腻推镜聚焦商品与手部交互",
        speaker: "旁白",
        dialogue: `${fact1}，把节奏重新交回自己手里。`,
        subtitleOverlay: fact1,
        audioCue: "清脆交互音 + 弦乐铺垫",
      },
      {
        sceneName: "沉浸体验高光",
        cameraStyle: "中景 · 平稳推进",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `柔光下呈现使用「${product}」的沉浸片刻，呼应「${fact2}」`,
        motionPrompt: "浅景深缓缓横移，光斑流动",
        speaker,
        dialogue: `${fact2}，顺手的体验让一整天都轻松起来。`,
        subtitleOverlay: fact2,
        audioCue: "温暖弦乐情绪上扬",
      },
      {
        sceneName: "品牌态度落版",
        cameraStyle: "固定 · 定格落版",
        hasCast: false,
        productFeatured: true,
        visualDesc: `「${product}」置于洁净光影台面，定格呈现品牌主张`,
        motionPrompt: "极缓推镜定格",
        speaker: "旁白",
        dialogue: slogan,
        subtitleOverlay: slogan,
        audioCue: "音乐余韵收尾",
      },
    ],
    "product-film": [
      {
        sceneName: "光影轮廓揭示",
        cameraStyle: "特写 · 细节聚焦",
        hasCast: false,
        productFeatured: true,
        visualDesc: `极简棚拍侧逆光勾勒「${product}」轮廓与真实配色（${focus}）`,
        motionPrompt: "光线缓慢扫过机身轮廓，镜头丝滑推进",
        speaker: "旁白",
        dialogue: `克制设计，质感一眼可辨。`,
        subtitleOverlay: product,
        audioCue: "低沉极简氛围音渐起",
      },
      {
        sceneName: "材质工艺微距",
        cameraStyle: "特写 · 细节聚焦",
        hasCast: false,
        productFeatured: true,
        visualDesc: `微距镜头展示「${product}」表面工艺与「${fact1}」细节`,
        motionPrompt: "超平稳微距斜移，突出真实质感",
        speaker: "旁白",
        dialogue: `${fact1}，每一处细节都经得起细看。`,
        subtitleOverlay: fact1,
        audioCue: "精致环境音效 + 轻拍节奏",
      },
      {
        sceneName: "氛围场景定格",
        cameraStyle: "中景 · 平稳推进",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `高级自然光影生活空间中展示「${product}」，呼应「${fact2}」`,
        motionPrompt: "优雅缓慢摇镜",
        speaker: "旁白",
        dialogue: `${fact2}，自然融入日常美学。`,
        subtitleOverlay: fact2,
        audioCue: "氛围合成器柔和展开",
      },
      {
        sceneName: "极简品牌落版",
        cameraStyle: "固定 · 定格落版",
        hasCast: false,
        productFeatured: true,
        visualDesc: `「${product}」居中陈列，高级留白呈现品牌口号`,
        motionPrompt: "稳定居中定格",
        speaker: "旁白",
        dialogue: slogan,
        subtitleOverlay: slogan,
        audioCue: "干净尾音渐隐",
      },
    ],
    "promo-convert": [
      {
        sceneName: "强视觉亮牌开场",
        cameraStyle: "特写 · 细节聚焦",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `高亮度强吸睛特写亮出「${product}」与核心卖点「${fact1}」（${focus}）`,
        motionPrompt: "快速利落推镜锁定商品",
        speaker,
        dialogue: `准备入手同类好物的先看这款「${product}」！`,
        subtitleOverlay: `${product} · ${fact1}`,
        audioCue: "强节奏鼓点开场",
      },
      {
        sceneName: "高频卖点速览",
        cameraStyle: "中景 · 平稳推进",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `紧凑切换日常多场景上手画面，快速呈现「${fact1}」与「${fact2}」`,
        motionPrompt: "紧凑动感跟拍切镜",
        speaker: "旁白",
        dialogue: `${fact1}，加上${fact2}，实用细节一次给足。`,
        subtitleOverlay: `${fact1} · ${fact2}`,
        audioCue: "明快动感节拍持续",
      },
      {
        sceneName: "外观质感背书",
        cameraStyle: "特写 · 细节聚焦",
        hasCast: false,
        productFeatured: true,
        visualDesc: `近距离清晰展示「${product}」外观配色与做工，建立下单信心`,
        motionPrompt: "微距环绕平滑展示",
        speaker: "旁白",
        dialogue: `实物颜值和手感在线，自用送礼都合适。`,
        subtitleOverlay: "颜值与实用兼备",
        audioCue: "鼓点推向高潮",
      },
      {
        sceneName: "强行动号召收口",
        cameraStyle: "固定 · 定格落版",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `「${product}」清晰居中展示，突出点击引导与核心卖点标签`,
        motionPrompt: "利落定格微推",
        speaker,
        dialogue: `点下方链接查看当前活动与现货规格。`,
        subtitleOverlay: "点击下方查看规格",
        audioCue: "高能节奏干脆收尾",
      },
    ],
    "custom-brief": [
      {
        sceneName: "创意开场钩子",
        cameraStyle: "近景 · 人物表情",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `围绕「${focus}」展开开场画面，第一时间建立注意力并带出「${product}」`,
        motionPrompt: "平稳推镜切入核心主体",
        speaker,
        dialogue: `${focus}，看看「${product}」的表现。`,
        subtitleOverlay: product,
        audioCue: "贴合主题节奏配乐渐起",
      },
      {
        sceneName: "核心卖点展开",
        cameraStyle: "特写 · 细节聚焦",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `特写呈现「${product}」核心特征「${fact1}」，保证外观颜色一致`,
        motionPrompt: "细腻微距推镜展示细节",
        speaker: "旁白",
        dialogue: `${fact1}，体验清晰可见。`,
        subtitleOverlay: fact1,
        audioCue: "清晰环境交互音",
      },
      {
        sceneName: "场景体验深化",
        cameraStyle: "中景 · 平稳推进",
        hasCast: hasActor,
        productFeatured: true,
        visualDesc: `真实生活场景展示「${product}」带来的价值「${fact2}」`,
        motionPrompt: "自然中景跟拍",
        speaker,
        dialogue: `${fact2}，让日常体验更顺手。`,
        subtitleOverlay: fact2,
        audioCue: "旋律温和推进",
      },
      {
        sceneName: "品牌定格收尾",
        cameraStyle: "固定 · 定格落版",
        hasCast: false,
        productFeatured: true,
        visualDesc: `「${product}」居中定格展示，简洁收束主题`,
        motionPrompt: "稳定居中定格",
        speaker: "旁白",
        dialogue: slogan,
        subtitleOverlay: slogan,
        audioCue: "配乐干净收束",
      },
    ],
  };

  const four = baseFour[archetypeId] ?? baseFour["pain-reversal"];
  if (slotCount === 3) {
    // 15s 严格 3 镜（4 + 5 + 6s）：开场钩子 → 核心卖点实证 → 体验与行动号召收口
    return [four[0]!, four[1]!, four[3]!];
  }
  if (slotCount === 6) {
    // 60s 6 镜：在核心卖点与场景体验间扩充两段细节与人群背书
    return [
      four[0]!,
      four[1]!,
      {
        ...four[1]!,
        sceneName: "细节近景补充",
        visualDesc: `多角度近景呈现「${product}」材质与关键细节，呼应「${fact1}」`,
        dialogue: `把每个细节放到近处看，质感依然稳定。`,
        subtitleOverlay: `${fact1} · 细节展示`,
      },
      four[2]!,
      {
        ...four[2]!,
        sceneName: "多场景延展",
        visualDesc: `延展至通勤、居家或户外等多场景使用「${product}」，体现「${fact2}」`,
        dialogue: `不同场景切换使用都很自然。`,
        subtitleOverlay: "多场景轻松适配",
      },
      four[3]!,
    ];
  }
  return four;
}

function buildHookOpeningRewrite(params: {
  hookStyle: HookStyleId;
  masterFirstShot: TvcShot;
  detail: ProjectDetail;
  reviewNote?: string;
}): Pick<TvcShot, "sceneName" | "cameraStyle" | "visualDesc" | "motionPrompt" | "dialogue" | "subtitleOverlay"> {
  const product = params.detail.name.trim() || "本品";
  const fact1 = params.detail.verifiedFacts?.[0]?.trim() || "核心亮点";

  if (params.reviewNote?.trim()) {
    const cleanNote = sanitizeBriefText(params.reviewNote, params.detail);
    return {
      sceneName: "复盘优化开场",
      cameraStyle: "特写 · 细节聚焦",
      visualDesc: `按投放复盘优化开场：${cleanNote}（忠实呈现「${product}」外观与${fact1}）`,
      motionPrompt: "前 2 秒快速聚焦核心画面，节奏紧凑吸睛",
      dialogue: `${fact1}，一眼看懂「${product}」为什么更顺手。`,
      subtitleOverlay: cleanNote.slice(0, 18),
    };
  }

  switch (params.hookStyle) {
    case "pain-question":
      return {
        sceneName: "痛点反问开场",
        cameraStyle: "近景 · 人物表情",
        visualDesc: `人物直视镜头抛出高频痛点困扰，顺势举起「${product}」切入解决方案`,
        motionPrompt: "近景快速推镜，表情生动有代入感",
        dialogue: `每天都被这种小麻烦耽误时间？其实换个「${product}」就够了。`,
        subtitleOverlay: "还在被这个痛点困扰？",
      };
    case "visual-contrast":
      return {
        sceneName: "视觉反差开场",
        cameraStyle: "手持 · 临场跟拍",
        visualDesc: `前半拍混乱/繁琐旧体验，瞬间硬切至干净利落使用「${product}」（${fact1}）的强烈画面反差`,
        motionPrompt: "前后两拍干脆反差切换，节奏犀利",
        dialogue: `同样是日常使用，换上「${product}」前后差别一眼可见。`,
        subtitleOverlay: "换前 vs 换后一眼反差",
      };
    case "result-first":
      return {
        sceneName: "结果前置开场",
        cameraStyle: "特写 · 细节聚焦",
        visualDesc: `第 1 秒直接给「${product}」高质感近景特写，清晰呈现「${fact1}」与真实外观色彩`,
        motionPrompt: "微距快推锁定商品高光细节",
        dialogue: `${fact1}，这就是「${product}」一眼让人心动的原因。`,
        subtitleOverlay: `${product} · ${fact1}`,
      };
    case "benefit-direct":
      return {
        sceneName: "利益直给开场",
        cameraStyle: "中景 · 平稳推进",
        visualDesc: `开场直接呈现「${product}」高频实用场景与省心收益，同步清晰展示商品主体`,
        motionPrompt: "轻快中景跟拍，信息直给不拖沓",
        dialogue: `想要省心又顺手？「${product}」把「${fact1}」直接做到位。`,
        subtitleOverlay: `省心顺手 · ${fact1}`,
      };
  }
}

export function createHookVariant(params: {
  state: ProjectTvcState;
  master: TvcVersion;
  detail: ProjectDetail;
  hookStyle: HookStyleId;
  reviewNote?: string;
  index?: number;
}): TvcVersion {
  const { state, master, detail, hookStyle, reviewNote } = params;
  const variantNum = params.index ?? state.versions.length;
  const letter = String.fromCharCode(65 + Math.min(variantNum, 25));
  const styleSpec = getHookStyleSpec(hookStyle);
  const specs = versionSpecs(state, master);
  const effectiveBrief: TvcBrief = {
    ...state.brief,
    platform: specs.platform,
    aspectRatio: specs.aspectRatio,
    targetDurationSec: specs.targetDurationSec,
  };

  const shots: TvcShot[] = master.shots.map((shot, idx) => {
    if (idx === 0) {
      const rewrite = buildHookOpeningRewrite({
        hookStyle,
        masterFirstShot: shot,
        detail,
        reviewNote,
      });
      const nextShot: TvcShot = {
        ...shot,
        id: makeWorkbenchId("shot"),
        revision: 1,
        ...rewrite,
        locked: false,
        reusedFromShotId: undefined,
        videoUrl: undefined,
        videoStatus: "IDLE",
        videoProgress: 0,
        staleVideo: false,
      };
      return {
        ...nextShot,
        frame: {
          ...shot.frame,
          prompt: compileShotPrompt(nextShot, effectiveBrief, state.characters, detail),
        },
      };
    }

    return {
      ...shot,
      id: makeWorkbenchId("shot"),
      locked: true,
      reusedFromShotId: shot.id,
      frame: { ...shot.frame },
    };
  });

  const isReview = Boolean(reviewNote?.trim());
  return {
    id: makeWorkbenchId("cut"),
    branchId: makeWorkbenchId("branch"),
    name: isReview ? `Hook ${letter}（复盘优化）` : `Hook ${letter}（${styleSpec.badge}）`,
    isMaster: false,
    parentVersionId: master.id,
    hookStyle,
    draftSource: isReview ? "REVIEW_TEMPLATE" : "HOOK_TEMPLATE",
    platform: specs.platform,
    aspectRatio: specs.aspectRatio,
    targetDurationSec: specs.targetDurationSec,
    archetypeId: specs.archetypeId,
    testVariable: isReview
      ? `复盘定向改写镜头 1，镜头 2–${Math.max(shots.length, 2)} 复用主版`
      : `前 3 秒改为「${styleSpec.name}」，中后段锁定复用主版`,
    showSafeZone: master.showSafeZone,
    updatedAt: new Date().toISOString(),
    shots,
  };
}

export interface PlanAdCampaignParams {
  detail: ProjectDetail;
  state: ProjectTvcState;
  models: readonly EcomModel[];
  archetypeId: AdArchetypeId;
  platform: TvcPlatform;
  aspectRatio: TvcAspectRatio;
  targetDurationSec: TvcDuration;
  directorPrompt: string;
  hookCount: 1 | 2 | 3;
  hookStyles: readonly HookStyleId[];
  selectedProductRefs: readonly ProductRef[];
  characters: readonly TvcCharacter[];
  preferredModels?: PreferredModels;
  budgetCapCents?: number | null;
  mode: "new_master" | "overwrite_master";
  draftSource?: DraftSource;
  scriptOverride?: {
    summary: string;
    shots: Array<{ visual: string; motion: string; dialogue: string; seconds: number }>;
  };
}

export function aiPlanAdCampaign(params: PlanAdCampaignParams): ProjectTvcState {
  const {
    detail,
    state,
    models,
    archetypeId,
    platform,
    aspectRatio,
    targetDurationSec,
    hookCount,
    hookStyles,
    preferredModels,
    budgetCapCents,
    mode,
    scriptOverride,
  } = params;

  const archetype = getAdArchetype(archetypeId);
  const product = detail.name.trim() || "本品";
  const cleanPrompt = sanitizeBriefText(
    params.directorPrompt.trim() || `${targetDurationSec}秒${archetype.name}广告，展示「${product}」核心卖点`,
    detail,
  );

  const characters =
    params.characters.length > 0
      ? [...params.characters]
      : models.length > 0 && archetypeId !== "product-film"
        ? aiSmartCastFromModels(models, state.characters, { ...state.brief, style: archetype.defaultStyle })
        : [];
  const lead = characters[0];
  const hasActorImageRef = Boolean(lead && (lead.portraitUrl || lead.hasReferenceFace));
  const { refs: cappedProductRefs } = enforceReferenceCap(params.selectedProductRefs, hasActorImageRef);

  const nextBrief: TvcBrief = {
    ...state.brief,
    directorPrompt: cleanPrompt,
    archetypeId,
    selectedProductRefs: cappedProductRefs,
    preferredModels: preferredModels ?? state.brief.preferredModels,
    budgetCapCents: budgetCapCents !== undefined ? budgetCapCents : state.brief.budgetCapCents,
    platform,
    targetDurationSec,
    aspectRatio,
    style: archetype.defaultStyle,
    storySummary:
      scriptOverride?.summary ||
      `${archetype.name}（${platform} · ${aspectRatio} · ${targetDurationSec}s）：围绕「${cleanPrompt}」打造高转化广告结构。`,
    visualStyleLock:
      archetype.defaultStyle === "电影质感"
        ? "极简高级商业光影，微距质感，商品真实配色准确还原"
        : archetype.defaultStyle === "温暖生活"
          ? "柔和自然生活光，真实肤色与干净环境，降低广告感"
          : "通透商业自然光，主体清晰锐利，商品颜色外观零走样",
    brandSlogan: state.brief.brandSlogan || `${product} · 让日常更顺手`,
  };

  const defaultImageModel =
    preferredModels?.image || `${detail.imageProviderId}::${detail.imageModelId}`;
  const defaultVideoModel = preferredModels?.video || "";
  const facts = (detail.verifiedFacts ?? []).map((item) => item.trim()).filter(Boolean);
  const fact1 = facts[0] || `${product}核心亮点`;
  const fact2 = facts[1] || "细节与实用体验经得起近看";

  let masterShots: TvcShot[];
  if (scriptOverride && scriptOverride.shots.length > 0) {
    masterShots = scriptOverride.shots.map((item, idx) => {
      const frameBase = pickInitialFrameForShot(
        idx,
        true,
        Boolean(lead),
        cappedProductRefs,
        detail,
        lead,
      );
      const characterIds = lead ? [lead.id] : [];
      const draftShot: TvcShot = {
        id: makeWorkbenchId("shot"),
        revision: 1,
        durationSec: Math.max(4, Math.min(15, Math.round(item.seconds))),
        sceneName: `镜头场景 ${idx + 1}`,
        cameraStyle: idx === 0 ? "近景 · 人物表情" : idx === scriptOverride.shots.length - 1 ? "固定 · 定格落版" : "特写 · 细节聚焦",
        characterIds,
        productFeatured: true,
        visualDesc: item.visual,
        motionPrompt: item.motion,
        speaker: lead ? lead.name : "旁白",
        dialogue: item.dialogue,
        subtitleOverlay: item.dialogue,
        audioCue: idx === 0 ? "吸睛节奏切入" : "贴合画面环境音与配乐",
        frame: {
          ...frameBase,
          imageModel: defaultImageModel,
          prompt: item.visual,
        },
        videoModel: defaultVideoModel,
        locked: false,
        videoStatus: "IDLE",
      };
      return draftShot;
    });
  } else {
    const slots = durationSlotsFor(targetDurationSec);
    const beats = buildArchetypeBeats(
      archetypeId,
      slots.length,
      product,
      fact1,
      fact2,
      cleanPrompt,
      lead?.name || "主角",
      Boolean(lead),
      nextBrief.brandSlogan,
    );
    masterShots = slots.map((durationSec, idx) => {
      const beat = beats[idx] ?? beats[beats.length - 1]!;
      const frameBase = pickInitialFrameForShot(
        idx,
        beat.productFeatured,
        beat.hasCast,
        cappedProductRefs,
        detail,
        lead,
      );
      const characterIds = beat.hasCast && lead ? [lead.id] : [];
      const prompt = compileShotPrompt(
        {
          sceneName: beat.sceneName,
          cameraStyle: beat.cameraStyle,
          visualDesc: beat.visualDesc,
          characterIds,
          productFeatured: beat.productFeatured,
        },
        nextBrief,
        characters,
        detail,
      );
      return {
        id: makeWorkbenchId("shot"),
        revision: 1,
        durationSec,
        sceneName: beat.sceneName,
        cameraStyle: beat.cameraStyle,
        characterIds,
        productFeatured: beat.productFeatured,
        visualDesc: beat.visualDesc,
        motionPrompt: beat.motionPrompt,
        speaker: beat.speaker,
        dialogue: beat.dialogue,
        subtitleOverlay: beat.subtitleOverlay,
        audioCue: beat.audioCue,
        frame: {
          ...frameBase,
          imageModel: defaultImageModel,
          prompt,
        },
        videoModel: defaultVideoModel,
        locked: false,
        videoStatus: "IDLE",
      };
    });
  }

  const resolvedDraftSource: DraftSource =
    params.draftSource ?? (scriptOverride ? "AI_SCRIPT" : "TEMPLATE");
  const now = new Date().toISOString();

  let baseVersions: TvcVersion[];
  let masterVersion: TvcVersion;
  let graphSyncMode: "replace" | "append";

  if (mode === "overwrite_master") {
    const targetMaster = resolveMasterVersion(state);
    const detachedVersions = detachMasterChildren(state.versions, targetMaster.id);
    masterVersion = {
      ...targetMaster,
      branchId: targetMaster.branchId ?? makeWorkbenchId("branch"),
      name: `${archetype.name}（主版）`,
      isMaster: true,
      parentVersionId: undefined,
      draftSource: resolvedDraftSource,
      platform,
      aspectRatio,
      targetDurationSec,
      archetypeId,
      updatedAt: now,
      shots: masterShots,
    };
    baseVersions = detachedVersions.map((v) => (v.id === targetMaster.id ? masterVersion : v));
    // 只有当没有其他保留分支或旧画布为空时全量重排；若还有其他历史主版，则增量同步保护旧排版
    const hasOtherVersionsWithShots = baseVersions.some((v) => v.id !== masterVersion.id && v.shots.length > 0);
    graphSyncMode = !hasOtherVersionsWithShots || state.graphNodes.length === 0 ? "replace" : "append";
  } else {
    const masterCount = state.versions.filter((v) => v.isMaster).length;
    const masterLetter = String.fromCharCode(65 + Math.min(masterCount, 25));
    masterVersion = {
      id: makeWorkbenchId("cut"),
      branchId: makeWorkbenchId("branch"),
      name: `${archetype.name} · 主版 ${masterLetter}`,
      isMaster: true,
      draftSource: resolvedDraftSource,
      platform,
      aspectRatio,
      targetDurationSec,
      archetypeId,
      showSafeZone: true,
      updatedAt: now,
      shots: masterShots,
    };
    baseVersions = [...state.versions, masterVersion];
    graphSyncMode = state.graphNodes.length === 0 ? "replace" : "append";
  }

  const intermediateState: ProjectTvcState = {
    ...state,
    brief: nextBrief,
    characters,
    activeVersionId: masterVersion.id,
    versions: baseVersions,
    canvasClearedByUser: false,
  };

  // 若选择 2 或 3 版，同步派生 Hook 变体（默认跳过与第一个相同的重复风格）
  const extraCount = Math.max(0, hookCount - 1);
  const fallbackHookCycle: HookStyleId[] = ["pain-question", "result-first", "visual-contrast", "benefit-direct"];
  const createdHooks: TvcVersion[] = [];
  for (let i = 0; i < extraCount; i += 1) {
    const pickedStyle = hookStyles[i + 1] ?? hookStyles[i] ?? fallbackHookCycle[(i + 1) % fallbackHookCycle.length]!;
    createdHooks.push(
      createHookVariant({
        state: { ...intermediateState, versions: [...baseVersions, ...createdHooks] },
        master: masterVersion,
        detail,
        hookStyle: pickedStyle,
        index: baseVersions.length + createdHooks.length,
      }),
    );
  }

  const finalState: ProjectTvcState = {
    ...intermediateState,
    versions: [...baseVersions, ...createdHooks],
  };

  return syncTvcStateToCanvasGraph(finalState, detail, graphSyncMode, {
    force: true,
    models,
    replaceBranchId: mode === "overwrite_master" && graphSyncMode === "append" ? masterVersion.branchId : undefined,
  });
}

function buildAnchorNodes(
  state: ProjectTvcState,
  detail: ProjectDetail,
  models: readonly EcomModel[],
): TvcGraphNode[] {
  const anchors: TvcGraphNode[] = [];
  const lead = state.characters[0];
  const liveModel = lead?.modelId ? models.find((m) => m.id === lead.modelId) : undefined;
  const actorPortraitId = liveModel?.selectedPortrait?.id ?? lead?.portraitId;
  const actorHasFace = Boolean(liveModel?.hasReferenceFace || lead?.hasReferenceFace);
  const actorPreview = liveModel?.selectedPortrait?.url ?? liveModel?.referenceFaceUrl ?? lead?.portraitUrl;
  const hasActorImageRef = Boolean(actorPortraitId || (actorHasFace && lead?.modelId));

  const configuredRefs = state.brief.selectedProductRefs ?? [];
  const defaultProductRefs: ProductRef[] =
    configuredRefs.length > 0
      ? configuredRefs
      : detail.assets
          .filter((a) => !a.mimeType.startsWith("video/"))
          .slice(0, 1)
          .map((a) => ({ kind: "asset" as const, id: a.id }));

  const { refs: cappedRefs } = enforceReferenceCap(defaultProductRefs, hasActorImageRef);
  const defaultImageModel = state.brief.preferredModels?.image || `${detail.imageProviderId}::${detail.imageModelId}`;

  cappedRefs.forEach((ref, idx) => {
    const y = 76 + idx * 320;
    if (ref.kind === "output") {
      const out = detail.outputs.find((o) => o.id === ref.id);
      anchors.push({
        id: makeWorkbenchId("node"),
        kind: "material",
        materialRole: "product",
        title: `商品参考 #${idx + 1}`,
        x: 40,
        y,
        prompt: `锁定「${detail.name}」外观、颜色与核心细节`,
        model: defaultImageModel,
        reference: { kind: "output", id: ref.id },
        previewUrl: out ? outputPreviewUrl(out) : undefined,
        status: out ? "READY" : "IDLE",
      });
    } else {
      const asset = detail.assets.find((a) => a.id === ref.id);
      anchors.push({
        id: makeWorkbenchId("node"),
        kind: "material",
        materialRole: "product",
        title: asset?.originalName || `商品素材 #${idx + 1}`,
        x: 40,
        y,
        prompt: `锁定「${detail.name}」外观、颜色与核心细节`,
        model: defaultImageModel,
        reference: { kind: "asset", id: ref.id },
        previewUrl: asset ? assetPreviewUrl(asset) : undefined,
        status: asset ? "READY" : "IDLE",
      });
    }
  });

  if (lead) {
    const y = 76 + anchors.length * 320;
    if (actorPortraitId) {
      anchors.push({
        id: makeWorkbenchId("node"),
        kind: "material",
        materialRole: "actor",
        title: `出镜模特 · ${lead.name}`,
        x: 40,
        y,
        prompt: `${lead.name}，${lead.wardrobe}`,
        model: defaultImageModel,
        reference: { kind: "portrait", id: actorPortraitId },
        previewUrl: actorPreview ?? undefined,
        status: "READY",
      });
    } else if (actorHasFace && lead.modelId) {
      anchors.push({
        id: makeWorkbenchId("node"),
        kind: "material",
        materialRole: "actor",
        title: `出镜模特 · ${lead.name}`,
        x: 40,
        y,
        prompt: `${lead.name}，${lead.wardrobe}`,
        model: defaultImageModel,
        reference: { kind: "face", id: lead.modelId },
        previewUrl: actorPreview ?? undefined,
        status: "READY",
      });
    } else {
      // 无定妆照/参考人脸时使用纯文本 cast 节点，不占用 6 张参考图配额
      anchors.push({
        id: makeWorkbenchId("node"),
        kind: "cast",
        title: `演员人设 · ${lead.name}`,
        x: 40,
        y,
        prompt: `${lead.name}，${lead.wardrobe}`,
        model: "模特人设参考",
        status: "READY",
      });
    }
  }

  return anchors;
}

function buildBranchSwimlane(params: {
  version: TvcVersion;
  state: ProjectTvcState;
  detail: ProjectDetail;
  models: readonly EcomModel[];
  anchorIds: readonly string[];
  startY: number;
}): { nodes: TvcGraphNode[]; edges: TvcCanvasEdge[]; endY: number } {
  const { version, state, detail, models, anchorIds, startY } = params;
  const branchId = version.branchId ?? `branch-${version.id}`;
  const specs = versionSpecs(state, version);
  const scriptModel =
    state.brief.preferredModels?.script || `${detail.reasoningProviderId}::${detail.reasoningModelId}`;
  const defaultImageModel =
    state.brief.preferredModels?.image || `${detail.imageProviderId}::${detail.imageModelId}`;

  // Hook 子变体只渲染非锁定镜头，避免画布节点冗余爆炸
  const ownShots = version.shots
    .map((shot, idx) => ({ shot, idx }))
    .filter(({ shot }) => !(shot.locked && shot.reusedFromShotId));

  const rowH = 320;
  const laneRows = Math.max(1, ownShots.length);
  const midY = startY + Math.floor(((laneRows - 1) * rowH) / 2);

  const promptId = makeWorkbenchId("node");
  const outputId = makeWorkbenchId("node");
  const nodes: TvcGraphNode[] = [
    {
      id: promptId,
      kind: "prompt",
      branchId,
      title: `剧本 · ${version.name}`,
      x: 480,
      y: midY,
      prompt: version.testVariable
        ? `${state.brief.directorPrompt || state.brief.storySummary}（${version.testVariable}）`
        : state.brief.directorPrompt || state.brief.storySummary || version.name,
      model: scriptModel,
      status: version.shots.length > 0 ? "READY" : "IDLE",
    },
  ];
  const edges: TvcCanvasEdge[] = anchorIds.map((fromId) => ({
    id: makeWorkbenchId("edge"),
    fromNodeId: fromId,
    toNodeId: promptId,
  }));

  ownShots.forEach(({ shot, idx }, rowIdx) => {
    const y = startY + rowIdx * rowH;
    const t2iId = makeWorkbenchId("node");
    const i2vId = makeWorkbenchId("node");
    const label = shotLabel(idx);
    const previewUrl = resolveFrameUrl(shot.frame, detail, state.characters, models);

    nodes.push({
      id: t2iId,
      kind: "text2img",
      branchId,
      shotId: shot.id,
      title: `${label} · 文生图`,
      x: 920,
      y,
      prompt: shot.frame.prompt || shot.visualDesc,
      model: shot.frame.imageModel || defaultImageModel,
      aspectRatio: specs.aspectRatio,
      previewUrl,
      status: shot.frame.status === "READY" ? "READY" : "IDLE",
    });

    nodes.push({
      id: i2vId,
      kind: "img2vid",
      branchId,
      shotId: shot.id,
      title: `${label} · 图生视频`,
      x: 1360,
      y,
      prompt: shot.motionPrompt || shot.visualDesc,
      model: shot.videoModel,
      durationSec: shot.durationSec,
      previewUrl: shot.videoUrl ?? previewUrl,
      status: shot.videoStatus === "READY" ? "READY" : shot.videoStatus === "RENDERING" ? "RENDERING" : "IDLE",
      progress: shot.videoProgress ?? 0,
    });

    edges.push(
      { id: makeWorkbenchId("edge"), fromNodeId: promptId, toNodeId: t2iId },
      { id: makeWorkbenchId("edge"), fromNodeId: t2iId, toNodeId: i2vId },
      { id: makeWorkbenchId("edge"), fromNodeId: i2vId, toNodeId: outputId },
    );
  });

  nodes.push({
    id: outputId,
    kind: "output",
    branchId,
    title: `成片 · ${version.name}`,
    x: 1800,
    y: midY,
    prompt: `${specs.platform} · ${specs.aspectRatio} · ${version.shots.length} 镜头`,
    model: "三轨合成输出",
    status: version.shots.length > 0 && version.shots.every((s) => Boolean(s.videoUrl)) ? "READY" : "IDLE",
  });

  return {
    nodes,
    edges,
    endY: startY + laneRows * rowH + 64,
  };
}

/**
 * 广告流 -> 专业画布同步：
 * - mode="replace": 重建清晰横向泳道图（第 0 列共享参考锚点 ≤6 张，第 1 列分支剧本，第 2/3 列非锁定镜头，第 4 列每分支独立成片节点）
 * - mode="append": 完整保留已有节点 (x, y) 坐标与连线，仅更新关联字段并在下方空白区域追加新增分支/镜头
 * - 若 canvasClearedByUser===true 且未显式传 force=true，保持画布为空不自动复活
 */
export function syncTvcStateToCanvasGraph(
  state: ProjectTvcState,
  detail: ProjectDetail,
  mode: "replace" | "append",
  options?: { force?: boolean; models?: readonly EcomModel[]; replaceBranchId?: string },
): ProjectTvcState {
  if (state.canvasClearedByUser && !options?.force) {
    return state;
  }
  let normalized = ensureCanvasBranchIds(state);
  const models = options?.models ?? [];
  const versionsWithShots = normalized.versions.filter((v) => v.shots.length > 0);
  if (versionsWithShots.length === 0) {
    return normalized;
  }

  // 分支级重建：仅移除指定 branchId 的旧节点与连线，保留其他分支的手工排版
  if (mode === "append" && options?.replaceBranchId) {
    const removedIds = new Set(
      normalized.graphNodes
        .filter((n) => n.branchId === options.replaceBranchId)
        .map((n) => n.id),
    );
    if (removedIds.size > 0) {
      normalized = {
        ...normalized,
        graphNodes: normalized.graphNodes.filter((n) => !removedIds.has(n.id)),
        graphEdges: normalized.graphEdges.filter(
          (e) => !removedIds.has(e.fromNodeId) && !removedIds.has(e.toNodeId),
        ),
      };
    }
  }

  if (mode === "replace" || normalized.graphNodes.length === 0) {
    const anchors = buildAnchorNodes(normalized, detail, models);
    const anchorIds = anchors.map((n) => n.id);
    const allNodes: TvcGraphNode[] = [...anchors];
    const allEdges: TvcCanvasEdge[] = [];
    let cursorY = 76;

    for (const version of versionsWithShots) {
      const lane = buildBranchSwimlane({
        version,
        state: normalized,
        detail,
        models,
        anchorIds,
        startY: cursorY,
      });
      allNodes.push(...lane.nodes);
      allEdges.push(...lane.edges);
      cursorY = lane.endY;
    }

    return {
      ...normalized,
      canvasClearedByUser: false,
      graphNodes: allNodes,
      graphEdges: allEdges,
    };
  }

  // mode === "append": 保留手工排版，更新已有 shotId 节点并增量追加新版本/新镜头
  const shotIndex = new Map<string, { shot: TvcShot; version: TvcVersion }>();
  for (const v of normalized.versions) {
    for (const s of v.shots) {
      shotIndex.set(s.id, { shot: s, version: v });
    }
  }

  const updatedNodes = normalized.graphNodes.map((node) => {
    if (!node.shotId) return node;
    const found = shotIndex.get(node.shotId);
    if (!found) return node;
    const { shot, version } = found;
    const specs = versionSpecs(normalized, version);
    const previewUrl = resolveFrameUrl(shot.frame, detail, normalized.characters, models);
    if (node.kind === "text2img") {
      return {
        ...node,
        prompt: node.free ? shot.frame.prompt : shot.frame.prompt || shot.visualDesc,
        model: shot.frame.imageModel || node.model,
        aspectRatio: node.aspectRatio ?? specs.aspectRatio,
        previewUrl: previewUrl ?? node.previewUrl,
        status: shot.frame.status === "READY" ? ("READY" as const) : node.status,
      };
    }
    if (node.kind === "img2vid") {
      return {
        ...node,
        prompt: node.free ? shot.motionPrompt ?? "" : shot.motionPrompt || shot.visualDesc,
        model: shot.videoModel || node.model,
        durationSec: shot.durationSec,
        previewUrl: shot.videoUrl ?? previewUrl ?? node.previewUrl,
        status:
          shot.videoStatus === "READY"
            ? ("READY" as const)
            : shot.videoStatus === "RENDERING"
              ? ("RENDERING" as const)
              : node.status,
        progress: shot.videoProgress ?? node.progress,
      };
    }
    return node;
  });

  const existingAnchorIds = updatedNodes
    .filter((n) => n.kind === "material" || n.kind === "product" || n.kind === "cast")
    .slice(0, MAX_CANVAS_NODE_REFERENCES)
    .map((n) => n.id);

  const existingBranches = new Set(updatedNodes.map((n) => n.branchId).filter(Boolean));
  const existingShotIds = new Set(updatedNodes.map((n) => n.shotId).filter(Boolean));
  let cursorY =
    updatedNodes.reduce((max, n) => Math.max(max, n.y), 76) + 320;

  const addedNodes: TvcGraphNode[] = [];
  const addedEdges: TvcCanvasEdge[] = [];

  for (const version of versionsWithShots) {
    const branchId = version.branchId ?? `branch-${version.id}`;
    if (!existingBranches.has(branchId)) {
      const lane = buildBranchSwimlane({
        version,
        state: normalized,
        detail,
        models,
        anchorIds: existingAnchorIds,
        startY: cursorY,
      });
      addedNodes.push(...lane.nodes);
      addedEdges.push(...lane.edges);
      cursorY = lane.endY;
      existingBranches.add(branchId);
      for (const n of lane.nodes) {
        if (n.shotId) existingShotIds.add(n.shotId);
      }
      continue;
    }

    // 分支已存在：仅补充尚无画布节点的非锁定镜头
    const branchPrompt = updatedNodes.find((n) => n.branchId === branchId && n.kind === "prompt");
    const branchOutput = updatedNodes.find((n) => n.branchId === branchId && n.kind === "output");
    const specs = versionSpecs(normalized, version);
    const defaultImageModel =
      normalized.brief.preferredModels?.image || `${detail.imageProviderId}::${detail.imageModelId}`;

    version.shots.forEach((shot, idx) => {
      if (shot.locked && shot.reusedFromShotId) return;
      if (existingShotIds.has(shot.id)) return;
      const t2iId = makeWorkbenchId("node");
      const i2vId = makeWorkbenchId("node");
      const previewUrl = resolveFrameUrl(shot.frame, detail, normalized.characters, models);
      addedNodes.push(
        {
          id: t2iId,
          kind: "text2img",
          branchId,
          shotId: shot.id,
          title: `${shotLabel(idx)} · 文生图`,
          x: 920,
          y: cursorY,
          prompt: shot.frame.prompt || shot.visualDesc,
          model: shot.frame.imageModel || defaultImageModel,
          aspectRatio: specs.aspectRatio,
          previewUrl,
          status: shot.frame.status === "READY" ? "READY" : "IDLE",
        },
        {
          id: i2vId,
          kind: "img2vid",
          branchId,
          shotId: shot.id,
          title: `${shotLabel(idx)} · 图生视频`,
          x: 1360,
          y: cursorY,
          prompt: shot.motionPrompt || shot.visualDesc,
          model: shot.videoModel,
          durationSec: shot.durationSec,
          previewUrl: shot.videoUrl ?? previewUrl,
          status: shot.videoStatus === "READY" ? "READY" : "IDLE",
          progress: shot.videoProgress ?? 0,
        },
      );
      if (branchPrompt) {
        addedEdges.push({ id: makeWorkbenchId("edge"), fromNodeId: branchPrompt.id, toNodeId: t2iId });
      }
      addedEdges.push({ id: makeWorkbenchId("edge"), fromNodeId: t2iId, toNodeId: i2vId });
      if (branchOutput) {
        addedEdges.push({ id: makeWorkbenchId("edge"), fromNodeId: i2vId, toNodeId: branchOutput.id });
      }
      existingShotIds.add(shot.id);
      cursorY += 320;
    });
  }

  return {
    ...normalized,
    graphNodes: [...updatedNodes, ...addedNodes],
    graphEdges: [...normalized.graphEdges, ...addedEdges],
  };
}
