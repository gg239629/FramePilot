import { dayIssue, sameAdvertiser, sameScope, type ReportLookup } from "@ecomgen/contracts";
import { sumMetrics, type DailyReport, type Plan, type Report } from "./delivery";

/** 改版后原计划继续积累日报，复查仅取新版实际投放日期，缺日由调用方拦截。 */
export function followUpBaseline(original: Report, revision?: Report): Report {
  if (!original.daily || !revision?.daily) return original;
  const dates = new Set(revision.daily.map(d => d.date));
  const daily = original.daily.filter(d => dates.has(d.date));
  return { ...sumMetrics(daily), daily };
}

/** 旧结论留作历史快照，原版回补订单或新版数据修订后需重新确认。 */
export function needsFollowUp(plan: Plan, original?: Plan) {
  const saved = plan.automation?.optimization?.followUp;
  if (original && !sameAdvertiser(plan, original)) return true;
  if (!saved || saved.sample) return true;
  if (!plan.report?.daily && !original?.report?.daily) return false;
  if (!original?.report || !plan.report?.daily) return true;
  const baseline = followUpBaseline(original.report, plan.report);
  return JSON.stringify(saved.report.daily) !== JSON.stringify(plan.report.daily) ||
    JSON.stringify(saved.baseline?.daily) !== JSON.stringify(baseline.daily);
}

const header = ["计划ID", "素材ID", "日期", "消耗", "曝光量", "点击量", "订单", "成交额", "归因完成", "起播", "3秒观看", "8秒观看", "完播"];

/** 使用固定列模板，导出已有日报可直接修订。 */
export function dailyTemplate(plans: Plan[], extended = plans.some(p => p.report?.daily?.some(d => d.curve || d.refund !== undefined))) {
  const columns = extended ? [...header, "退款额", "观看曲线"] : header;
  const rows = plans.flatMap(p => {
    const ids = [p.id, p.creativeId];
    if (!p.report?.daily?.length) return [[...ids, ...Array<string>(columns.length - 2).fill("")]];
    return p.report.daily.map(d => [...ids, d.date, d.spend, d.views, d.clicks, d.orders, d.sales,
      d.attributed ? "是" : "否", d.retention?.starts, d.retention?.at3, d.retention?.at8, d.retention?.completed,
      ...(extended ? [d.refund, d.curve?.map(p => p.second + ":" + p.viewers).join("|")] : [])]);
  });
  return [columns, ...rows];
}

export function parseDay(cells: string[], line: number): DailyReport {
  const date = cells[2]!;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date) throw Error(`第 ${line} 行日期应为有效的 YYYY-MM-DD`);
  function value(index: number) {
    const raw = cells[index]!;
    const pattern = index === 3 || index === 7 || index === 13 ? /^\d+(\.\d{1,2})?$/ : /^\d+$/;
    if (!pattern.test(raw) || Number(raw) > 1_000_000_000) throw Error(`第 ${line} 行「${header[index] ?? "退款额"}」无效或超过 10 亿`);
    return Number(raw);
  }
  if (!["是", "否"].includes(cells[8]!)) throw Error(`第 ${line} 行归因完成请填是或否`);
  const day: DailyReport = { date, spend: value(3), views: value(4), clicks: value(5), orders: cells[6] ? value(6) : null,
    sales: cells[7] ? value(7) : null, attributed: cells[8] === "是" && !!cells[6] && !!cells[7] };
  if (cells[13]) day.refund = value(13);
  if (cells[14]) {
    day.curve = cells[14].split("|").map(pair => {
      if (!/^\d+(?:\.\d{1,3})?:\d+$/.test(pair)) throw Error(`第 ${line} 行曲线格式应为 0:9000|3:5400|15:600`);
      const [second, viewers] = pair.split(":").map(Number);
      if (second! > 180 || viewers! > 1e9) throw Error("观看曲线超出范围");
      return { second: second!, viewers: viewers! };
    });
    if (day.curve.length < 2 || day.curve.length > 181) throw Error("曲线需 2 至 181 个时间点");
  }
  if (cells.slice(9, 13).some(Boolean)) {
    const retention = { starts: value(9), at3: value(10), at8: value(11), completed: value(12) };
    const { starts, at3, at8, completed } = retention;
    if (starts < at3 || at3 < at8 || at8 < completed) throw Error(`第 ${line} 行应满足起播 ≥ 3秒观看 ≥ 8秒观看 ≥ 完播`);
    day.retention = retention;
  }
  return day;
}

