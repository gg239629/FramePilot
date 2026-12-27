import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { assetPreviewUrl, outputPreviewUrl } from "../../lib/assetUrl";
import { loadProjectTvcState, shotLabel } from "../workbench/tvcStore";
import type { Approval, Strategy } from "./strategy";

export const accounts = [
  { id: "dy-a", platform: "抖音", name: "品牌旗舰店" },
  { id: "dy-b", platform: "抖音", name: "新品推广号" },
  { id: "red", platform: "小红书", name: "品牌生活馆" },
  { id: "ks", platform: "快手", name: "品牌直营店" },
] as const;
export type Account = typeof accounts[number]["id"];
export type Status = "草稿" | "投放中" | "已暂停";
export const accountFor = (id: Account) => accounts.find((account) => account.id === id)!;

export interface Creative {
  id: string;
  name: string;
  url: string;
  video: boolean;
  position?: string;
  shotId?: string;
}
export interface Report {
  spend: number;
  views: number;
  clicks: number;
  orders: number;
  sales: number;
}
export interface Optimization {
  baseline: Report;
  target: number;
  minimum: number;
  diagnosis: string;
  focus: string;
  brief: string;
  followUp?: { report: Report; sample: boolean; conclusion: string };
}
export interface BusinessGoal {
  product: string;
  destination: string;
  price: number | null;
  cost: number | null;
  profit: number | null;
  mode: "按利润计算" | "手动设置";
  tracking: boolean;
  inventory: boolean;
}
export interface Placement {
  channel: "智能投放" | "信息流" | "搜索";
  time: string;
  keywords: string;
  bidding: string;
}
export interface Plan {
  id: string;
  name: string;
  account: Account;
  status: Status;
  creativeId: string;
  budget: number;
  startDate?: string;
  endDate?: string;
  targetCost?: number;
  copy?: string;
  audience: string;
  goal: string;
  business?: BusinessGoal;
  placement?: Placement;
  report?: Report;
  note?: string;
  automation?: {
    approval: Approval;
    qualified: boolean;
    landing: boolean;
    words: string;
    enabled: boolean;
    strategy: Strategy;
    history: string[];
    rejection?: string;
    originalId?: string;
    optimization?: Optimization;
  };
}

export const samples: Creative[] = [
  { id: "trail", name: "山野越野跑鞋", url: "/trail.webp", position: "79%", video: false },
  { id: "audio", name: "无线降噪耳机", url: "/creative-tools.webp", position: "50%", video: false },
  { id: "scent", name: "暮色香水", url: "/creative-tools.webp", position: "100%", video: false },
  { id: "camera", name: "复古微单相机", url: "/creative-tools.webp", position: "0%", video: false },
];

export function projectCreatives(detail: ProjectDetail): Creative[] {
  const tvc = loadProjectTvcState(detail);
  const clips = tvc.versions.flatMap((version) => version.shots.flatMap((shot, index) => {
    if (!shot.videoUrl || shot.staleVideo || shot.reviewRequired) return [];
    return [{
      id: "clip:" + version.id + ":" + shot.id, shotId: shot.id,
      name: version.name + " · " + shotLabel(index), url: shot.videoUrl, video: true,
    }];
  }));
  return [
    ...clips,
    ...detail.outputs.map((output, index) => ({
      id: "output:" + output.id, name: "成图 " + (index + 1), url: outputPreviewUrl(output), video: false,
    })),
    ...detail.assets.filter((asset) => /^(image|video)\//.test(asset.mimeType)).map((asset) => ({
      id: "asset:" + asset.id, name: asset.originalName || "项目素材", url: assetPreviewUrl(asset),
      video: asset.mimeType.startsWith("video/"),
    })),
  ];
}

export const demoPlans: Plan[] = [
  { id: "p1", name: "越野跑鞋 · 户外人群", account: "dy-a", status: "投放中", creativeId: "trail",
    budget: 2200, audience: "户外运动", goal: "商品成交", copy: "山野跑步，轻松应对多变路面",
    report: { spend: 1840, views: 96400, clicks: 3856, orders: 78, sales: 7020 } },
  { id: "p2", name: "降噪耳机 · 通勤场景", account: "red", status: "投放中", creativeId: "audio",
    budget: 2000, audience: "数码爱好者", goal: "商品成交", report: { spend: 1280, views: 61200, clicks: 2754, orders: 54, sales: 4212 } },
  { id: "p3", name: "暮色香水 · 新品种草", account: "dy-b", status: "已暂停", creativeId: "scent",
    budget: 1500, audience: "美妆个护", goal: "商品成交", copy: "一缕木质香，陪你走进暮色",
    report: { spend: 860, views: 47000, clicks: 940, orders: 16, sales: 1088 } },
  { id: "p4", name: "复古微单 · 摄影兴趣", account: "ks", status: "投放中", creativeId: "camera",
    budget: 1800, audience: "摄影爱好者", goal: "商品成交", targetCost: 25, copy: "带上微单，记录街角的光影",
    report: { spend: 960, views: 35600, clicks: 1104, orders: 32, sales: 2880 } },
  { id: "p5", name: "越野跑鞋 · 鞋底特写", account: "dy-a", status: "投放中", creativeId: "trail",
    budget: 1200, audience: "户外运动", goal: "商品成交", copy: "从鞋底细节看越野跑鞋",
    report: { spend: 600, views: 24500, clicks: 540, orders: 12, sales: 1080 } },
];

