import { dayIssue, materialCreative, materialKey, sumMetrics } from "@ecomgen/contracts";
import { parseDay } from "./dailyReports";
import type { DailyReport, Plan } from "./delivery";

export const columns = {
  日期: ["时间", "统计日期", "stat_datetime", "stat_date"],
  广告主ID: ["账户ID", "广告账户ID", "advertiser_id"],
  计划ID: ["广告计划ID", "广告ID", "ad_id"],
  素材ID: ["视频ID", "material_id", "视频素材ID"],
  消耗: ["消耗金额", "总消耗", "广告消耗", "stat_cost"],
  曝光量: ["展示次数", "展示量", "曝光次数", "show_cnt"],
  点击量: ["点击数", "点击次数", "click_cnt"],
  订单: ["成交订单", "成交订单数", "支付订单数", "pay_order_count"],
  成交额: ["成交金额", "支付金额", "支付GMV", "pay_order_amount"],
  退款额: ["退款金额"], 归因完成: ["已归因"], 素材名称: ["视频名称", "material_name"],
  计划名称: ["广告计划名称", "ad_name"], 受众: ["人群", "定向人群"], 广告文案: ["文案", "广告标题"],
  起播: ["播放数", "起播次数", "播放次数"], "3秒观看": ["3秒播放量", "3秒播放次数"],
  "8秒观看": ["8秒播放量", "8秒播放次数"], 完播: ["完播次数", "完播量"], 观看曲线: [],
  本地计划ID: ["FramePilot计划ID"],
};
export type Column = keyof typeof columns;
export const names = Object.keys(columns) as Column[];
export const required = names.slice(0, 7);
export type Mapping = Partial<Record<Column, number>>;
export interface ImportOptions {
  product: string;
  target: number | null;
  price: number | null;
  cost: number | null;
  windowDays: number | null;
  attributed: boolean;
  comparable: boolean;
  destination: string;
  time: string;
  bidding: string;
  audience: string;
  copy: string;
}

export function suggestMapping(headers: string[]) {
  const normalize = (name: string) => name.replace(/\s|[（(]元[）)]/g, "").toLowerCase();
  const mapping: Mapping = {};
  for (const name of names) {
    const matches = [name, ...columns[name]].map(normalize);
    const indices = headers.flatMap((header, i) => matches.includes(normalize(header)) ? [i] : []);
    if (indices.length === 1) mapping[name] = indices[0];
  }
  return mapping;
}

function dateValue(value: string) {
  if (/^\d{5}$/.test(value)) return new Date((Number(value) - 25569) * 86400000).toISOString().slice(0, 10);
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?: 00:00:00)?$/.exec(value);
  return match ? `${match[1]}-${match[2]!.padStart(2, "0")}-${match[3]!.padStart(2, "0")}` : value;
}

function numeric(value: string) {
  const raw = value.replace(/^[¥￥]\s*/, "");
  return /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw) ? raw.replaceAll(",", "") : raw;
}

