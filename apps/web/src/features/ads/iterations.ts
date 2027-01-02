import { compareMaterial, currentResult, sumMetrics } from "@ecomgen/contracts";
import { cpa, money, type Plan } from "./delivery";
import { settingsFor } from "./strategy";

export type Iteration = NonNullable<Plan["iterations"]>[number];

/** 截止日期和日报均采用北京时间。 */
export function businessDate() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
}

export function progress(plan: Plan, task: Iteration, variant?: Plan) {
  if (!task.variant) {
    if (task.delivered) return "待回传";
    return task.due < businessDate() ? "已逾期" : "待制作";
  }
  const snapshot = variant && compareMaterial(plan, variant).snapshot;
  if (task.result) return snapshot && currentResult(task.result, snapshot) ? "已复查" : "数据已修订";
  return snapshot ? "待复查" : "待补数据";
}

/** 相邻两个三日窗口用于筛查波动。阈值只触发复盘，不自动修改投放。 */
export function signal(plan: Plan) {
  const report = plan.report;
  if (!report?.daily?.length) return;
  const { target, minimum } = settingsFor(plan).strategy;
  if (report.orders === null || report.daily.some(d => !d.attributed)) return { title: "订单归因中", detail: "补齐成交字段并确认归因" };
  if (!target || !minimum) return;
  if (!report.orders && report.spend >= 2 * target) return { title: "消耗未成交", detail: `已花费 ${money(report.spend)}，达到目标单价的两倍` };
  const reasons: string[] = [];
  if (report.orders >= minimum && report.spend > target * report.orders) {
    reasons.push(`每单 ${cpa(report)}，超目标总额 ${money(Math.round((report.spend - target * report.orders) * 100) / 100)}`);
  }
  const days = report.daily.slice(-6);
  if (days.length === 6 && Date.parse(days[5]!.date) - Date.parse(days[0]!.date) === 5 * 86400000) {
    const a = sumMetrics(days.slice(0, 3)), b = sumMetrics(days.slice(3));
    if (Math.min(a.views, b.views) >= 1000) {
      if (a.clicks && b.clicks / b.views <= 0.8 * a.clicks / a.views) reasons.push("最近三天点击率较前三天下降至少 20%");
      if (a.orders && a.orders >= minimum && b.orders && b.orders >= minimum && a.spend &&
          b.spend / b.orders >= 1.2 * a.spend / a.orders) reasons.push("最近三天成交成本较前三天上涨至少 20%");
    }
  }
  if (reasons.length) return { title: reasons[0]!.startsWith("每单") ? "成交成本偏高" : "素材表现波动", detail: reasons.join(" · ") };
}
