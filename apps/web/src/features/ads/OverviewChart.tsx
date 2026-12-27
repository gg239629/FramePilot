import { useState } from "react";
import { money, number, totals, type Plan } from "./delivery";
import styles from "./Automation.module.css";

const days = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const sample = {
  spend: [480, 725, 615, 810, 690, 940, 1280],
  sales: [1250, 2060, 1560, 2450, 1980, 2780, 4200],
  orders: [15, 21, 17, 29, 23, 32, 55],
};

export function OverviewChart({ plans, showTrend }: { plans: Plan[]; showTrend: boolean }) {
  const [metric, setMetric] = useState<"sales" | "orders">("sales");
  const [hover, setHover] = useState<number>();
  const total = totals(plans);
  const barValues = showTrend ? sample[metric] : plans.map(p => p.report?.[metric] ?? 0);
  const lineValues = showTrend ? sample.spend : plans.map(p => p.report?.spend ?? 0);
  const labels = showTrend ? days : plans.map(p => p.name);
  const max = Math.max(1, ...barValues, ...(metric === "sales" ? lineValues : []));
  const unit = metric === "orders" ? 1 : 100;
  const scale = Math.ceil(max / (4 * unit)) * 4 * unit;
  const y = (v: number) => 170 - v * 160 / scale;
  const x = (i: number) => (i + 0.5) * 700 / labels.length;
  const line = lineValues.map((v, i) => x(i) + "," + y(v)).join(" ");
  const format = metric === "orders" ? number : money;
  return <section className={styles.panel}>
    <div className={styles.line}>
      <h2>{showTrend ? "投放趋势" : "计划表现"}</h2>
      <div className={styles.toggle}>{(["sales", "orders"] as const).map(key =>
        <button key={key} aria-pressed={metric === key} onClick={() => setMetric(key)}>{key === "sales" ? "成交金额" : "成交订单"}</button>)}</div>
    </div>
    <div className={styles.legend}>
      <b>{metric === "sales" ? "成交金额" : "成交订单"}</b>
      {metric === "sales" && <b>广告消耗</b>}
      <span>{showTrend ? "近 7 天" : "累计报表"}</span>
    </div>
    {!total.spend && !total[metric] ? <div className={styles.empty}>录入投放数据后查看表现</div> :
      <div className={styles.chart} onMouseLeave={() => setHover(undefined)}>
        <div className={styles.axis}>{[4, 3, 2, 1, 0].map(i => <span key={i}>{number(scale * i / 4)}</span>)}</div>
        <div className={styles.plot}>
          <svg viewBox="0 0 700 180" preserveAspectRatio="none" aria-hidden="true">
            {[10, 50, 90, 130, 170].map(pos => <line key={pos} x1="0" x2="700" y1={pos} y2={pos} stroke="var(--line-1)" strokeDasharray="4 4" />)}
            {barValues.map((v, i) => <rect key={i} x={x(i) - Math.min(19, 250 / labels.length)}
              width={Math.min(38, 500 / labels.length)} y={y(v)} height={170 - y(v)} rx="4"
              fill={hover === i ? "#83e4cf" : "#49b89f"} opacity={hover === i ? 1 : 0.78} />)}
            {metric === "sales" && <>
              {showTrend && <polyline points={line} fill="none" stroke="#ff8965" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
              {lineValues.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r="4" fill="#ff8965" stroke="#211f21" strokeWidth="2" />)}
            </>}
          </svg>
          <div className={styles.labels}>{labels.map((label, i) => <button key={i} onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)} onBlur={() => setHover(undefined)} onClick={() => setHover(i)}
            aria-label={label + " " + format(barValues[i]!) + (metric === "sales" ? " 消耗 " + money(lineValues[i]!) : "")}>
            <span>{showTrend ? label : label.split(" · ")[0]}</span>
          </button>)}</div>
          {hover !== undefined && labels[hover] && <div className={styles.tooltip} style={{ left: Math.min(76, Math.max(24, x(hover) / 7)) + "%" }}>
            <strong>{labels[hover]}</strong><span>{format(barValues[hover]!)} {metric === "sales" && " · 消耗 " + money(lineValues[hover]!)}</span>
          </div>}
        </div>
      </div>}
  </section>;
}
