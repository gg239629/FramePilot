import type { DeliveryPlan } from "./delivery-schemas.js";

type Report = NonNullable<DeliveryPlan["report"]>;
type Day = NonNullable<Report["daily"]>[number];

export function sameAdvertiser(a: DeliveryPlan, b: DeliveryPlan) {
  return (a.material && b.material ? true : a.account === b.account) && a.material?.advertiserId === b.material?.advertiserId &&
    sameScope(a.report?.daily?.[0]?.qianchuan, b.report?.daily?.[0]?.qianchuan) &&
    a.material?.windowDays === b.material?.windowDays && a.material?.zone === b.material?.zone;
}

/** 平台素材 ID 跨计划稳定。未核实的投放条件不能当作相同条件。 */
export function testVariable(a: DeliveryPlan, b: DeliveryPlan) {
  const left = a.business, right = b.business;
  const placement = a.placement;
  if (!a.material || !b.material || a.id === b.id || !sameAdvertiser(a, b) || a.goal !== b.goal ||
      !left?.product.trim() || left.product !== right?.product || !left.destination.trim() ||
      left.destination !== right.destination || !left.price || left.price !== right.price ||
      !placement?.time.trim() || !placement.bidding.trim() || placement.channel !== b.placement?.channel ||
      placement.bidding !== b.placement.bidding || placement.time !== b.placement.time ||
      placement.keywords !== b.placement.keywords || !a.audience.trim() || !b.audience.trim() ||
      !a.copy?.trim() || !b.copy?.trim()) return;
  const differences = [
    a.material.materialId !== b.material.materialId && "素材",
    a.audience.trim() !== b.audience.trim() && "受众",
    a.copy.trim() !== b.copy.trim() && "广告文案",
  ].filter(Boolean);
  return differences.length === 1 ? differences[0] || undefined : undefined;
}

/** 对照窗口以新版实际日期为准。原版历史日期不计入成本差额。 */
export function compareMaterial(a: DeliveryPlan, b: DeliveryPlan) {
  const variable = testVariable(a, b);
  if (!variable || !a.report?.daily || !b.report?.daily) return { issue: "请核对账户、商品、价格、落地页和投放条件，每次只改变一项" };
  const after = b.report;
  const dates = b.report.daily;
  const keys = new Set(dates.map(d => d.date));
  const daily = a.report.daily.filter(d => keys.has(d.date));
  if (!daily.length || daily.length !== dates.length ||
      dates.some((d, i) => i && Date.parse(d.date) - Date.parse(dates[i - 1]!.date) !== 86400000)) {
    return { issue: "请补齐新版周期内两版连续、同日期的日报" };
  }
  const before = { ...sumMetrics(daily), daily };
  if ([...daily, ...dates].some(d => !d.attributed || d.orders === null || d.sales === null)) return { issue: "等待两版订单和成交额归因完成" };
  const target = a.automation?.strategy.target ?? a.targetCost;
  const minimum = a.automation?.strategy.minimum ?? 10;
  if (!target || minimum < 1 || !Number.isInteger(minimum)) return { issue: "请设置有效目标和成交门槛" };
  if (Math.min(before.views, after.views) < 1000 || Math.min(before.orders ?? 0, after.orders ?? 0) < minimum) {
    return { issue: `每版需至少 1000 次曝光和 ${minimum} 单成交` };
  }
  const unit = before.spend / before.orders!;
  const current = after.spend / after.orders!;
  const decision = current > target ? "新版成本超标，继续优化" :
    current < unit ? "新版成本下降且达标" : "新版未降低成本，保留原版";
  return { snapshot: { before, after, target, minimum, decision }, variable,
    difference: Math.round((unit * after.orders! - after.spend) * 100) / 100 };
}

type Result = NonNullable<NonNullable<DeliveryPlan["iterations"]>[number]["result"]>;

