import { money, samePeriod, type Plan } from "./delivery";
import { sameAdvertiser } from "@ecomgen/contracts";

export const policies = {
  抖音: { name: "巨量广告", check: "行业资质与推广内容匹配", url: "https://school.oceanengine.com/page/academy-security" },
  小红书: { name: "聚光", check: "创意已绑定对应行业资质", url: "https://ad.xiaohongshu.com/next_help/docs/57f3c5eb0a9522480b98be79901e23c6" },
  快手: { name: "磁力智投", check: "账户准入和素材授权有效", url: "https://ad.e.kuaishou.com/user-agreement" },
};

export const defaults = { target: 30, minimum: 10, rate: 10, limit: 1200, rollback: 20 };
export type Strategy = Record<keyof typeof defaults, number | null>;
export type Approval = "已通过" | "审核中" | "已拒绝" | "待核实";
export type Pair = [Plan, Plan];
export type Settings = NonNullable<Plan["automation"]>;
export const strategyFields: [keyof Strategy, string, number, number][] = [
  ["target", "目标成交成本 ¥", 0.01, 1000000],
  ["minimum", "最低成交单数", 1, 1000000],
  ["rate", "单次调拨比例 %", 1, 100],
  ["limit", "单计划上限 ¥", 0.01, 10000000],
  ["rollback", "成本涨幅回退线 %", 1, 500],
];

export function validStrategy(strategy: Strategy) {
  return strategyFields.every(([key, , min, max]) => (strategy[key] ?? 0) >= min && (strategy[key] ?? 0) <= max);
}

export function settingsFor(plan: Plan): Settings {
  if (plan.automation) return plan.automation;
  const sample = /^p[1-5]$/.test(plan.id) && !plan.business;
  const approved = sample && plan.id !== "p3";
  return {
    approval: approved ? "已通过" : sample ? "已拒绝" : "待核实",
    qualified: approved, landing: approved, enabled: approved && plan.status === "投放中",
    words: "保证见效、全网最低", history: [],
    strategy: { ...defaults, target: plan.targetCost ?? (plan.id === "p4" ? 25 : 30), limit: Math.ceil(plan.budget * 1.2) },
  };
}

export function reviewIssues(plan: Plan, settings: Settings, claims: string[], available: boolean) {
  const issues: string[] = [];
  if (!available) issues.push("素材缺失或待复核");
  if (!settings.qualified) issues.push("待核实行业资质与授权");
  if (!settings.landing) issues.push("待核实落地页与推广内容");
  if (settings.approval !== "已通过") issues.push("平台审核 · " + settings.approval);
  const terms = [...claims, ...settings.words.split(/[,，、\n]/)].map(t => t.trim()).filter(Boolean);
  const hit = terms.find(t => plan.copy?.toLowerCase().includes(t.toLowerCase()));
  if (hit) issues.push("命中禁用词「" + hit + "」");
  return issues;
}

export function launchIssues(plan: Plan, settings: Settings, claims: string[], available: boolean) {
  const issues = reviewIssues(plan, settings, claims, available);
  if (plan.startDate || plan.endDate) {
    const now = new Date();
    const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(v => String(v).padStart(2, "0")).join("-");
    if (plan.startDate && plan.startDate > today) issues.push("尚未到开始日期");
    if (plan.endDate && plan.endDate < today) issues.push("已过投放结束日期");
  }
  if (plan.business) {
    if (!plan.business.product.trim()) issues.push("请填写商品名称");
    if (!plan.business.destination.trim()) issues.push("请补充商品页或推广对象");
    if (!plan.copy?.trim()) issues.push("请补充广告文案");
    if (plan.placement?.channel === "搜索" && !plan.placement.keywords.trim()) issues.push("请补充搜索关键词");
    if (!plan.placement?.time.trim()) issues.push("请设置投放时段");
    if (plan.placement?.channel === "信息流" && !plan.audience.trim()) issues.push("请补充受众定向");
    if (!plan.business.tracking) issues.push("请确认转化追踪");
    if (plan.goal === "商品成交" && !plan.business.inventory) issues.push("请确认商品库存");
    if (plan.goal === "商品成交" && (!settings.enabled || !validStrategy(settings.strategy) || (settings.strategy.limit ?? 0) < plan.budget)) issues.push("请启用有效的预算策略");
  }
  return issues;
}

const cents = (value: number) => Math.round(value * 100);
export const cost = (plan: Plan) => plan.report?.orders ? plan.report.spend / plan.report.orders : 0;

/** 单次调拨按分计算，供给方必须保留已消耗金额，两个计划合计预算守恒。 */
export function decide(pair: Pair, strategy: Strategy, checks: string[], ready: boolean) {
  const [a, b] = pair;
  const { target, minimum, rate, limit, rollback } = strategy;
  const stop = (reason: string) => ({ reason, amount: 0, winner: 0, budgets: [a.budget, b.budget] } as const);
  if (checks.length) return stop("审核拦截");
  if (!target || !minimum || !rate || !limit || !rollback || rate > 100 || !Number.isInteger(minimum)) {
    return stop("请补全有效策略参数");
  }
  if (a.id === b.id || !sameAdvertiser(a, b)) return stop("请选择同账户的两条不同计划");
  if (a.material || b.material) return stop("导入的报表仅供复盘");
  if (a.goal !== "商品成交" || b.goal !== a.goal) return stop("仅支持商品成交目标");
  if (pair.some(p => p.status !== "投放中")) return stop("两条计划都需处于投放中");
  if (pair.some(p => p.experiment)) return stop("交叉试验期间保持预算不变");
  if (!ready) return stop("等待同周期数据与归因确认");
  if (pair.some(p => p.report?.daily?.some(d => !d.attributed))) return stop("日报归因尚未完成");
  if ((a.report?.daily || b.report?.daily) && (!a.report || !b.report || !samePeriod(a.report, b.report))) {
    return stop("请为两条计划导入日期一致的日报");
  }
  if (pair.some(p => !p.report || p.report.orders === null || p.report.sales === null || p.report.orders < minimum || p.report.spend <= 0)) return stop("等待有效消耗和足够的成交样本");
  if (pair.some(p => p.report!.spend >= p.budget)) return stop("有计划已用尽预算");
  const winner = cost(a) <= cost(b) ? 0 : 1;
  const best = pair[winner];
  const other = winner === 0 ? b : a;
  if (cost(best) > target || cost(other) <= target) return stop("需要一条计划达标，另一条超出目标成本");
  const amount = Math.min(
    Math.floor(cents(other.budget) * rate / 100),
    cents(other.budget) - cents(other.report!.spend),
    cents(limit) - cents(best.budget),
  );
  if (amount <= 0) return stop("达标计划已达到单计划预算上限");
  const delta = winner === 0 ? amount : -amount;
  const budgets = [(cents(a.budget) + delta) / 100, (cents(b.budget) - delta) / 100] as const;
  return { reason: "建议调拨 " + money(amount / 100), amount: amount / 100, winner, budgets };
}
