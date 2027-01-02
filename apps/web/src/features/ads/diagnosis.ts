import { cpa, ctr, money, samePeriod, samePlacement, suggestion, type Plan, type Report } from "./delivery";
import { crossResult } from "./experiments";
import { sameAdvertiser, testVariable } from "@ecomgen/contracts";
import { settingsFor } from "./strategy";

export function conversion(report: Report) {
  return !report.daily?.[0]?.qianchuan && report.clicks && report.orders !== null ? (report.orders / report.clicks * 100).toFixed(2) + "%" : "—";
}

/** 仅对完整覆盖同一统计周期的 15 秒视频计算分段留存。 */
export function retentionOf(report: Report) {
  const days = report.daily;
  if (!days?.length || days.some(d => !d.retention)) return;
  const totals = { starts: 0, at3: 0, at8: 0, completed: 0 };
  for (const day of days) {
    const row = day.retention!;
    totals.starts += row.starts;
    totals.at3 += row.at3;
    totals.at8 += row.at8;
    totals.completed += row.completed;
  }
  return [
    { label: "0–3 秒", base: totals.starts, kept: totals.at3, brief: "只换前 3 秒画面，保留第一句口播、卖点和后续镜头。" },
    { label: "3–8 秒", base: totals.at3, kept: totals.at8, brief: "核对 3–8 秒展示的卖点，先保留画面和卖点，仅改这一段口播表达。" },
    { label: "8 秒至完播", base: totals.at8, kept: totals.completed, brief: "核对结尾的购买引导，保留前 8 秒和商品演示，只换结尾文案。" },
  ];
}

function controlVariable(plan: Plan, peer: Plan) {
  if (!sameAdvertiser(plan, peer)) return;
  if (plan.material || peer.material) {
    if (!plan.report || !peer.report || !samePeriod(plan.report, peer.report)) return;
    return testVariable(plan, peer);
  }
  if (plan.experiment?.id !== peer.experiment?.id) return;
  if (plan.id === peer.id || !plan.report || !peer.report || !samePeriod(plan.report, peer.report) ||
    !plan.business?.product.trim() || plan.business.product !== peer.business?.product ||
    !plan.business.destination.trim() || plan.business.destination !== peer.business.destination ||
    plan.business.price !== peer.business.price || plan.account !== peer.account || plan.goal !== peer.goal ||
    !plan.placement || !samePlacement(plan.placement, peer.placement)) return;
  const differences = [
    plan.creativeId !== peer.creativeId && "素材",
    plan.audience.trim() !== peer.audience.trim() && "受众",
    (plan.copy ?? "").trim() !== (peer.copy ?? "").trim() && "广告文案",
  ].filter(Boolean);
  if (differences.length === 1) return differences[0] || undefined;
}

/** 汇总相同时间点的真实人数。缺日或时间轴不齐时不插值。 */
export function curveOf(report: Report, seconds?: number) {
  const days = report.daily;
  if (!days?.length) return;
  const curves = days.map(d => d.curve ?? (seconds && seconds > 8 && d.retention ? [
    { second: 0, viewers: d.retention.starts }, { second: 3, viewers: d.retention.at3 },
    { second: 8, viewers: d.retention.at8 }, { second: seconds, viewers: d.retention.completed },
  ] : undefined));
  const first = curves[0];
  if (!first || curves.some(c => !c || c.length !== first.length || c.some((v,i) => first[i]?.second !== v.second))) return;
  return first.map(({second}, i) => ({second, viewers: curves.reduce((sum,c) => sum + c![i]!.viewers,0)}));
}

function segmentSignal(report: Report, other: Report) {
  const curve = curveOf(report);
  const control = curveOf(other);
  if (curve && control && curve.length === control.length && curve.every((p,i) => p.second === control[i]?.second)) {
    const gaps = curve.slice(1).flatMap((point,i) => {
      const start = curve[i]!;
      const base = control[i]!.viewers;
      if (Math.min(start.viewers, base) < 200) return [];
      const gap = 100 * (control[i+1]!.viewers / base - point.viewers / start.viewers);
      if (gap < 5 - 1e-9) return [];
      return [{ from: start.second, to: point.second, gap, label: start.second + "–" + point.second + " 秒",
        brief: "回看该段口播、卖点与字幕，每次只替换一项后复测。" }];
    });
    return gaps.sort((a,b) => b.gap - a.gap)[0];
  }
  const baseline = retentionOf(other);
  const segments = retentionOf(report);
  if (!baseline || !segments) return;
  const signals = segments.flatMap((segment, i) => {
    const peer = baseline[i]!;
    if (Math.min(segment.base, peer.base) < 200) return [];
    const gap = 100 * (peer.kept / peer.base - segment.kept / segment.base);
    return gap >= 5 - 1e-9 ? [{ ...segment, gap, from: [0,3,8][i]!, to: [3,8][i] }] : [];
  });
  return signals.sort((a, b) => b.gap - a.gap)[0];
}

