import { App, Button, Drawer, Input, InputNumber } from "antd";
import { ArrowUpRight, ChartNoAxesCombined, Pencil } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { accountFor, cpa, ctr, emptyReport, fields, money, number, roas, suggestion,
  type Creative, type Plan, type Report } from "./delivery";
import styles from "./Delivery.module.css";

interface Props {
  plan: Plan;
  creative?: Creative;
  projectId: string;
  onClose: () => void;
  onChange: (plan: Plan) => void;
  inline?: boolean;
}

export function PlanReview({ plan, creative, projectId, onClose, onChange, inline }: Props) {
  const { notification } = App.useApp();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(plan.report ?? emptyReport);
  const [note, setNote] = useState(plan.note ?? "");
  const report = plan.report;
  const account = accountFor(plan.account);
  const isImage = plan.creativeId.startsWith("output:");
  const back = projectId ? "/projects/" + encodeURIComponent(projectId) +
    (isImage ? "?mode=kv&view=results" : "?mode=tvc&view=shots") + "&review=" + encodeURIComponent(plan.id) : "/";
  const saveReport = () => {
    if (draft.clicks > draft.views || draft.orders > draft.clicks) {
      notification.warning({ title: "请检查数据", description: "点击量不能超过曝光量，成交订单不能超过点击量。" });
      return;
    }
    onChange({ ...plan, report: draft, note });
    setEditing(false);
  };
  const footer = <div className={styles.footer}>
      <Link to={back} onClick={() => { if (note !== (plan.note ?? "")) onChange({ ...plan, note }); }}>
        <Button type="primary" icon={<ArrowUpRight size={15} />}>
        {projectId ? "回工作台生成下一版" : "去工作台创作"}
      </Button></Link>
    </div>;
  const content = <>
    <div className={styles.review}>
      <div className={styles.heading}><strong>{plan.name}</strong><span>{plan.status}</span></div>
      <p className={styles.subtle}>{account.platform} · {account.name} · {plan.goal} · {plan.audience || "不限"}</p>
      {(plan.startDate || plan.endDate) && <p className={styles.subtle}>
        投放日期 {plan.startDate || "不限"} 至 {plan.endDate || "不限"}
      </p>}
      {plan.copy && <p className={styles.subtle}>{plan.copy}</p>}
      {creative && <div className={styles.preview}>
        {creative.video ? <video src={creative.url} controls /> :
          <img src={creative.url} alt={creative.name} style={{ objectPosition: creative.position }} />}
      </div>}
      <div className={styles.heading}>
        <strong>{projectId ? "手动录入数据" : "示例数据"}</strong>
        {report && !editing && <Button size="small" icon={<Pencil size={13} />} onClick={() => setEditing(true)}>修改数据</Button>}
      </div>
      {editing ? <div className={styles.form}>
        {(Object.keys(fields) as Array<keyof Report>).map((key) => <label key={key}>{fields[key]}
          <InputNumber aria-label={fields[key]} value={draft[key]} min={0} max={1000000000}
            precision={key === "spend" || key === "sales" ? 2 : 0}
            onChange={(value) => setDraft({ ...draft, [key]: value ?? 0 })} />
        </label>)}
        <Button className={styles.full} type="primary" onClick={saveReport}>保存数据</Button>
      </div> : report ? <>
        <div className={styles.reviewStats}>
          {[[ "消耗", money(report.spend)], ["曝光量", number(report.views)], ["点击量", number(report.clicks)],
            ["成交订单", number(report.orders)], ["成交金额", money(report.sales)], ["点击率", ctr(report)],
            ["成交成本", cpa(report)], ["投入产出比", roas(report)]].map(([key, value]) =>
            <div key={key}><span>{key}</span><strong>{value}</strong></div>)}
        </div>
        {plan.targetCost && report.orders > 0 && <p className={styles.subtle}>
          目标成交成本 {money(plan.targetCost)} · 实际 {cpa(report)} · {report.spend / report.orders > plan.targetCost ? "高于目标" : "达到目标"}
        </p>}
        <div className={styles.advice}><ChartNoAxesCombined size={18} /><span>{suggestion(report)}</span></div>
      </> : <Button onClick={() => setEditing(true)}>录入投放数据</Button>}
      <label className={styles.note}>下一版创意方向
        <Input.TextArea rows={3} placeholder="例如 开场换成商品特写，保留原文案" maxLength={500}
          value={note} onChange={(event) => setNote(event.target.value)} />
      </label>
      <Button disabled={note === (plan.note ?? "")} onClick={() => onChange({ ...plan, note })}>保存复盘备注</Button>
    </div>
    {inline && footer}
  </>;
  return inline ? content : <Drawer open title="投放复盘" size={520} onClose={onClose} footer={footer}>{content}</Drawer>;
}