export const emptyReport: Report = { spend: 0, views: 0, clicks: 0, orders: 0, sales: 0 };
export const planKey = (projectId: string) => "framepilot:delivery:v1:" + (projectId || "sample");

export function readPlans(projectId: string): Plan[] {
  try {
    const stored = JSON.parse(localStorage.getItem(planKey(projectId)) ?? "null");
    if (Array.isArray(stored)) return stored;
  } catch { /* 浏览器禁用存储时仍可预览 */ }
  return projectId ? [] : demoPlans;
}
export const fields = { spend: "消耗", views: "曝光量", clicks: "点击量", orders: "成交订单", sales: "成交金额" };
export const money = (value: number) => "¥" + value.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
export const number = (value: number) => value.toLocaleString("zh-CN");
export const ctr = (report: Report) => report.views ? (100 * report.clicks / report.views).toFixed(2) + "%" : "—";
export const roas = (report: Report) => report.spend ? (report.sales / report.spend).toFixed(2) : "—";
export const cpa = (report: Report) => report.orders ? money(report.spend / report.orders) : "—";

export function budgetTotal(budget: number, count: number) {
  return Math.round(budget * 100) * count / 100;
}

/** 计划按账户和素材组合展开，预算按单计划计。编辑时保留原任务的报表和备注。 */
export function buildPlans(input: {
  name: string; accounts: Account[]; creatives: string[]; budget: number; audience: string; goal: string;
  startDate?: string; endDate?: string; targetCost?: number; copy?: string;
  business?: BusinessGoal; placement?: Placement;
}, initial?: Plan): Plan[] {
  const { accounts: selected, creatives, name, ...fields } = input;
  const count = selected.length * creatives.length;
  const sameVersion = (account: Account, creativeId: string) => initial?.account === account &&
    initial.creativeId === creativeId && (initial.copy ?? "") === fields.copy &&
    initial.goal === fields.goal && initial.audience === fields.audience &&
    initial.business?.product === fields.business?.product && initial.business?.destination === fields.business?.destination;
  return selected.flatMap((account) => creatives.map((creativeId, index) => ({
    ...initial, ...fields, id: initial?.id ?? crypto.randomUUID(), account, creativeId,
    automation: sameVersion(account, creativeId) ? initial?.automation : undefined,
    status: initial && !sameVersion(account, creativeId) ? "草稿" : initial?.status ?? "草稿",
    report: initial && !sameVersion(account, creativeId) ? undefined : initial?.report,
    name: name.trim() + (count > 1 ? " · " + accountFor(account).name + " · " + (index + 1) : ""),
  })));
}

export function budgetStatus(plan: Plan) {
  if (!plan.report || !plan.budget) return;
  if (plan.report.spend > plan.budget) return "超出预算";
  if (plan.report.spend === plan.budget) return "预算用尽";
  if (plan.report.spend >= plan.budget * 0.8) return "接近预算";
}

export function totals(plans: Plan[]) {
  return plans.reduce((sum, { report }) => report ? {
    spend: sum.spend + report.spend, views: sum.views + report.views, clicks: sum.clicks + report.clicks,
    orders: sum.orders + report.orders, sales: sum.sales + report.sales,
  } : sum, emptyReport);
}

export function suggestion(report: Report) {
  if (!report.views) return "先记录曝光和点击数据，再比较不同创意的表现。";
  if (report.clicks / report.views < 0.025) return "点击率低于 2.5% 的示例阈值。试试把商品特写放在开场，保留原受众做对照。";
  if (report.spend && report.sales < report.spend * 2) return "投入产出比低于 2 的示例阈值。检查卖点和落地页是否一致，再测试新版文案。";
  return "保留当前素材作为对照，尝试只改变开场画面，比较点击率和成交成本。";
}