/** 本地筛查只提出单变量实验，样本门槛和差值不代表统计显著性。 */
export function diagnose(plan: Plan, plans: Plan[]) {
  const report = plan.report!;
  const { target, minimum } = settingsFor(plan).strategy;
  const cost = report.orders === null ? "成交订单缺失" : report.orders ? "每单 " + cpa(report) + "，目标 " + money(target ?? 0) : "尚未成交，已消耗 " + money(report.spend);
  const pending = report.daily?.some(d => !d.attributed);
  const result = (focus: string, reason: string, evidence: string, brief: string, segment?: { from: number; to?: number }) => ({
    segment,
    focus, reason, evidence: evidence + (pending ? " 订单归因未完成，暂缓成本判断。" : ""),
    brief, cost, target: target ?? 0, minimum: minimum ?? 1,
  });
  if (plan.experiment) {
    const trial = crossResult(plan, plans);
    if (!trial.ready) return result("补充对照", trial.reason, "。", "核对四格分组及同期样本后重测。");
    if (trial.mixed) return result("交叉验证", trial.reason, "。", "分受众独立测试两条素材。");
  }
  const controls = plans.flatMap(peer => {
    const variable = controlVariable(plan, peer);
    if (!variable || !peer.report || Math.min(report.views, peer.report.views) < 1000) return [];
    const gap = 100 * (peer.report.clicks * report.views - report.clicks * peer.report.views) /
      (peer.report.views * report.views);
    return [{ variable, peer, other: peer.report, gap }];
  }).sort((a, b) => b.other.views - a.other.views || a.peer.id.localeCompare(b.peer.id));
  if (!controls.length) {
    const reason = report.daily ? "缺少足量的同期单变量对照。" : "累计报表无法核对同期差异。";
    return result("补充对照", reason, "请核对商品、落地页、账户、目标、版位和日报日期，每组至少 1000 次曝光。",
      report.daily ? "固定受众和文案，仅更换素材并回传同期日报。" : suggestion(report));
  }
  const lower = controls.filter(c => c.gap >= 0.5);
  const selected = lower[0] ?? controls[0]!;
  const { variable, peer, other, gap } = selected;
  const evidence = `同期对照「${peer.name}」的测试变量为${variable}，点击率 ${ctr(other)}（${other.clicks}/${other.views}），本计划 ${ctr(report)}（${report.clicks}/${report.views}）。`;
  if (lower.some(c => c.variable !== variable) || (lower.length && controls.some(c => c.variable === variable && c.gap <= -0.5))) {
    return result("交叉验证", "不同对照给出多种信号，暂缓归因。", evidence,
      "让两组受众分别观看两条素材，固定文案，按组比较点击率。");
  }
  if (!lower.length) {
    const conversionGap = !report.daily?.[0]?.qianchuan && report.orders !== null && other.orders !== null && !pending && !other.daily?.some(d => !d.attributed) &&
      Math.min(report.clicks, other.clicks) >= 200 && Math.min(report.orders, other.orders) >= (minimum ?? 1) &&
      other.orders / other.clicks - report.orders / report.clicks >= 0.005;
    if (conversionGap) return result("点击后的转化", `点击后成交率 ${conversion(report)}，对照 ${conversion(other)}。`,
      evidence, "核对广告承诺和落地页，再检查优惠、库存及支付流程。");
    return result("继续观察", "未发现达到筛查线的点击率劣势。", evidence, "保留当前版本，检查后续成交和成本变化。");
  }
  const reason = `点击率低 ${gap.toFixed(2)} 个百分点。`;
  if (variable === "受众") return result("受众匹配", reason, evidence, "保留素材和文案，复测两组受众的点击率及成交成本。");
  if (variable === "广告文案") return result(variable, reason, evidence, "保留原素材和受众，只改广告文案，复测点击率。");
  const segment = segmentSignal(report, other);
  if (segment) return result(segment.label + " 留存", reason + `该段留存低 ${segment.gap.toFixed(1)} 个百分点。`, evidence, segment.brief, segment);
  return result("素材对照", reason, evidence + " 暂无可定位的分段留存差异。", "固定文案和受众，分轮测试开场画面、卖点和口播，每轮只改一项。");
}

export function conclusion(before: Report, after: Report, target: number, minimum: number) {
  if (before.orders === null || after.orders === null) return "等待补齐成交数据";
  if (before.orders < minimum || after.orders < minimum) return "成交样本不足，继续观察";
  if (after.spend > after.orders * target) return "成交成本仍高于目标，继续优化";
  if (after.spend * before.orders >= before.spend * after.orders) return "已达成本目标，保留原版对照";
  return "成本下降且已达标，建议保留新版";
}