/** JSON 字段顺序可能因导入或序列化不同，按日报指标逐项核对。 */
export function currentResult(saved: Result, snapshot: NonNullable<ReturnType<typeof compareMaterial>["snapshot"]>) {
  function matches(a: Report, b: Report) {
    const fields = ["views", "clicks", "spend", "sales", "orders", "refund"] as const;
    return fields.every(k => a[k] === b[k]) && a.daily?.length === b.daily?.length &&
      a.daily?.every((row, i) => {
        const other = b.daily?.[i];
        return other && row.date === other.date && row.attributed === other.attributed &&
          fields.every(k => row[k] === other[k]) && JSON.stringify(row.curve) === JSON.stringify(other.curve) &&
          JSON.stringify(row.retention) === JSON.stringify(other.retention);
      });
  }
  return saved.target === snapshot.target && saved.minimum === snapshot.minimum && saved.decision === snapshot.decision &&
    matches(saved.before, snapshot.before) && matches(saved.after, snapshot.after);
}

export function materialKey(material: NonNullable<DeliveryPlan["material"]>) {
  return `${material.advertiserId}/${material.adId}/${material.materialId}`;
}

export function materialCreative(material: NonNullable<DeliveryPlan["material"]>) {
  return `material:${material.advertiserId}:${material.materialId}`;
}

/** 金额按分累计。部分日期缺失时相应汇总也缺失，避免把未回传记成零。 */
export function sumMetrics(rows: Omit<Report, "daily">[]): Omit<Report, "daily"> {
  let spend = 0, sales = 0, orders = 0, views = 0, clicks = 0, refund = 0;
  for (const row of rows) {
    spend += Math.round(row.spend * 100);
    sales += Math.round((row.sales ?? 0) * 100);
    refund += Math.round((row.refund ?? 0) * 100);
    orders += row.orders ?? 0;
    views += row.views;
    clicks += row.clicks;
  }
  return {
    views, clicks, spend: spend / 100, orders: rows.some(r => r.orders === null) ? null : orders,
    sales: rows.some(r => r.sales === null) ? null : sales / 100,
    ...(rows.length && rows.every(r => r.refund !== undefined) ? { refund: refund / 100 } : {}),
  };
}

/** 跨计划对比忽略平台计划 ID，同一计划合并时则必须一致。 */
export function sameScope(a: Day["qianchuan"], b: Day["qianchuan"], withinPlan = false) {
  return a?.advertiserId === b?.advertiserId && a?.zone === b?.zone && a?.windowDays === b?.windowDays &&
    (!withinPlan || a?.adId === b?.adId);
}

/** 留存点是同一起播群体中尚在观看的人数，不能按重复播放次数拼接。 */
export function dayIssue(day: Day) {
  if (!Number.isFinite(Date.parse(day.date)) || new Date(day.date).toISOString().slice(0, 10) !== day.date) return "日报日期无效";
  if (day.attributed && (day.orders === null || day.sales === null)) return "成交数据缺失时不能确认归因完成";
  if (day.clicks > day.views || (!day.qianchuan && day.orders !== null && day.orders > day.clicks)) return "日报漏斗数据无效";
  for (const n of [day.spend, day.sales, day.refund]) {
    if (n != null && Number(n.toFixed(2)) !== n) return "金额应精确到分";
  }
  const r = day.retention;
  if (r && (r.completed > r.at8 || r.at8 > r.at3 || r.at3 > r.starts)) return "留存数据无效";
  const points = day.curve;
  if (!points) return;
  if (points[0]?.second !== 0 || points.some((p, i) => i && (p.second <= points[i-1]!.second || p.viewers > points[i-1]!.viewers))) {
    return "观看曲线须从 0 秒起，时间递增，观看人数不能增加";
  }
  if (r && (points[0].viewers !== r.starts || points.at(-1)?.viewers !== r.completed ||
    points.some(p => (p.second === 3 && p.viewers !== r.at3) || (p.second === 8 && p.viewers !== r.at8)))) return "观看曲线与分段留存矛盾";
}