/** 一行对应广告主、计划、素材、自然日。仅用精确编号更新，名称只用于展示。 */
export function prepareMaterials(rows: string[][], mapping: Mapping, options: ImportOptions, plans: Plan[]) {
  if (rows.length < 2 || rows.length > 10001) throw Error("请导入表头和 1 至 10000 行素材日报");
  const missing = required.filter(name => mapping[name] === undefined);
  if (missing.length) throw Error("请选择对应列：" + missing.join("、"));
  const indices = Object.values(mapping).filter(i => i !== undefined);
  if (new Set(indices).size !== indices.length) throw Error("同一列只能映射到一个字段");
  const { target, price, windowDays, cost } = options;
  const product = options.product.trim();
  if (!product || !windowDays || !Number.isInteger(windowDays) || windowDays < 1 || windowDays > 90) throw Error("请填写商品标识和 1 至 90 天的归因窗口");
  if (!target || target <= 0 || target > 1e6 || (cost != null && cost < 0) || (price != null && price <= 0)) throw Error("请检查目标成交成本、单价和每单成本");
  if (options.comparable && (!price || !options.destination.trim() || !options.time.trim() || !options.bidding.trim())) {
    throw Error("请填写对照组的单价、商品链接或落地页编号、时段和出价条件");
  }
  const shared = new Map(plans.flatMap(p => p.material?.videoHash ? [[materialCreative(p.material), p.material] as const] : []));
  const existing = new Map(plans.flatMap(p => p.material ? [[materialKey(p.material), p] as const] : []));
  const planTotals = new Set(plans.flatMap(p => {
    const scope = p.report?.daily?.[0]?.qianchuan;
    return scope ? [scope.advertiserId + "/" + scope.adId] : [];
  }));
  const byId = new Map(plans.map(p => [p.id, p]));
  const groups = new Map<string, { plan: Plan; dates: Map<string, DailyReport>; incoming: Set<string> }>();
  const linked = new Set<string>();
  let added = 0, corrected = 0, identical = 0, pending = 0;
  const batch: DailyReport[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i]!;
    const line = i + 1;
    const fail = (reason: string): never => { throw Error(`第 ${line} 行${reason}`); };
    if (row.length !== rows[0]!.length) fail("列数与表头不符");
    const get = (key: Column) => row[mapping[key] ?? -1]?.trim() ?? "";
    function id(key: Column) {
      const raw = get(key).replace(/^'/, "");
      if (!/^[1-9]\d{0,19}$/.test(raw)) fail(`「${key}」应为完整数字文本，请排除汇总行和科学计数法`);
      return raw;
    }
    const advertiserId = id("广告主ID"), adId = id("计划ID"), materialId = id("素材ID");
    if (planTotals.has(advertiserId + "/" + adId)) fail("已采用千川整计划数据，导入明细会重复计费");
    const material = { advertiserId, adId, materialId, windowDays, zone: "Asia/Shanghai" as const, name: get("素材名称") || "素材 " + materialId };
    const key = materialKey(material);
    const localId = get("本地计划ID");
    const source = existing.get(key) ?? (localId ? byId.get(localId) : undefined);
    if (localId && source?.id !== localId) fail("本地计划 ID 不存在或已与其他记录关联");
    if (source && !source.material && (source.report || !source.account.startsWith("dy-") || source.goal !== "商品成交")) fail("只可关联尚未录入报表的抖音商品成交计划");
    if (source?.material && (materialKey(source.material) !== key || source.material.windowDays !== windowDays)) fail("与已有素材或归因窗口冲突");
    if (source?.business?.product && source.business.product !== product) fail("商品与历史记录不符，请按商品拆分");
    const audience = get("受众") || options.audience.trim(), copy = get("广告文案") || options.copy.trim();
    if (Math.max(material.name.length, get("计划名称").length, audience.length, copy.length) > 500) fail("名称、受众或文案过长");
    let group = groups.get(key);
    if (!group) {
      if (source && linked.has(source.id)) fail("同一本地计划不能绑定多条素材");
      if (source) linked.add(source.id);
      const other = shared.get(materialCreative(material));
      const plan: Plan = source ? { ...source } : {
        id: crypto.randomUUID(), name: `${get("计划名称") || adId} · ${material.name}`, creativeId: materialCreative(material),
        material, goal: "商品成交", account: "dy-a", budget: 0, status: "草稿", audience, copy, targetCost: target,
      };
      plan.material = source?.material ?? { ...material, videoHash: other?.videoHash, transcript: other?.transcript };
      const business = source?.business;
      if (source?.material && source.targetCost !== target) fail(`已有目标成交成本为 ${source.targetCost} 元，请核对`);
      if (cost !== null && business?.cost != null && cost !== business.cost) fail("每单成本与历史设置不一致");
      plan.targetCost = target;
      if (plan.automation) plan.automation = { ...plan.automation, enabled: false, strategy: { ...plan.automation.strategy, target } };
      plan.status = "草稿";
      plan.audience ||= audience;
      plan.copy ||= copy;
      const placement = { channel: "信息流" as const, time: options.time.trim(), bidding: options.bidding.trim(), keywords: "" };
      if (options.comparable && (!plan.audience.trim() || !plan.copy.trim())) fail("请补充实际受众和文案，无文案时明确填「无」");
      if (options.comparable && ((business?.destination && business.destination !== options.destination.trim()) ||
        (plan.placement && (plan.placement.channel !== placement.channel || plan.placement.time !== placement.time ||
          plan.placement.bidding !== placement.bidding)))) fail("落地页或投放条件与历史记录不一致");
      if (options.comparable) plan.placement = placement;
      plan.business = { product, destination: options.comparable ? options.destination.trim() : business?.destination ?? "",
        price: business?.price ?? price, cost: business?.cost ?? cost, profit: null, mode: "手动设置",
        tracking: business?.tracking ?? false, inventory: business?.inventory ?? false };
      if (plan.creativeId.startsWith("material:") && plan.creativeId !== materialCreative(material)) fail("本地草稿对应其他平台素材");
      group = { plan, dates: new Map(source?.report?.daily?.map(d => [d.date, d])), incoming: new Set() };
      groups.set(key, group);
    }
    const { plan, dates, incoming } = group;
    if (localId && plan.id !== localId) fail("同一素材对应的本地计划不一致");
    if ((audience && audience !== plan.audience) || (copy && copy !== plan.copy) ||
        (price != null && plan.business?.price != null && price !== plan.business.price)) fail("受众、文案或单价变化，请按版本拆分并核实编号");
    const date = dateValue(get("日期"));
    if (incoming.has(date)) fail("同一计划、素材和日期重复，请先合并明细");
    incoming.add(date);
    const prior = dates.get(date);
    const flag = get("归因完成") || (options.attributed || prior?.attributed ? "是" : "否");
    if (flag === "是" && (!get("订单") || !get("成交额"))) fail("成交数据缺失时请将归因完成设为否");
    const day = parseDay(["", "", date, ...(["消耗", "曝光量", "点击量", "订单", "成交额"] as const).map(k => numeric(get(k))),
      flag, ...(["起播", "3秒观看", "8秒观看", "完播", "退款额"] as const).map(k => numeric(get(k))), get("观看曲线")], line);
    if (prior) {
      if (day.refund === undefined && prior.refund !== undefined) day.refund = prior.refund;
      if (!day.curve && prior.curve) day.curve = prior.curve;
      if (prior.retention && !day.retention) day.retention = prior.retention;
      if (prior.orders !== null && day.orders === null || prior.sales !== null && day.sales === null) fail("缺少此前已回传的成交字段，请补齐后再修订");
    }
    const issue = dayIssue(day);
    if (issue) fail(issue);
    if (!day.attributed) pending++;
    if (!prior) added++;
    else if (JSON.stringify(prior) === JSON.stringify(day)) identical++;
    else corrected++;
    dates.set(date, day);
    batch.push(day);
  }
  const updates = new Map<string, Plan>();
  for (const { plan, dates } of groups.values()) {
    const daily = [...dates.values()].sort((a, b) => a.date.localeCompare(b.date));
    const report = { ...sumMetrics(daily), daily };
    if (plan.material?.analysisJob && JSON.stringify(byId.get(plan.id)?.report?.daily) !== JSON.stringify(daily)) {
      plan.material = { ...plan.material, analysisJob: undefined };
    }
    updates.set(plan.id, { ...plan, report });
  }
  const created = [...updates.values()].filter(p => !byId.has(p.id));
  const next = [...created, ...plans.map(p => updates.get(p.id) ?? p)];
  if (new Blob([JSON.stringify(next)]).size > 15_900_000) throw Error("项目数据接近容量上限，请按商品或季度分项目管理");
  return { next, added, corrected, identical, pending, created: created.length, items: [...updates.values()], totals: sumMetrics(batch) };
}