/** 按项目内计划和素材核对，整份文件通过校验后才返回待确认的新状态。 */
export function prepareImport(csv: string, plans: Plan[]) {
  const lines = csv.replace(/^\uFEFF/, "").trimEnd().split(/\r?\n/);
  // 模板仅含内部 ID、日期、数值和是/否，不接受包含逗号或换行的自由文本。
  const split = (line: string) => line.split(",").map(cell => cell.trim().replace(/^"([^"]*)"$/, "$1"));
  const columns = split(lines[0]!).join(",");
  const extended = columns === [...header, "退款额", "观看曲线"].join(",");
  if (!extended && columns !== header.join(",")) throw Error("请使用当前项目下载的 UTF-8 日报模板，保留表头和顺序。");
  if (lines.length > 10001) throw Error("每次最多导入 10000 行");
  const byId = new Map(plans.map(p => [p.id, p]));
  const incoming = new Map<string, Map<string, DailyReport>>();
  let count = 0;
  for (const [index, line] of lines.entries()) {
    if (!index || !line.trim()) continue;
    const cells = split(line);
    const row = index + 1;
    if (cells.length !== header.length + (extended ? 2 : 0)) throw Error(`第 ${row} 行列数错误`);
    if (!cells.slice(2).some(Boolean)) continue;
    const plan = byId.get(cells[0]!);
    if (!plan || plan.creativeId !== cells[1]) throw Error(`第 ${row} 行计划或素材与当前项目不匹配`);
    if (plan.material) throw Error(`第 ${row} 行为平台素材明细，请从「导入素材报表」更新`);
    const day = parseDay(cells, row);
    const existing = plan.report?.daily?.find(d => d.date === day.date);
    if (plan.report?.daily?.[0]?.qianchuan) {
      if (!existing?.qianchuan || (["views", "clicks", "spend", "sales", "orders"] as const).some(k => existing[k] !== day[k])) {
        throw Error(`第 ${row} 行千川指标请通过只读对账回补，CSV 仅可补充退款、留存及归因状态`);
      }
      day.qianchuan = existing.qianchuan;
    }
    if (!extended && existing) {
      if (existing.refund !== undefined) day.refund = existing.refund;
      if (existing.curve) day.curve = existing.curve;
    }
    const issue = dayIssue(day);
    if (issue) throw Error(`第 ${row} 行${issue}`);
    const days = incoming.get(plan.id) ?? new Map<string, DailyReport>();
    if (days.has(day.date)) throw Error(`第 ${row} 行同一计划日期重复`);
    days.set(day.date, day);
    incoming.set(plan.id, days);
    count++;
  }
  if (!count) throw Error("请至少填写一条日报");
  let replaced = 0;
  let corrected = 0;
  const next = plans.map(plan => {
    const updates = incoming.get(plan.id);
    if (!updates) return plan;
    if (plan.report && !plan.report.daily) replaced++;
    const merged = new Map(plan.report?.daily?.map(d => [d.date, d]));
    for (const [date, day] of updates) {
      if (merged.has(date)) corrected++;
      merged.set(date, day);
    }
    const daily = Array.from(merged.values()).sort((a, b) => a.date.localeCompare(b.date));
    return { ...plan, report: { ...sumMetrics(daily), daily } };
  });
  return { next, count, planCount: incoming.size, replaced, corrected };
}

/** 平台回补采用当日全量值，保留单独补录的退款及观看数据。 */
export function reconcile(plan: Plan, result: ReportLookup, complete: boolean, refund?: number): Report {
  if (plan.material) throw Error("已绑定素材明细，请勿混入整条计划的消耗");
  const { metrics, date, scope } = result;
  if (!metrics || result.issue || result.planId !== plan.id || !plan.account.startsWith("dy-")) throw Error("没有可采用的千川数据");
  const rows = new Map(plan.report?.daily?.map(day => [day.date, day]));
  for (const day of rows.values()) {
    if ((!day.qianchuan && day.date !== date) || (day.qianchuan && !sameScope(day.qianchuan, scope, true))) {
      throw Error("存在不同来源或口径的日报，请复制为独立计划后对账");
    }
  }
  const previous = rows.get(date);
  const day: DailyReport = { ...previous, date, ...metrics, qianchuan: scope,
    attributed: complete && metrics.orders !== null && metrics.sales !== null };
  if (refund !== undefined) day.refund = refund;
  const issue = dayIssue(day);
  if (issue) throw Error(issue);
  rows.set(date, day);
  const daily = [...rows.values()].sort((a,b) => a.date.localeCompare(b.date));
  return { ...sumMetrics(daily), daily };
}
