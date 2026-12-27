import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = existsSync(path.join(__dirname, "public", "index.html"))
  ? path.join(__dirname, "public")
  : path.resolve(__dirname, "..", "..", "apps", "web", "dist");

const HOST = process.env.HOST ?? "0.0.0.0";
const PORT = Number(process.env.PORT ?? 8080);
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MAX_DYNAMIC_BLOBS = 60;
const MAX_PROJECTS = 40;
const NOW = () => new Date().toISOString();

const MIME_BY_EXT = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".zip": "application/zip",
};

function escapeXml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function readPublicAsset(filename) {
  const full = path.join(PUBLIC_DIR, filename);
  if (existsSync(full)) return readFileSync(full);
  return null;
}

/** 为动态文生图 / 模特头像生成高清暗色棚拍风格 SVG 卡片，确保零外链且实时反映提示词。 */
function renderStudioSvg({ title, subtitle, badge, accent = "#ff6b35", ratio = "9:16" }) {
  const isWide = ratio === "16:9";
  const w = isWide ? 960 : ratio === "1:1" ? 720 : 640;
  const h = isWide ? 540 : ratio === "1:1" ? 720 : 1024;
  const lines = String(subtitle || "FramePilot 多模态节点生成预览")
    .replace(/\s+/g, " ")
    .trim()
    .match(/.{1,22}/g)
    ?.slice(0, 4) ?? [];

  const tspans = lines
    .map(
      (line, idx) =>
        `<tspan x="${Math.round(w * 0.08)}" dy="${idx === 0 ? 0 : 34}">${escapeXml(line)}</tspan>`,
    )
    .join("");

  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <radialGradient id="g1" cx="72%" cy="24%" r="72%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.42"/>
      <stop offset="55%" stop-color="#1d1822" stop-opacity="0.88"/>
      <stop offset="100%" stop-color="#0b0b0e"/>
    </radialGradient>
    <linearGradient id="g2" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0.02"/>
    </linearGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#g1)"/>
  <rect x="${Math.round(w * 0.05)}" y="${Math.round(h * 0.05)}" width="${Math.round(w * 0.9)}" height="${Math.round(h * 0.9)}" rx="24" fill="url(#g2)" stroke="rgba(255,255,255,0.12)"/>
  <circle cx="${Math.round(w * 0.68)}" cy="${Math.round(h * 0.34)}" r="${Math.round(Math.min(w, h) * 0.19)}" fill="${accent}" fill-opacity="0.16"/>
  <circle cx="${Math.round(w * 0.68)}" cy="${Math.round(h * 0.34)}" r="${Math.round(Math.min(w, h) * 0.11)}" fill="${accent}" fill-opacity="0.28"/>
  <rect x="${Math.round(w * 0.08)}" y="${Math.round(h * 0.09)}" width="196" height="34" rx="17" fill="${accent}" fill-opacity="0.22" stroke="${accent}" stroke-opacity="0.55"/>
  <text x="${Math.round(w * 0.08) + 16}" y="${Math.round(h * 0.09) + 22}" fill="#fff3ec" font-family="system-ui, -apple-system, sans-serif" font-size="14" font-weight="600">${escapeXml(badge || "FRAMEPILOT DEMO")}</text>
  <text x="${Math.round(w * 0.08)}" y="${Math.round(h * 0.68)}" fill="#f5f3ee" font-family="system-ui, -apple-system, sans-serif" font-size="34" font-weight="700">${escapeXml(title || "AI 商业分镜画面")}</text>
  <text x="${Math.round(w * 0.08)}" y="${Math.round(h * 0.74)}" fill="#c8c4bc" font-family="system-ui, -apple-system, sans-serif" font-size="21">${tspans}</text>
  <text x="${Math.round(w * 0.08)}" y="${Math.round(h * 0.91)}" fill="#8e8a82" font-family="ui-monospace, monospace" font-size="13">FramePilot Cloud Run Demo · ${escapeXml(ratio)}</text>
</svg>`,
    "utf8",
  );
}

/** 根据目标总时长严格切分合法的整数镜头秒数（每镜 4–15s，总和严格等于 targetDuration）。 */
function splitDurations(targetDuration) {
  const total = Number(targetDuration) || 30;
  if (total <= 15) return [4, 6, Math.max(4, total - 10)];
  if (total === 30) return [6, 8, 8, 8];
  if (total === 60) return [12, 15, 15, 10, 8];
  const count = Math.min(8, Math.max(2, Math.round(total / 8)));
  const base = Math.max(4, Math.min(15, Math.floor(total / count)));
  const arr = Array.from({ length: count }, () => base);
  let diff = total - arr.reduce((a, b) => a + b, 0);
  for (let i = 0; diff > 0 && i < arr.length; i++) {
    const add = Math.min(diff, 15 - arr[i]);
    arr[i] += add;
    diff -= add;
  }
  return arr;
}

// ---------- 内存演示数据仓库 ----------

const PROVIDER_OPENAI_ID = "7d0b0d1e-4b1c-4c2d-9a3e-2f5b6c7d8e9f";
const PROVIDER_GEMINI_ID = "8e1c1e2f-5c2d-4d3e-8b4f-3a6c7d8e9f01";
const PROVIDER_ARK_ID = "9f2d2f30-6d3e-4e4f-9c50-4b7d8e9f0112";

const DEMO_PROJECT_TVC_ID = "demo-tvc-headphones-01";
const DEMO_PROJECT_KV_ID = "demo-kv-skincare-02";

const MODEL_XIAOMAN_ID = "11111111-1111-4111-8111-111111111111";
const MODEL_ALAN_ID = "22222222-2222-4222-8222-222222222222";

const providers = [
  {
    id: PROVIDER_OPENAI_ID,
    name: "OpenAI Demo",
    baseUrl: "https://api.openai.com/v1",
    reasoningProtocol: "openai",
    hasApiKey: true,
    models: [
      {
        id: "gpt-5-mini",
        supportsVision: true,
        supportsThinking: false,
        supportsTools: true,
        supportsStructuredOutput: true,
        imageApiKind: null,
      },
      {
        id: "gpt-image-1.5",
        supportsVision: false,
        supportsThinking: false,
        supportsTools: false,
        supportsStructuredOutput: false,
        imageApiKind: "openai_images",
      },
    ],
    createdAt: "2026-12-20T08:00:00.000Z",
    updatedAt: "2026-12-20T08:00:00.000Z",
  },
  {
    id: PROVIDER_GEMINI_ID,
    name: "Google Gemini Demo",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    reasoningProtocol: "openai",
    hasApiKey: true,
    models: [
      {
        id: "gemini-nano-banana-3",
        supportsVision: false,
        supportsThinking: false,
        supportsTools: false,
        supportsStructuredOutput: false,
        imageApiKind: "gemini",
      },
      {
        id: "gemini-layerize-nb3",
        supportsVision: false,
        supportsThinking: false,
        supportsTools: false,
        supportsStructuredOutput: false,
        imageApiKind: null,
        segmentationProtocol: "gemini_layerize",
      },
    ],
    createdAt: "2026-12-20T08:05:00.000Z",
    updatedAt: "2026-12-20T08:05:00.000Z",
  },
  {
    id: PROVIDER_ARK_ID,
    name: "火山方舟 Seedance Demo",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    reasoningProtocol: "openai",
    hasApiKey: true,
    models: [
      {
        id: "doubao-seedance-1-0-pro",
        supportsVision: false,
        supportsThinking: false,
        supportsTools: false,
        supportsStructuredOutput: false,
        imageApiKind: null,
        videoProtocol: "ark",
      },
    ],
    createdAt: "2026-12-20T08:10:00.000Z",
    updatedAt: "2026-12-20T08:10:00.000Z",
  },
];

const models = [
  {
    id: MODEL_XIAOMAN_ID,
    name: "小曼",
    spec: {
      gender: "FEMALE",
      ageGroup: "YOUNG_ADULT",
      heritage: "EAST_ASIAN",
      stature: "AVERAGE",
      build: "SLIM",
      hairStyle: "中长微卷黑发",
      skinTone: "自然暖白",
    },
    notes: "都市通勤 / 数码生活方式代言人",
    hasReferenceFace: true,
    referenceFaceUrl: "/api/v1/files/models/" + MODEL_XIAOMAN_ID,
    selectedPortrait: {
      id: "portrait-xiaoman-01",
      url: "/api/v1/files/models/" + MODEL_XIAOMAN_ID,
    },
    portraitCount: 2,
    createdAt: "2026-12-20T08:30:00.000Z",
    updatedAt: "2026-12-20T08:30:00.000Z",
  },
  {
    id: MODEL_ALAN_ID,
    name: "阿岚",
    spec: {
      gender: "FEMALE",
      ageGroup: "ADULT",
      heritage: "EAST_ASIAN",
      stature: "TALL",
      build: "ATHLETIC",
      hairStyle: "利落低马尾",
      skinTone: "健康自然肤色",
    },
    notes: "高端护肤 / 轻奢极简商业大片",
    hasReferenceFace: true,
    referenceFaceUrl: "/api/v1/files/models/" + MODEL_ALAN_ID,
    selectedPortrait: {
      id: "portrait-alan-01",
      url: "/api/v1/files/models/" + MODEL_ALAN_ID,
    },
    portraitCount: 2,
    createdAt: "2026-12-20T08:35:00.000Z",
    updatedAt: "2026-12-20T08:35:00.000Z",
  },
];

const blobs = new Map();
const blobOrder = [];
function putBlob(key, buffer, contentType) {
  blobs.set(key, { buffer, contentType });
  blobOrder.push(key);
  while (blobOrder.length > MAX_DYNAMIC_BLOBS) {
    const oldest = blobOrder.shift();
    if (oldest && !oldest.startsWith("seed:")) blobs.delete(oldest);
  }
}

function seedMedia() {
  const trail = readPublicAsset("trail.webp");
  const tools = readPublicAsset("creative-tools.webp");
  const summit = readPublicAsset("summit.webp");

  blobs.set("seed:asset-headphones-1", {
    buffer:
      trail ??
      renderStudioSvg({
        title: "流光降噪耳机 · 商品真值",
        subtitle: "航空级铝合金腔体 · -48dB 主动降噪 · 10 小时续航",
        badge: "PRODUCT TRUTH",
        accent: "#60a5fa",
        ratio: "1:1",
      }),
    contentType: trail ? "image/webp" : "image/svg+xml; charset=utf-8",
  });
  blobs.set("seed:asset-camera-2", {
    buffer:
      tools ??
      renderStudioSvg({
        title: "都市棚拍参考图",
        subtitle: "暗调质感金属反光与浅景深镜头语言",
        badge: "STYLE REF",
        accent: "#f97316",
        ratio: "1:1",
      }),
    contentType: tools ? "image/webp" : "image/svg+xml; charset=utf-8",
  });
  blobs.set("seed:asset-skincare-1", {
    buffer:
      summit ??
      renderStudioSvg({
        title: "素研玻尿酸精华 · 原图",
        subtitle: "极简磨砂玻璃瓶身 · 自然侧光棚拍",
        badge: "PRODUCT TRUTH",
        accent: "#a855f7",
        ratio: "1:1",
      }),
    contentType: summit ? "image/webp" : "image/svg+xml; charset=utf-8",
  });
  blobs.set("seed:model-" + MODEL_XIAOMAN_ID, {
    buffer: renderStudioSvg({
      title: "模特 · 小曼",
      subtitle: "东亚青年女性 · 都市通勤质感 · 参考脸已锁",
      badge: "MODEL CAST",
      accent: "#38bdf8",
      ratio: "9:16",
    }),
    contentType: "image/svg+xml; charset=utf-8",
  });
  blobs.set("seed:model-" + MODEL_ALAN_ID, {
    buffer: renderStudioSvg({
      title: "模特 · 阿岚",
      subtitle: "极简高级质感 · 护肤与轻奢短片专用",
      badge: "MODEL CAST",
      accent: "#c084fc",
      ratio: "9:16",
    }),
    contentType: "image/svg+xml; charset=utf-8",
  });
}

function makeSeedProjects() {
  const tvcAsset1 = {
    id: "asset-headphones-1",
    projectId: DEMO_PROJECT_TVC_ID,
    role: "PRODUCT_TRUTH",
    kind: "PRODUCT",
    storagePath: "demo/headphones-1.webp",
    hash: "seed-hp-1",
    originalName: "流光降噪耳机-主图.webp",
    mimeType: "image/webp",
    width: 1200,
    height: 1200,
    url: "/api/v1/files/assets/asset-headphones-1",
    createdAt: "2026-12-21T09:00:00.000Z",
  };
  const tvcAsset2 = {
    id: "asset-camera-2",
    projectId: DEMO_PROJECT_TVC_ID,
    role: "STYLE_REFERENCE",
    kind: "REFERENCE",
    storagePath: "demo/studio-ref.webp",
    hash: "seed-ref-2",
    originalName: "暗调质感棚拍参考.webp",
    mimeType: "image/webp",
    width: 1200,
    height: 1200,
    url: "/api/v1/files/assets/asset-camera-2",
    createdAt: "2026-12-21T09:05:00.000Z",
  };
  const tvcOut1 = {
    id: "out-hp-1",
    projectId: DEMO_PROJECT_TVC_ID,
    storyboardItemId: "item-hp-1",
    jobId: "job-seed-1",
    storagePath: "demo/out-hp-1.webp",
    hash: "seed-out-hp-1",
    candidateIndex: 1,
    url: "/api/v1/files/outputs/out-hp-1",
    createdAt: "2026-12-21T09:15:00.000Z",
  };
  const tvcOut2 = {
    id: "out-hp-2",
    projectId: DEMO_PROJECT_TVC_ID,
    storyboardItemId: "item-hp-2",
    jobId: "job-seed-1",
    storagePath: "demo/out-hp-2.webp",
    hash: "seed-out-hp-2",
    candidateIndex: 1,
    url: "/api/v1/files/outputs/out-hp-2",
    createdAt: "2026-12-21T09:16:00.000Z",
  };

  const kvAsset1 = {
    id: "asset-skincare-1",
    projectId: DEMO_PROJECT_KV_ID,
    role: "PRODUCT_TRUTH",
    kind: "PRODUCT",
    storagePath: "demo/skincare-1.webp",
    hash: "seed-sk-1",
    originalName: "素研精华-原图.webp",
    mimeType: "image/webp",
    width: 1200,
    height: 1200,
    url: "/api/v1/files/assets/asset-skincare-1",
    createdAt: "2026-12-22T10:00:00.000Z",
  };
  const kvOut1 = {
    id: "out-sk-1",
    projectId: DEMO_PROJECT_KV_ID,
    storyboardItemId: "item-sk-1",
    jobId: "job-seed-2",
    storagePath: "demo/out-sk-1.webp",
    hash: "seed-out-sk-1",
    candidateIndex: 1,
    url: "/api/v1/files/outputs/out-sk-1",
    createdAt: "2026-12-22T10:20:00.000Z",
  };
  const kvOut2 = {
    id: "out-sk-2",
    projectId: DEMO_PROJECT_KV_ID,
    storyboardItemId: "item-sk-2",
    jobId: "job-seed-2",
    storagePath: "demo/out-sk-2.webp",
    hash: "seed-out-sk-2",
    candidateIndex: 1,
    url: "/api/v1/files/outputs/out-sk-2",
    createdAt: "2026-12-22T10:21:00.000Z",
  };

  return [
    {
      id: DEMO_PROJECT_TVC_ID,
      name: "流光无线降噪耳机 · TVC 视频示例",
      category: "消费电子",
      productDescription: "旗舰头戴式主动降噪蓝牙耳机，适合都市通勤与专注办公场景。",
      verifiedFacts: ["主动降噪深度 -48dB", "单次续航 10 小时", "航空级铝合金声学腔体"],
      prohibitedClaims: ["医用级", "绝对降噪", "根治耳鸣"],
      brandGuidelines: {},
      platformTargets: ["DOUYIN", "TAOBAO"],
      targetMarket: "CHINA_MAINLAND",
      copyLanguage: "zh-CN",
      promptLanguage: "CHINESE",
      reasoningProviderId: PROVIDER_OPENAI_ID,
      reasoningModelId: "gpt-5-mini",
      imageProviderId: PROVIDER_GEMINI_ID,
      imageModelId: "gemini-nano-banana-3",
      defaultMode: "CREATIVE",
      imageResolution: "1K",
      imageAspectRatio: "AUTO",
      candidatesPerType: 1,
      webResearchEnabled: false,
      archivedAt: null,
      createdAt: "2026-12-21T09:00:00.000Z",
      updatedAt: "2026-12-26T18:00:00.000Z",
      assets: [tvcAsset1, tvcAsset2],
      storyboard: {
        projectId: DEMO_PROJECT_TVC_ID,
        version: 1,
        status: "CONFIRMED",
        campaignStyleLock: "冷调金属光影，深蓝与暖橙对比，细节锐利",
        createdAt: "2026-12-21T09:10:00.000Z",
        updatedAt: "2026-12-21T09:10:00.000Z",
      },
      items: [
        {
          id: "item-hp-1",
          projectId: DEMO_PROJECT_TVC_ID,
          storyboardVersion: 1,
          assetType: "hero-image",
          displayName: "商品首屏呈现",
          templateVariant: null,
          candidateCount: 1,
          imageProviderId: PROVIDER_GEMINI_ID,
          imageModelId: "gemini-nano-banana-3",
          imageResolution: "1K",
          imageAspectRatio: "AUTO",
          referencedAssets: ["asset-headphones-1"],
          mode: "PIXEL_PROTECTED",
          status: "GENERATED",
          promptInstruction: "深邃暗调棚拍，蓝紫侧逆光勾勒流光降噪耳机轮廓，保留金属纹理细节。",
          compiledPrompt: "深邃暗调棚拍，蓝紫侧逆光勾勒流光降噪耳机轮廓，保留金属纹理细节。",
          factClaims: ["航空级铝合金声学腔体"],
          riskFlags: [],
          sortOrder: 0,
          createdAt: "2026-12-21T09:10:00.000Z",
          updatedAt: "2026-12-21T09:15:00.000Z",
        },
        {
          id: "item-hp-2",
          projectId: DEMO_PROJECT_TVC_ID,
          storyboardVersion: 1,
          assetType: "lifestyle-scene",
          displayName: "都市通勤体验",
          templateVariant: null,
          candidateCount: 1,
          imageProviderId: PROVIDER_GEMINI_ID,
          imageModelId: "gemini-nano-banana-3",
          imageResolution: "1K",
          imageAspectRatio: "AUTO",
          referencedAssets: ["asset-headphones-1", "asset-camera-2"],
          mode: "CREATIVE",
          status: "GENERATED",
          promptInstruction: "傍晚城市光影下佩戴降噪耳机，呈现安静专注的个人听觉空间。",
          compiledPrompt: "傍晚城市光影下佩戴降噪耳机，呈现安静专注的个人听觉空间。",
          factClaims: ["主动降噪深度 -48dB"],
          riskFlags: [],
          sortOrder: 1,
          createdAt: "2026-12-21T09:10:00.000Z",
          updatedAt: "2026-12-21T09:16:00.000Z",
        },
      ],
      outputs: [tvcOut1, tvcOut2],
      jobs: [],
    },
    {
      id: DEMO_PROJECT_KV_ID,
      name: "素研精华液 · 电商套图示例",
      category: "护肤个护",
      productDescription: "主打温和补水修护的极简玻尿酸精华，透明质感玻璃滴管瓶设计。",
      verifiedFacts: ["三重小分子玻尿酸", "无香精温和配方"],
      prohibitedClaims: ["医用级", "7 天根治敏感"],
      brandGuidelines: {},
      platformTargets: ["TAOBAO", "DOUYIN"],
      targetMarket: "CHINA_MAINLAND",
      copyLanguage: "zh-CN",
      promptLanguage: "CHINESE",
      reasoningProviderId: PROVIDER_OPENAI_ID,
      reasoningModelId: "gpt-5-mini",
      imageProviderId: PROVIDER_OPENAI_ID,
      imageModelId: "gpt-image-1.5",
      defaultMode: "PIXEL_PROTECTED",
      imageResolution: "1K",
      imageAspectRatio: "AUTO",
      candidatesPerType: 1,
      webResearchEnabled: false,
      archivedAt: null,
      createdAt: "2026-12-22T10:00:00.000Z",
      updatedAt: "2026-12-26T16:30:00.000Z",
      assets: [kvAsset1],
      storyboard: {
        projectId: DEMO_PROJECT_KV_ID,
        version: 1,
        status: "CONFIRMED",
        campaignStyleLock: "自然柔光、纯净极简高级感",
        createdAt: "2026-12-22T10:10:00.000Z",
        updatedAt: "2026-12-22T10:10:00.000Z",
      },
      items: [
        {
          id: "item-sk-1",
          projectId: DEMO_PROJECT_KV_ID,
          storyboardVersion: 1,
          assetType: "hero-image",
          displayName: "极简质感主图",
          templateVariant: null,
          candidateCount: 1,
          imageProviderId: PROVIDER_OPENAI_ID,
          imageModelId: "gpt-image-1.5",
          imageResolution: "1K",
          imageAspectRatio: "AUTO",
          referencedAssets: ["asset-skincare-1"],
          mode: "PIXEL_PROTECTED",
          status: "GENERATED",
          promptInstruction: "纯净石台自然侧光，瓶身通透高级，突出产品外观轮廓。",
          compiledPrompt: "纯净石台自然侧光，瓶身通透高级，突出产品外观轮廓。",
          factClaims: ["三重小分子玻尿酸"],
          riskFlags: [],
          sortOrder: 0,
          createdAt: "2026-12-22T10:10:00.000Z",
          updatedAt: "2026-12-22T10:20:00.000Z",
        },
        {
          id: "item-sk-2",
          projectId: DEMO_PROJECT_KV_ID,
          storyboardVersion: 1,
          assetType: "flat-lay",
          displayName: "细节质感特写",
          templateVariant: null,
          candidateCount: 1,
          imageProviderId: PROVIDER_OPENAI_ID,
          imageModelId: "gpt-image-1.5",
          imageResolution: "1K",
          imageAspectRatio: "AUTO",
          referencedAssets: ["asset-skincare-1"],
          mode: "CREATIVE",
          status: "GENERATED",
          promptInstruction: "微距特写精华水珠与玻璃质感，柔和清晨光线。",
          compiledPrompt: "微距特写精华水珠与玻璃质感，柔和清晨光线。",
          factClaims: ["无香精温和配方"],
          riskFlags: [],
          sortOrder: 1,
          createdAt: "2026-12-22T10:10:00.000Z",
          updatedAt: "2026-12-22T10:21:00.000Z",
        },
      ],
      outputs: [kvOut1, kvOut2],
      jobs: [],
    },
  ];
}

seedMedia();
const projects = makeSeedProjects();
const jobs = new Map();
const canvasScripts = new Map();
const userTemplates = [
  {
    id: "custom-studio-dark",
    name: "暗调质感金属主图",
    prompt: "深邃暗色棚拍，暖橙与冷蓝双侧轮廓光，85% 主体占比，突出工业设计质感。",
    defaultSize: "1024x1024",
    supportsImageReference: true,
    createdAt: "2026-12-20T09:00:00.000Z",
    updatedAt: "2026-12-20T09:00:00.000Z",
  },
];

const BUILTIN_TEMPLATES = {
  source: {
    repository: "https://github.com/gg239629/FramePilot",
    commit: "demo",
    sourcePath: "packages/ecom-skill/src/templates",
  },
  items: [
    {
      id: "hero-image",
      upstreamNumber: 1,
      name: "白底/纯色底产品主图",
      keywords: ["主图"],
      trigger_phrases: ["产品主图", "白底图"],
      prompt_template: { zh: "极简纯净产品主图" },
      defaults: {},
      variants: {},
      category_tips: { electronics: "突出金属轮廓与细节" },
      defaultSize: "1024x1024",
    },
    {
      id: "lifestyle-scene",
      upstreamNumber: 2,
      name: "场景化生活图",
      keywords: ["场景"],
      trigger_phrases: ["场景图", "生活图"],
      prompt_template: { zh: "真实生活使用场景" },
      defaults: {},
      variants: {},
      category_tips: { beauty: "自然光影与日常交互" },
      defaultSize: "1024x1024",
    },
    {
      id: "flat-lay",
      upstreamNumber: 3,
      name: "细节质感特写",
      keywords: ["特写"],
      trigger_phrases: ["微距", "细节"],
      prompt_template: { zh: "微距材质特写" },
      defaults: {},
      variants: {},
      category_tips: { electronics: "清晰呈现材质工艺" },
      defaultSize: "1024x1024",
    },
  ],
};

function projectSummary(project) {
  return {
    ...project,
    cover: {
      productAssetId: project.assets[0]?.id ?? null,
      coverOutputId: project.outputs[0]?.id ?? null,
      previewOutputIds: project.outputs.slice(0, 4).map((o) => o.id),
      outputCount: project.outputs.length,
    },
  };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function sendBuffer(req, res, buffer, contentType) {
  const range = req.headers.range;
  if (range && contentType.startsWith("video/")) {
    const size = buffer.length;
    const match = /^bytes=(\d+)-(\d*)$/.exec(range);
    const start = Number(match?.[1]);
    const end = Math.min(size - 1, Number(match?.[2] || size - 1));
    if (!match || start > end || start >= size) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      res.end();
      return;
    }
    const slice = buffer.subarray(start, end + 1);
    res.writeHead(206, {
      "Content-Type": contentType,
      "Accept-Ranges": "bytes",
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Content-Length": slice.length,
    });
    res.end(slice);
    return;
  }
  res.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": buffer.length,
    "Cache-Control": "public, max-age=3600",
  });
  res.end(buffer);
}

async function readRawBody(req, limitBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limitBytes) {
      const err = new Error("Payload too large");
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  const buf = await readRawBody(req, MAX_JSON_BYTES);
  if (buf.length === 0) return {};
  return JSON.parse(buf.toString("utf8"));
}

/** 轻量级零依赖 multipart/form-data 解析器，支持在线 Demo 上传图片素材。 */
function parseMultipartFile(buffer, contentTypeHeader) {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentTypeHeader || "");
  if (!match) return null;
  const boundary = Buffer.from("--" + (match[1] || match[2]));
  let cursor = buffer.indexOf(boundary);
  while (cursor !== -1) {
    const partStart = cursor + boundary.length + 2;
    const next = buffer.indexOf(boundary, partStart);
    if (next === -1) break;
    const part = buffer.subarray(partStart, next - 2);
    const sep = part.indexOf(Buffer.from("\r\n\r\n"));
    if (sep !== -1) {
      const headersText = part.subarray(0, sep).toString("utf8");
      const filenameMatch = /filename="([^"]+)"/i.exec(headersText);
      if (filenameMatch) {
        const mimeMatch = /Content-Type:\s*([^\r\n]+)/i.exec(headersText);
        return {
          filename: filenameMatch[1],
          mimeType: (mimeMatch?.[1] || "image/png").trim(),
          data: part.subarray(sep + 4),
        };
      }
    }
    cursor = next;
  }
  return null;
}

function buildDemoScript(project, input) {
  const durations = splitDurations(input.duration || 30);
  const promptText = String(input.prompt || project.name).trim();
  const facts = project.verifiedFacts ?? [];
  const fact1 = facts[0] || `${project.name}核心卖点`;
  const fact2 = facts[1] || "细节与质感经得起近看";
  const materialNotes = (input.references ?? [])
    .map((ref) => `${ref.role === "actor" ? "人物" : ref.role === "product" ? "商品" : "场景"}：${ref.description || "参考图"}`)
    .join("；");

  const templates = [
    {
      visual: `开场近景：人物在自然都市光影中停下脚步，自然引出「${project.name}」使用场景${materialNotes ? `（衔接参考：${materialNotes}）` : ""}`,
      motion: "镜头平稳推进，背景虚化突出主体神情与产品轮廓",
      dialogue: `日常节奏越快，顺手好用的体验越重要。`,
    },
    {
      visual: `微距特写：「${project.name}」外观与细节清晰呈现，光影掠过核心工艺，呼应「${fact1}」`,
      motion: "缓慢环绕推镜，细节高光流动",
      dialogue: `${fact1}，一眼就能看出差别。`,
    },
    {
      visual: `生活体验中景：人物轻松上手使用「${project.name}」，结合创意主题「${promptText.slice(0, 28)}」展现「${fact2}」`,
      motion: "轻柔跟拍，展现松弛微笑与使用反馈",
      dialogue: `${fact2}，用过一次就离不开。`,
    },
    {
      visual: `品牌定格落版：「${project.name}」居中陈列于干净暗调光影台面，画面留白呈现品牌口号`,
      motion: "微幅缓推定格，光晕收尾",
      dialogue: `${project.name}，让好体验自然发生。`,
    },
    {
      visual: `补充体验镜头：切换不同日常角度复现「${project.name}」便携与质感细节`,
      motion: "平稳横移展示多面外观",
      dialogue: `从清晨到夜晚，全程陪伴。`,
    },
  ];

  return {
    summary: `围绕「${promptText}」生成的 ${durations.reduce((a, b) => a + b, 0)} 秒结构化短视频分镜（共 ${durations.length} 镜，已通过禁用红线与时长守恒校验）。`,
    shots: durations.map((seconds, index) => ({
      ...templates[index % templates.length],
      seconds,
    })),
  };
}

function handleApi(req, res, url) {
  const { pathname, searchParams } = url;
  const method = req.method || "GET";

  // 1. Health
  if (method === "GET" && pathname === "/health") {
    return sendJson(res, 200, { status: "ok", webResearchAvailable: true, demoMode: true });
  }

  // 2. Providers
  if (method === "GET" && pathname === "/api/v1/providers") {
    return sendJson(res, 200, { items: providers, nextCursor: null });
  }
  if (method === "POST" && pathname === "/api/v1/providers") {
    return readJson(req).then((body) => {
      const item = {
        id: randomUUID(),
        name: body.name || "自定义 Demo Provider",
        baseUrl: body.baseUrl || "https://api.openai.com/v1",
        reasoningProtocol: body.reasoningProtocol || "openai",
        hasApiKey: true,
        models: Array.isArray(body.models) ? body.models : [],
        createdAt: NOW(),
        updatedAt: NOW(),
      };
      providers.push(item);
      return sendJson(res, 201, item);
    });
  }
  if (method === "POST" && pathname === "/api/v1/providers/discover-models") {
    return sendJson(res, 200, {
      models: ["gpt-5-mini", "gpt-image-1.5", "gemini-nano-banana-3", "doubao-seedance-1-0-pro"],
      latencyMs: 36,
    });
  }
  const providerTestMatch = /^\/api\/v1\/providers\/([^/]+)\/test$/.exec(pathname);
  if (method === "POST" && providerTestMatch) {
    return readJson(req).then((body) =>
      sendJson(res, 200, {
        ok: true,
        providerId: decodeURIComponent(providerTestMatch[1]),
        modelId: body.modelId || "gpt-5-mini",
        kind: body.kind || "reasoning",
        latencyMs: 52,
        modelAvailable: true,
      }),
    );
  }
  const providerIdMatch = /^\/api\/v1\/providers\/([^/]+)$/.exec(pathname);
  if (providerIdMatch) {
    const id = decodeURIComponent(providerIdMatch[1]);
    const idx = providers.findIndex((p) => p.id === id);
    if (method === "PATCH") {
      return readJson(req).then((body) => {
        if (idx < 0) return sendJson(res, 404, { error: { code: "NOT_FOUND", message: "Provider 不存在" } });
        providers[idx] = { ...providers[idx], ...body, id, updatedAt: NOW() };
        return sendJson(res, 200, providers[idx]);
      });
    }
    if (method === "DELETE") {
      if (idx >= 0) providers.splice(idx, 1);
      res.writeHead(204);
      res.end();
      return;
    }
  }

  // 3. Models
  if (method === "GET" && pathname === "/api/v1/models") {
    return sendJson(res, 200, { items: models, nextCursor: null });
  }
  if (method === "POST" && pathname === "/api/v1/models") {
    return readJson(req).then((body) => {
      const id = randomUUID();
      const created = {
        id,
        name: body.name || `新模特 ${models.length + 1}`,
        spec: body.spec || models[0].spec,
        notes: body.notes || "",
        hasReferenceFace: true,
        referenceFaceUrl: `/api/v1/files/models/${id}`,
        selectedPortrait: { id: `portrait-${id}`, url: `/api/v1/files/models/${id}` },
        portraitCount: 1,
        createdAt: NOW(),
        updatedAt: NOW(),
      };
      putBlob(
        `model:${id}`,
        renderStudioSvg({
          title: `模特 · ${created.name}`,
          subtitle: created.notes || "FramePilot 模特库角色档案",
          badge: "MODEL CAST",
          accent: "#38bdf8",
          ratio: "9:16",
        }),
        "image/svg+xml; charset=utf-8",
      );
      models.unshift(created);
      return sendJson(res, 201, created);
    });
  }
  const modelIdMatch = /^\/api\/v1\/models\/([^/]+)$/.exec(pathname);
  if (method === "DELETE" && modelIdMatch) {
    const id = decodeURIComponent(modelIdMatch[1]);
    const idx = models.findIndex((m) => m.id === id);
    if (idx >= 0) models.splice(idx, 1);
    res.writeHead(204);
    res.end();
    return;
  }

  // 4. Projects CRUD & SSE
  if (method === "GET" && pathname === "/api/v1/projects") {
    const archived = searchParams.get("archived") === "true";
    const items = projects
      .filter((p) => (archived ? Boolean(p.archivedAt) : !p.archivedAt))
      .map(projectSummary);
    return sendJson(res, 200, { items, nextCursor: null });
  }
  if (method === "POST" && pathname === "/api/v1/projects") {
    return readJson(req).then((body) => {
      const id = randomUUID();
      const created = {
        id,
        name: String(body.name || "未命名项目").trim(),
        category: body.category ?? null,
        productDescription: body.productDescription ?? null,
        verifiedFacts: Array.isArray(body.verifiedFacts) ? body.verifiedFacts : [],
        prohibitedClaims: Array.isArray(body.prohibitedClaims) ? body.prohibitedClaims : ["医用级"],
        brandGuidelines: body.brandGuidelines ?? {},
        platformTargets: Array.isArray(body.platformTargets) ? body.platformTargets : ["DOUYIN"],
        targetMarket: body.targetMarket ?? "CHINA_MAINLAND",
        copyLanguage: body.copyLanguage ?? "zh-CN",
        promptLanguage: body.promptLanguage ?? "CHINESE",
        reasoningProviderId: body.reasoningProviderId ?? PROVIDER_OPENAI_ID,
        reasoningModelId: body.reasoningModelId ?? "gpt-5-mini",
        imageProviderId: body.imageProviderId ?? PROVIDER_GEMINI_ID,
        imageModelId: body.imageModelId ?? "gemini-nano-banana-3",
        defaultMode: body.defaultMode ?? "CREATIVE",
        imageResolution: body.imageResolution ?? "1K",
        imageAspectRatio: body.imageAspectRatio ?? "AUTO",
        candidatesPerType: body.candidatesPerType ?? 1,
        webResearchEnabled: Boolean(body.webResearchEnabled),
        archivedAt: null,
        createdAt: NOW(),
        updatedAt: NOW(),
        assets: [],
        storyboard: null,
        items: [],
        outputs: [],
        jobs: [],
      };
      projects.unshift(created);
      while (projects.length > MAX_PROJECTS) projects.pop();
      return sendJson(res, 201, projectSummary(created));
    });
  }

  const projectEventsMatch = /^\/api\/v1\/projects\/([^/]+)\/events$/.exec(pathname);
  if (method === "GET" && projectEventsMatch) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    });
    res.write(": connected\n\n");
    const timer = setInterval(() => {
      if (!res.writableEnded) res.write(": ping\n\n");
    }, 20000);
    req.on("close", () => clearInterval(timer));
    return;
  }

  const projectMatch = /^\/api\/v1\/projects\/([^/]+)$/.exec(pathname);
  if (projectMatch) {
    const id = decodeURIComponent(projectMatch[1]);
    const idx = projects.findIndex((p) => p.id === id);
    if (idx < 0) return sendJson(res, 404, { error: { code: "NOT_FOUND", message: "项目不存在" } });
    if (method === "GET") {
      return sendJson(res, 200, projectSummary(projects[idx]));
    }
    if (method === "PATCH") {
      return readJson(req).then((body) => {
        const cur = projects[idx];
        projects[idx] = {
          ...cur,
          ...body,
          id: cur.id,
          archivedAt:
            typeof body.archived === "boolean" ? (body.archived ? NOW() : null) : cur.archivedAt,
          updatedAt: NOW(),
        };
        return sendJson(res, 200, projectSummary(projects[idx]));
      });
    }
    if (method === "DELETE") {
      projects.splice(idx, 1);
      res.writeHead(204);
      res.end();
      return;
    }
  }

  // 5. Assets Upload & Delete
  const projectAssetsMatch = /^\/api\/v1\/projects\/([^/]+)\/assets$/.exec(pathname);
  if (method === "POST" && projectAssetsMatch) {
    const projectId = decodeURIComponent(projectAssetsMatch[1]);
    const project = projects.find((p) => p.id === projectId);
    if (!project) return sendJson(res, 404, { error: { code: "NOT_FOUND", message: "项目不存在" } });
    return readRawBody(req, MAX_UPLOAD_BYTES).then((raw) => {
      const parsed = parseMultipartFile(raw, req.headers["content-type"]);
      const assetId = randomUUID();
      const mimeType = parsed?.mimeType || "image/svg+xml; charset=utf-8";
      const originalName = parsed?.filename || `上传素材-${project.assets.length + 1}.png`;
      const data =
        parsed?.data && parsed.data.length > 0
          ? parsed.data
          : renderStudioSvg({ title: originalName, subtitle: "用户上传演示素材", badge: "UPLOADED", ratio: "1:1" });
      putBlob(`asset:${assetId}`, data, mimeType);
      const asset = {
        id: assetId,
        projectId,
        role: "PRODUCT_TRUTH",
        kind: "PRODUCT",
        storagePath: `demo/${assetId}`,
        hash: assetId.slice(0, 8),
        originalName,
        mimeType,
        width: 1024,
        height: 1024,
        url: `/api/v1/files/assets/${assetId}`,
        createdAt: NOW(),
      };
      project.assets.unshift(asset);
      project.updatedAt = NOW();
      return sendJson(res, 201, asset);
    });
  }

  const fromLibraryMatch = /^\/api\/v1\/projects\/([^/]+)\/assets\/from-library$/.exec(pathname);
  if (method === "POST" && fromLibraryMatch) {
    const projectId = decodeURIComponent(fromLibraryMatch[1]);
    const project = projects.find((p) => p.id === projectId);
    if (!project) return sendJson(res, 404, { error: { code: "NOT_FOUND", message: "项目不存在" } });
    const asset = {
      id: randomUUID(),
      projectId,
      role: "STYLE_REFERENCE",
      kind: "REFERENCE",
      storagePath: "demo/library-ref",
      hash: "seed-ref-2",
      originalName: "资产库复用素材.webp",
      mimeType: "image/webp",
      width: 1200,
      height: 1200,
      url: `/api/v1/files/assets/asset-camera-2`,
      createdAt: NOW(),
    };
    project.assets.push(asset);
    return sendJson(res, 201, asset);
  }

  const assetDeleteMatch = /^\/api\/v1\/assets\/([^/]+)$/.exec(pathname);
  if (method === "DELETE" && assetDeleteMatch) {
    const assetId = decodeURIComponent(assetDeleteMatch[1]);
    for (const p of projects) p.assets = p.assets.filter((a) => a.id !== assetId);
    res.writeHead(204);
    res.end();
    return;
  }

  // 6. Canvas Jobs (真实异步状态机 + Agent Harness 护栏演示)
  const canvasJobPostMatch = /^\/api\/v1\/projects\/([^/]+)\/canvas-jobs$/.exec(pathname);
  if (method === "POST" && canvasJobPostMatch) {
    const projectId = decodeURIComponent(canvasJobPostMatch[1]);
    const project = projects.find((p) => p.id === projectId);
    if (!project) return sendJson(res, 404, { error: { code: "NOT_FOUND", message: "项目不存在" } });
    return readJson(req).then((input) => {
      const provider = providers.find((p) => p.id === input.providerId);
      const model = provider?.models.find((m) => m.id === input.modelId);
      const supported =
        model &&
        (input.kind === "video"
          ? model.videoProtocol === "ark"
          : input.kind === "image"
            ? model.imageApiKind === "gemini" || model.imageApiKind === "openai_images"
            : !model.videoProtocol && !model.imageApiKind && !model.segmentationProtocol);
      if (!supported) {
        return sendJson(res, 422, {
          error: { code: "CAPABILITY_UNSUPPORTED", message: "请在设置中选择与节点类型匹配的模型" },
        });
      }
      if (input.kind === "video" && !input.source) {
        return sendJson(res, 400, {
          error: { code: "VALIDATION_ERROR", message: "请先连接首帧图片" },
        });
      }

      const jobId = randomUUID();
      const job = {
        id: jobId,
        projectId,
        storyboardItemId: null,
        type: "CANVAS",
        status: "QUEUED",
        progress: 10,
        retryable: false,
        input,
        requestFingerprint: `demo-${jobId}`,
        providerId: input.providerId,
        modelId: input.modelId,
        estimatedCost: { status: "UNKNOWN", unit: "demo-mode" },
        actualCost: null,
        cancelRequested: false,
        error: null,
        createdAt: NOW(),
        updatedAt: NOW(),
      };
      jobs.set(jobId, job);

      setTimeout(() => {
        const live = jobs.get(jobId);
        if (!live || live.cancelRequested) return;
        live.status = "RUNNING";
        live.progress = 55;
        live.updatedAt = NOW();
      }, 320);

      setTimeout(() => {
        const live = jobs.get(jobId);
        if (!live || live.cancelRequested) return;

        if (input.kind === "script") {
          const hitClaim = (project.prohibitedClaims ?? []).find(
            (w) => w.trim() && String(input.prompt || "").includes(w.trim()),
          );
          if (hitClaim) {
            live.status = "FAILED";
            live.progress = 100;
            live.error = { message: `剧本包含禁用声明「${hitClaim}」，请修改创意描述` };
            live.updatedAt = NOW();
            return;
          }
          canvasScripts.set(jobId, buildDemoScript(project, input));
        } else if (input.kind === "image") {
          const svg = renderStudioSvg({
            title: `${project.name.slice(0, 14)} · 分镜图`,
            subtitle: input.prompt,
            badge: `T2I · ${input.modelId}`,
            accent: "#a78bfa",
            ratio: input.ratio || "9:16",
          });
          putBlob(`canvas:${jobId}`, svg, "image/svg+xml; charset=utf-8");
        } else if (input.kind === "video") {
          // 演示环境返回带有合法 ftyp 头的轻量占位缓冲，前端 TvcPreviewPlayer 会无缝呈现高清首帧动效预览
          const stub = Buffer.from("\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom", "binary");
          putBlob(`canvas:${jobId}`, stub, "video/mp4");
        }

        live.status = "SUCCEEDED";
        live.progress = 100;
        live.updatedAt = NOW();
      }, 950);

      return sendJson(res, 202, job);
    });
  }

  const jobMatch = /^\/api\/v1\/jobs\/([^/]+)$/.exec(pathname);
  if (method === "GET" && jobMatch) {
    const job = jobs.get(decodeURIComponent(jobMatch[1]));
    if (!job) return sendJson(res, 404, { error: { code: "NOT_FOUND", message: "任务不存在" } });
    return sendJson(res, 200, job);
  }
  const jobCancelMatch = /^\/api\/v1\/jobs\/([^/]+)\/cancel$/.exec(pathname);
  if (method === "POST" && jobCancelMatch) {
    const job = jobs.get(decodeURIComponent(jobCancelMatch[1]));
    if (job) {
      job.cancelRequested = true;
      job.status = "FAILED";
      job.error = { message: "任务已取消" };
      return sendJson(res, 200, job);
    }
    return sendJson(res, 404, { error: { code: "NOT_FOUND", message: "任务不存在" } });
  }
  const canvasScriptMatch = /^\/api\/v1\/canvas-jobs\/([^/]+)\/script$/.exec(pathname);
  if (method === "GET" && canvasScriptMatch) {
    const script = canvasScripts.get(decodeURIComponent(canvasScriptMatch[1]));
    if (!script) return sendJson(res, 404, { error: { code: "NOT_FOUND", message: "剧本不存在" } });
    return sendJson(res, 200, script);
  }

  // 7. Media File Serving (Assets / Outputs / Thumbnails / Models / Canvas)
  const canvasFileMatch = /^\/api\/v1\/files\/canvas\/([^/]+)$/.exec(pathname);
  if (method === "GET" && canvasFileMatch) {
    const entry = blobs.get(`canvas:${decodeURIComponent(canvasFileMatch[1])}`);
    if (!entry) return sendJson(res, 404, { error: { code: "NOT_FOUND", message: "画布媒体不存在" } });
    return sendBuffer(req, res, entry.buffer, entry.contentType);
  }
  const assetFileMatch = /^\/api\/v1\/files\/assets\/([^/]+)$/.exec(pathname);
  if (method === "GET" && assetFileMatch) {
    const id = decodeURIComponent(assetFileMatch[1]);
    const entry = blobs.get(`asset:${id}`) ?? blobs.get(`seed:${id}`) ?? blobs.get("seed:asset-headphones-1");
    return sendBuffer(req, res, entry.buffer, entry.contentType);
  }
  const outputFileMatch = /^\/api\/v1\/files\/outputs\/([^/]+)$/.exec(pathname);
  if (method === "GET" && outputFileMatch) {
    const id = decodeURIComponent(outputFileMatch[1]);
    const entry =
      blobs.get(`output:${id}`) ??
      (id.includes("sk") ? blobs.get("seed:asset-skincare-1") : id.endsWith("2") ? blobs.get("seed:asset-camera-2") : blobs.get("seed:asset-headphones-1"));
    return sendBuffer(req, res, entry.buffer, entry.contentType);
  }
  const thumbMatch = /^\/api\/v1\/files\/thumbnails\/([^/]+)$/.exec(pathname);
  if (method === "GET" && thumbMatch) {
    const hash = decodeURIComponent(thumbMatch[1]);
    const entry = hash.includes("sk")
      ? blobs.get("seed:asset-skincare-1")
      : hash.endsWith("2")
        ? blobs.get("seed:asset-camera-2")
        : blobs.get("seed:asset-headphones-1");
    return sendBuffer(req, res, entry.buffer, entry.contentType);
  }
  const modelFileMatch = /^\/api\/v1\/files\/models\/([^/]+)$/.exec(pathname);
  if (method === "GET" && modelFileMatch) {
    const id = decodeURIComponent(modelFileMatch[1]);
    const entry = blobs.get(`model:${id}`) ?? blobs.get(`seed:model-${id}`) ?? blobs.get(`seed:model-${MODEL_XIAOMAN_ID}`);
    return sendBuffer(req, res, entry.buffer, entry.contentType);
  }

  // 8. Storyboard / Planning / Generation / Copywriting / Templates / Suites / Library / Companion Tabs
  const storyboardMatch = /^\/api\/v1\/projects\/([^/]+)\/storyboard$/.exec(pathname);
  if (method === "GET" && storyboardMatch) {
    const project = projects.find((p) => p.id === decodeURIComponent(storyboardMatch[1]));
    return sendJson(res, 200, { storyboard: project?.storyboard ?? null, items: project?.items ?? [] });
  }
  const storyboardConfirmMatch = /^\/api\/v1\/projects\/([^/]+)\/storyboard\/confirm$/.exec(pathname);
  if (method === "POST" && storyboardConfirmMatch) {
    const project = projects.find((p) => p.id === decodeURIComponent(storyboardConfirmMatch[1]));
    if (project?.storyboard) project.storyboard.status = "CONFIRMED";
    return sendJson(res, 200, project?.storyboard ?? { status: "CONFIRMED" });
  }
  const itemPatchMatch = /^\/api\/v1\/storyboard-items\/([^/]+)$/.exec(pathname);
  if (method === "PATCH" && itemPatchMatch) {
    const itemId = decodeURIComponent(itemPatchMatch[1]);
    return readJson(req).then((body) => {
      for (const p of projects) {
        const idx = p.items.findIndex((i) => i.id === itemId);
        if (idx >= 0) {
          p.items[idx] = { ...p.items[idx], ...body, id: itemId, updatedAt: NOW() };
          return sendJson(res, 200, p.items[idx]);
        }
      }
      return sendJson(res, 404, { error: { code: "NOT_FOUND", message: "分镜不存在" } });
    });
  }
  const planJobMatch = /^\/api\/v1\/projects\/([^/]+)\/planning-jobs$/.exec(pathname);
  if (method === "POST" && planJobMatch) {
    const projectId = decodeURIComponent(planJobMatch[1]);
    const project = projects.find((p) => p.id === projectId);
    const jobId = randomUUID();
    const job = {
      id: jobId,
      projectId,
      storyboardItemId: null,
      type: "PLAN",
      status: "SUCCEEDED",
      progress: 100,
      retryable: false,
      input: {},
      requestFingerprint: `plan-${jobId}`,
      providerId: PROVIDER_OPENAI_ID,
      modelId: "gpt-5-mini",
      estimatedCost: { status: "UNKNOWN", unit: "demo-mode" },
      actualCost: null,
      cancelRequested: false,
      error: null,
      createdAt: NOW(),
      updatedAt: NOW(),
    };
    if (project && project.items.length === 0) {
      project.storyboard = {
        projectId,
        version: 1,
        status: "DRAFT",
        campaignStyleLock: "现代暗调商业光影，清晰突出商品核心卖点",
        createdAt: NOW(),
        updatedAt: NOW(),
      };
      project.items = BUILTIN_TEMPLATES.items.map((tpl, idx) => ({
        id: randomUUID(),
        projectId,
        storyboardVersion: 1,
        assetType: tpl.id,
        displayName: tpl.name,
        templateVariant: null,
        candidateCount: 1,
        imageProviderId: PROVIDER_GEMINI_ID,
        imageModelId: "gemini-nano-banana-3",
        imageResolution: "1K",
        imageAspectRatio: "AUTO",
        referencedAssets: project.assets[0] ? [project.assets[0].id] : [],
        mode: "CREATIVE",
        status: "DRAFT",
        promptInstruction: `${project.name} · ${tpl.name}，自然电影棚拍光影`,
        compiledPrompt: null,
        factClaims: project.verifiedFacts.slice(0, 1),
        riskFlags: [],
        sortOrder: idx,
        createdAt: NOW(),
        updatedAt: NOW(),
      }));
    }
    jobs.set(jobId, job);
    return sendJson(res, 202, job);
  }
  const genJobMatch = /^\/api\/v1\/projects\/([^/]+)\/generation-jobs$/.exec(pathname);
  if (method === "POST" && genJobMatch) {
    const projectId = decodeURIComponent(genJobMatch[1]);
    const project = projects.find((p) => p.id === projectId);
    return readJson(req).then((body) => {
      const ids = Array.isArray(body.storyboardItemIds) ? body.storyboardItemIds : [];
      const createdJobs = ids.map((itemId) => {
        const jobId = randomUUID();
        const outId = randomUUID();
        const item = project?.items.find((i) => i.id === itemId);
        if (project && item) {
          item.status = "GENERATED";
          putBlob(
            `output:${outId}`,
            renderStudioSvg({
              title: `${project.name.slice(0, 12)} · ${item.displayName}`,
              subtitle: item.promptInstruction,
              badge: "DEMO SUITE",
              accent: "#f97316",
              ratio: "1:1",
            }),
            "image/svg+xml; charset=utf-8",
          );
          project.outputs.unshift({
            id: outId,
            projectId,
            storyboardItemId: itemId,
            jobId,
            storagePath: `demo/${outId}`,
            hash: outId.slice(0, 8),
            candidateIndex: 1,
            url: `/api/v1/files/outputs/${outId}`,
            createdAt: NOW(),
          });
        }
        const job = {
          id: jobId,
          projectId,
          storyboardItemId: itemId,
          type: "GENERATE",
          status: "SUCCEEDED",
          progress: 100,
          retryable: false,
          input: {},
          requestFingerprint: `gen-${jobId}`,
          providerId: PROVIDER_GEMINI_ID,
          modelId: "gemini-nano-banana-3",
          estimatedCost: { status: "UNKNOWN", unit: "demo-mode" },
          actualCost: null,
          cancelRequested: false,
          error: null,
          createdAt: NOW(),
          updatedAt: NOW(),
        };
        jobs.set(jobId, job);
        return job;
      });
      return sendJson(res, 202, { jobs: createdJobs });
    });
  }

  if (method === "GET" && /^\/api\/v1\/projects\/[^/]+\/planning-config-snapshots$/.test(pathname)) {
    return sendJson(res, 200, []);
  }
  const copyJobMatch = /^\/api\/v1\/projects\/([^/]+)\/copywriting-jobs$/.exec(pathname);
  if (method === "POST" && copyJobMatch) {
    const projectId = decodeURIComponent(copyJobMatch[1]);
    const jobId = randomUUID();
    const job = {
      id: jobId,
      projectId,
      storyboardItemId: null,
      type: "COPYWRITE",
      status: "SUCCEEDED",
      progress: 100,
      retryable: false,
      input: { target: "PRODUCT_DESCRIPTION" },
      requestFingerprint: `copy-${jobId}`,
      providerId: PROVIDER_OPENAI_ID,
      modelId: "gpt-5-mini",
      estimatedCost: { status: "UNKNOWN", unit: "demo-mode" },
      actualCost: null,
      cancelRequested: false,
      error: null,
      createdAt: NOW(),
      updatedAt: NOW(),
    };
    jobs.set(jobId, job);
    return sendJson(res, 202, job);
  }
  const copyResultMatch = /^\/api\/v1\/copywriting-jobs\/([^/]+)\/result$/.exec(pathname);
  if (method === "GET" && copyResultMatch) {
    const job = jobs.get(decodeURIComponent(copyResultMatch[1]));
    const project = projects.find((p) => p.id === job?.projectId) ?? projects[0];
    return sendJson(res, 200, {
      jobId: decodeURIComponent(copyResultMatch[1]),
      projectId: project.id,
      target: "PRODUCT_DESCRIPTION",
      content: `产品名称：${project.name}\n核心卖点：\n${(project.verifiedFacts ?? ["轻便实用"]).map((f) => `- ${f}`).join("\n")}\n适用场景：都市通勤与日常高频使用`,
      createdAt: NOW(),
    });
  }
  const exportJobMatch = /^\/api\/v1\/projects\/([^/]+)\/export-jobs$/.exec(pathname);
  if (method === "POST" && exportJobMatch) {
    const projectId = decodeURIComponent(exportJobMatch[1]);
    const jobId = randomUUID();
    const exportId = randomUUID();
    const job = {
      id: jobId,
      projectId,
      storyboardItemId: null,
      type: "EXPORT",
      status: "SUCCEEDED",
      progress: 100,
      retryable: false,
      input: {},
      requestFingerprint: `exp-${jobId}`,
      providerId: null,
      modelId: null,
      estimatedCost: { status: "UNKNOWN", unit: "local-storage" },
      actualCost: null,
      cancelRequested: false,
      error: null,
      createdAt: NOW(),
      updatedAt: NOW(),
    };
    jobs.set(jobId, job);
    return sendJson(res, 202, {
      job,
      export: {
        id: exportId,
        projectId,
        jobId,
        status: "SUCCEEDED",
        storagePath: `demo/export-${exportId}.zip`,
        downloadUrl: `/api/v1/files/exports/${exportId}`,
        createdAt: NOW(),
      },
    });
  }
  if (method === "GET" && /^\/api\/v1\/exports\/[^/]+$/.test(pathname)) {
    const id = decodeURIComponent(pathname.split("/").pop());
    return sendJson(res, 200, {
      id,
      projectId: projects[0].id,
      jobId: id,
      status: "SUCCEEDED",
      storagePath: `demo/export-${id}.zip`,
      downloadUrl: `/api/v1/files/exports/${id}`,
      createdAt: NOW(),
    });
  }
  if (method === "GET" && /^\/api\/v1\/files\/exports\/[^/]+$/.test(pathname)) {
    // 最小合法空 ZIP 尾标（End of Central Directory）
    const emptyZip = Buffer.from([
      0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    return sendBuffer(req, res, emptyZip, "application/zip");
  }
  if (method === "GET" && pathname === "/api/v1/ecom-templates") {
    return sendJson(res, 200, BUILTIN_TEMPLATES);
  }
  if (method === "GET" && pathname === "/api/v1/user-templates") {
    return sendJson(res, 200, { items: userTemplates, nextCursor: null });
  }
  if (method === "POST" && pathname === "/api/v1/user-templates") {
    return readJson(req).then((body) => {
      const created = {
        id: `custom-${randomUUID().slice(0, 8)}`,
        name: body.name || "自定义模板",
        prompt: body.prompt || "",
        defaultSize: body.defaultSize || "1024x1024",
        supportsImageReference: body.supportsImageReference ?? true,
        createdAt: NOW(),
        updatedAt: NOW(),
      };
      userTemplates.unshift(created);
      return sendJson(res, 201, created);
    });
  }
  if (method === "GET" && pathname === "/api/v1/suites") {
    return sendJson(res, 200, {
      items: [],
      nextCursor: null,
      total: 0,
      l1Counts: {},
      originCounts: { builtin: 0, user: 0 },
    });
  }
  if (method === "GET" && pathname === "/api/v1/suite-categories") {
    return sendJson(res, 200, { l1: [], l2: {} });
  }
  if (method === "GET" && pathname === "/api/v1/library-assets") {
    const items = projects.flatMap((p) =>
      p.assets.map((a) => ({
        id: `asset:${a.id}`,
        source: "UPLOADED",
        kind: a.kind,
        name: a.originalName,
        projectId: p.id,
        projectName: p.name,
        mimeType: a.mimeType,
        hash: a.hash,
        width: a.width,
        height: a.height,
        url: a.url,
        thumbnailUrl: `/api/v1/files/thumbnails/${a.hash}`,
        createdAt: a.createdAt,
        role: a.role,
      })),
    );
    return sendJson(res, 200, { items, nextCursor: null, total: items.length });
  }
  if (method === "GET" && pathname === "/api/v1/search-sources") {
    return sendJson(res, 200, { items: [] });
  }
  if (method === "GET" && pathname === "/api/v1/patterns") {
    return sendJson(res, 200, { items: [], nextCursor: null });
  }
  if (method === "GET" && pathname === "/api/v1/pod/print-specs") {
    return sendJson(res, 200, { items: [] });
  }
  if (method === "GET" && pathname === "/api/v1/pattern-drafts") {
    return sendJson(res, 200, { items: [], nextCursor: null });
  }
  if (method === "GET" && pathname === "/api/v1/suite-forge-jobs") {
    return sendJson(res, 200, { items: [] });
  }

  return sendJson(res, 404, {
    error: { code: "NOT_FOUND", message: `在线演示服务暂未启用该接口：${method} ${pathname}` },
  });
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname).replace(/^\/+/, "");
  if (!rel) rel = "index.html";
  let target = path.resolve(PUBLIC_DIR, rel);
  if (!target.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  if (!existsSync(target) || statSync(target).isDirectory()) {
    target = path.join(PUBLIC_DIR, "index.html");
  }
  if (!existsSync(target)) {
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("FramePilot demo frontend build not found. Run: pnpm build:demo");
    return;
  }
  const ext = path.extname(target).toLowerCase();
  const data = readFileSync(target);
  const cacheControl = rel.startsWith("assets/")
    ? "public, max-age=31536000, immutable"
    : "no-cache";
  res.writeHead(200, {
    "Content-Type": MIME_BY_EXT[ext] || "application/octet-stream",
    "Content-Length": data.length,
    "Cache-Control": cacheControl,
  });
  res.end(data);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (url.pathname === "/health" || url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }
    serveStatic(req, res, url.pathname);
  } catch (error) {
    const status = error?.statusCode || 500;
    if (!res.headersSent) {
      sendJson(res, status, {
        error: { code: "DEMO_ERROR", message: error?.message || "服务内部错误" },
      });
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`FramePilot Cloud Run Demo listening on http://${HOST}:${PORT}`);
  console.log(`Serving frontend from: ${PUBLIC_DIR}`);
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
  });
}
