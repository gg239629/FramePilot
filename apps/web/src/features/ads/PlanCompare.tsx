import { Button, Drawer } from "antd";
import { sameAdvertiser } from "@ecomgen/contracts";
import { ArrowRight, ChartNoAxesCombined } from "lucide-react";
import { accountFor, cpa, ctr, money, number, roas, samePeriod, samePlacement, type Creative, type Plan, type Report } from "./delivery";
import { Thumbnail } from "./PlanEditor";
import styles from "./Delivery.module.css";

interface Props {
  plans: [Plan, Plan];
  creatives: Creative[];
  onClose: () => void;
  onReview: (plan: Plan) => void;
}

const metrics: { label: string; display: (report: Report) => string; score?: (report: Report) => number }[] = [
  { label: "消耗", display: (r) => money(r.spend) },
  { label: "曝光量", display: (r) => number(r.views) },
  { label: "点击量", display: (r) => number(r.clicks) },
  { label: "点击率", display: ctr, score: (r) => r.clicks / r.views },
  { label: "成交订单", display: (r) => number(r.orders) },
  { label: "成交成本", display: cpa, score: (r) => -r.spend / (r.orders ?? NaN) },
  { label: "成交金额", display: (r) => money(r.sales) },
  { label: "投入产出比", display: roas, score: (r) => (r.sales ?? NaN) / r.spend },
];

export function PlanCompare({ plans, creatives, onClose, onReview }: Props) {
  const [a, b] = plans;
  const differences = [
    !sameAdvertiser(a, b) && "账户或归因口径", a.goal !== b.goal && "目标",
    a.business?.price !== b.business?.price && "价格",
    a.audience !== b.audience && "受众", a.budget !== b.budget && "预算",
    (a.startDate !== b.startDate || a.endDate !== b.endDate) && "投放日期",
    a.copy !== b.copy && "文案",
    a.business?.product !== b.business?.product && "商品",
    a.business?.destination !== b.business?.destination && "落地页",
    !samePlacement(a.placement, b.placement) && "版位、时段或出价",
    a.report && b.report && (a.report.daily || b.report.daily) && !samePeriod(a.report, b.report) && "日报日期或归因口径",
  ].filter(Boolean);
  const missing = !a.report || !b.report;
  return <Drawer open title="计划对比" size={620} onClose={onClose}>
    <div className={styles.compare}>
      <div className={styles.compareGrid}>
        <span />
        {plans.map((plan, index) => {
          const account = accountFor(plan.account);
          const creative = creatives.find((item) => item.id === plan.creativeId);
          return <div className={styles.comparePlan} key={plan.id}>
            <Thumbnail creative={creative} />
            <strong>{index === 0 ? "A" : "B"} · {plan.name}</strong>
            <span>{account.platform} · {plan.material?.advertiserId ?? account.name}</span>
            <span>{creative?.name ?? "素材不可用"}</span>
          </div>;
        })}
        <span>目标</span><span>{a.goal}</span><span>{b.goal}</span>
        <span>预算</span><span>{money(a.budget)}</span><span>{money(b.budget)}</span>
        {metrics.map(({ label, display, score }) => {
          const scores = plans.map((plan) => plan.report && score ? score(plan.report) : NaN);
          const comparable = !differences.length && !plans.some(p => p.report?.daily?.some(d => !d.attributed)) &&
            scores.every(Number.isFinite) && scores[0] !== scores[1];
          return <div key={label} className={styles.compareRow}>
            <span>{label}</span>
            {plans.map((plan, index) => <strong key={plan.id} data-better={comparable && scores[index] === Math.max(...scores)}>
              {plan.report ? display(plan.report) : "—"}
            </strong>)}
          </div>;
        })}
        <span />
        {plans.map((plan) => <Button key={plan.id} onClick={() => onReview(plan)}>
          {plan.report ? "查看复盘" : "录入数据"} <ArrowRight size={14} />
        </Button>)}
      </div>
      <div className={styles.advice}>
        <ChartNoAxesCombined size={18} />
        <span>{missing ? "补齐两个计划的数据后再对比表现。" :
          differences.length ? "两条计划的" + differences.join("、") + "不同，指标差异不能直接归因于素材。" :
          a.creativeId === b.creativeId ? "两条计划使用了同一份素材，可比较投放表现。" :
          "当前计划配置一致。对比素材时还需确认实际投放时段和样本量。"}</span>
      </div>
    </div>
  </Drawer>;
}
