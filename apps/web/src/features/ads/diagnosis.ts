import { cpa, ctr, money, type Plan, type Report } from "./delivery";
import { settingsFor } from "./strategy";

export function conversion(report: Report) {
  return report.clicks ? (report.orders / report.clicks * 100).toFixed(2) + "%" : "—";
}

/** 只在同账户、同目标、同受众的计划之间寻找候选对照，统计周期仍需人工核实。 */
export function diagnose(plan: Plan, plans: Plan[]) {
  const report = plan.report!;
  const { target, minimum } = settingsFor(plan).strategy;
  const peer = plans.find(p => p.id !== plan.id && p.account === plan.account && p.goal === plan.goal &&
    p.audience === plan.audience && p.status === "投放中" && p.report?.views && p.report.clicks &&
    p.report.orders >= (minimum ?? 1) && p.report.spend > 0);
  const baseline = peer?.report;
  const lowClicks = baseline
    ? report.clicks * baseline.views < baseline.clicks * report.views
    : report.clicks / report.views < 0.025;
  const lowConversion = baseline && report.orders * baseline.clicks < baseline.orders * report.clicks;
  const focus = lowClicks ? "开场吸引力" : lowConversion ? "点击后的转化" : "卖点表达";
  const evidence = baseline
    ? "候选对照「" + peer!.name + "」点击率 " + ctr(baseline) + "，点击后成交率 " + conversion(baseline) + "。"
    : "暂无同账户、同受众的对照计划。按本地 2.5% 点击率参考线筛查。";
  const reason = lowClicks ? "点击率偏低，优先测试开场。" : lowConversion
    ? "点击后成交率低于对照，先核对落地页与广告承诺是否一致。"
    : "现有报表不足以定位原因，先测试不同的卖点表达。";
  const brief = lowClicks ? "前 3 秒展示一个具体使用场景，再切到商品特写。保留原卖点、受众和落地页。" :
    lowConversion ? "对照商品页核实卖点，删去缺少依据的承诺。保留原开场和受众。" :
    "保留原画面和受众，先用一句话说明产品适合谁，再展示核心卖点。";
  const cost = report.orders ? "每单 " + cpa(report) + "，目标 " + money(target ?? 0) : "尚未成交，已消耗 " + money(report.spend);
  return { focus, reason, evidence, brief, cost, target: target ?? 0, minimum: minimum ?? 1 };
}

export function conclusion(before: Report, after: Report, target: number, minimum: number) {
  if (before.orders < minimum || after.orders < minimum) return "成交样本不足，继续观察";
  if (after.spend > after.orders * target) return "成交成本仍高于目标，继续优化";
  if (after.spend * before.orders >= before.spend * after.orders) return "已达成本目标，保留原版对照";
  return "成本下降且已达标，建议保留新版";
}
