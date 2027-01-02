import { useState } from "react";
import { money, number, sumMetrics, totals, type DailyReport, type Plan } from "./delivery";
import styles from "./Automation.module.css";

const days = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const sample = {
  spend: [480, 725, 615, 810, 690, 940, 1280],
  sales: [1250, 2060, 1560, 2450, 1980, 2780, 4200],
  orders: [15, 21, 17, 29, 23, 32, 55],
};

function recentDays(plans: Plan[]) {
  const byDate = new Map<string, DailyReport[]>();
  for (const plan of plans) {
    if (!plan.report) continue;
    if (!plan.report.daily) return [];
    for (const day of plan.report.daily) {
      const rows = byDate.get(day.date) ?? [];
      rows.push(day);
      byDate.set(day.date, rows);
    }
  }
  return [...byDate.keys()].sort().slice(-7).map(date => ({ date, ...sumMetrics(byDate.get(date)!) }));
}

export function OverviewChart({ plans, showTrend }: { plans: Plan[]; showTrend: boolean }) {
  const [metric, setMetric] = useState<"sales" | "orders">("sales");
  const [hover, setHover] = useState<number>();
  const total = totals(plans);
  const daily = recentDays(plans);
  const trend = showTrend || daily.length > 0;
  const data = daily.length ? daily : plans.map(p => p.report);
  const barValues = showTrend ? sample[metric] : data.map(row => row?.[metric] ?? 0);
  const lineValues = showTrend ? sample.spend : data.map(row => row?.spend ?? 0);
  const labels = showTrend ? days : daily.length ? daily.map(d => d.date) : plans.map(p => p.name);
  const max = Math.max(1, ...barValues, ...(metric === "sales" ? lineValues : []));
  const unit = metric === "orders" ? 1 : 100;
  const scale = Math.ceil(max / (4 * unit)) * 4 * unit;
  const y = (v: number) => 170 - v * 160 / scale;
  const x = (i: number) => (i + 0.5) * 700 / labels.length;
  const line = lineValues.map((v, i) => x(i) + "," + y(v)).join(" ");
  const format = metric === "orders" ? number : money;
  return <section className={styles.panel}>
    <div className={styles.line}>
      <h2>{trend ? "投放趋势" : "计划表现"}</h2>
      <div className={styles.toggle}>{(["sales", "orders"] as const).map(key =>
        <button key={key} aria-pressed={metric === key} onClick={() => setMetric(key)}>{key === "sales" ? "成交金额" : "成交订单"}</button>)}</div>
    </div>
    <div className={styles.legend}>
      <b>{metric === "sales" ? "成交金额" : "成交订单"}</b>
      {metric === "sales" && <b>广告消耗</b>}
      <span>{showTrend ? "示例 · 近 7 天" : daily.length ? `最近 ${daily.length} 个有记录的日期` : "累计报表"}</span>
    </div>
    {!showTrend && total[metric] === null ? <div className={styles.empty}>部分日期成交数据缺失，补齐后查看趋势</div> : !total.spend && !total[metric] ? <div className={styles.empty}>录入投放数据后查看表现</div> :
      <div className={styles.chart} onMouseLeave={() => setHover(undefined)}>
        <div className={styles.axis}>{[4, 3, 2, 1, 0].map(i => <span key={i}>{number(scale * i / 4)}</span>)}</div>
        <div className={styles.plot}>
          <svg viewBox="0 0 700 180" preserveAspectRatio="none" aria-hidden="true">
            {[10, 50, 90, 130, 170].map(pos => <line key={pos} x1="0" x2="700" y1={pos} y2={pos} stroke="var(--line-1)" strokeDasharray="4 4" />)}
            {barValues.map((v, i) => <rect key={i} x={x(i) - Math.min(19, 250 / labels.length)}
              width={Math.min(38, 500 / labels.length)} y={y(v)} height={170 - y(v)} rx="4"
              fill={hover === i ? "var(--accent-hover)" : "var(--chart-bar)"} opacity={hover === i ? 1 : 0.78} />)}
            {metric === "sales" && <>
              {trend && <polyline points={line} fill="none" stroke="var(--chart-line)" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
              {lineValues.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r="4" fill="var(--chart-line)" stroke="var(--bg-1)" strokeWidth="2" />)}
            </>}
          </svg>
          <div className={styles.labels}>{labels.map((label, i) => <button key={i} onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)} onBlur={() => setHover(undefined)} onClick={() => setHover(i)}
            aria-label={label + " " + format(barValues[i]!) + (metric === "sales" ? " 消耗 " + money(lineValues[i]!) : "")}>
            <span>{daily.length ? label.slice(5) : label.split(" · ")[0]}</span>
          </button>)}</div>
          {hover !== undefined && labels[hover] && <div className={styles.tooltip} style={{ left: Math.min(76, Math.max(24, x(hover) / 7)) + "%" }}>
            <strong>{labels[hover]}</strong><span>{format(barValues[hover]!)} {metric === "sales" && " · 消耗 " + money(lineValues[hover]!)}</span>
          </div>}
        </div>
      </div>}
  </section>;
}
