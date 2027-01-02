import { App, Button, Drawer, Input, InputNumber } from "antd";
import { ArrowUpRight, ChartNoAxesCombined, Pencil } from "lucide-react";
import { useRef, useState } from "react";
import { Link } from "react-router";
import { accountFor, cpa, ctr, emptyReport, fields, money, number, roas,
  type Creative, type Plan } from "./delivery";
import { diagnose, retentionOf } from "./diagnosis";
import { Reconciliation } from "./Reconciliation";
import { ExperimentPanel } from "./ExperimentPanel";
import { FilmReview } from "./FilmReview";
import { IterationPanel } from "./IterationPanel";
import { MaterialVideoReview } from "./MaterialVideoReview";
import { signal } from "./iterations";
import { historicalClip } from "./projectDelivery";
import styles from "./Delivery.module.css";

interface Props {
  plan: Plan;
  plans: Plan[];
  creative?: Creative;
  creatives: Creative[];
  onPlans: (next: Plan[]) => void;
  projectId: string;
  onClose: () => void;
  onChange: (plan: Plan) => void;
  inline?: boolean;
}

export function PlanReview({ plan, plans, creative, creatives, onPlans, projectId, onClose, onChange, inline }: Props) {
  const { notification } = App.useApp();
  const player = useRef<HTMLVideoElement>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(plan.report ?? emptyReport);
  const [note, setNote] = useState(plan.note ?? "");
  const report = plan.report;
  const preview = creative ?? historicalClip(plan);
  const analysis = report && diagnose(plan, plans);
  const daily = report?.daily;
  const retention = report && retentionOf(report);
  const account = accountFor(plan.account);
  const isImage = plan.creativeId.startsWith("output:");
  const back = projectId ? "/projects/" + encodeURIComponent(projectId) +
    (isImage ? "?mode=kv&view=results" : "?mode=tvc&view=shots") + "&review=" + encodeURIComponent(plan.id) : "/";
  const saveReport = () => {
    if (draft.clicks > draft.views || (draft.orders ?? 0) > draft.clicks) {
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
      <div className={styles.heading}><strong>{plan.name}</strong><span>{plan.material ? "报表记录" : plan.status}</span></div>
      <p className={styles.subtle}>{account.platform} · {plan.material?.advertiserId ?? account.name} · {plan.goal} · {plan.audience || "未填写"}</p>
      {plan.material && <p className={styles.subtle}>计划 {plan.material.adId} · 素材 {plan.material.materialId} · 北京时间 · {plan.material.windowDays} 天归因
        <br />{plan.business?.product} · {plan.placement ? `${plan.placement.channel} · ${plan.placement.time} · ${plan.placement.bidding}` : "待核对对照条件"}
        <br />{signal(plan)?.detail}</p>}
      {(plan.startDate || plan.endDate) && <p className={styles.subtle}>
        投放日期 {plan.startDate || "不限"} 至 {plan.endDate || "不限"}
      </p>}
      {plan.copy && <p className={styles.subtle}>{plan.copy}</p>}
      {preview?.url && !plan.creativeId.startsWith("material:") && <div className={styles.preview}>
        {preview.video ? <video ref={player} src={preview.url} controls /> :
          <img src={preview.url} alt={preview.name} style={{ objectPosition: preview.position }} />}
      </div>}
      {projectId && plan.creativeId.startsWith("film:") && preview &&
        <FilmReview projectId={projectId} plan={plan} player={player} creatives={creatives} segment={analysis?.segment}
          change={onChange} />}
      {!plan.material && projectId && plan.account.startsWith("dy-") &&
        <Reconciliation projectId={projectId} plan={plan} plans={plans} change={onChange} />}
      {!plan.material && <ExperimentPanel plan={plan} plans={plans} creatives={creatives} save={onPlans} />}
      <div className={styles.heading}>
        <strong>{daily ? "导入日报" : projectId ? "手动录入数据" : "示例数据"}</strong>
        {report && !daily && !editing && <Button size="small" icon={<Pencil size={13} />} onClick={() => setEditing(true)}>修改数据</Button>}
      </div>
      {editing ? <div className={styles.form}>
        {(Object.keys(fields) as Array<keyof typeof fields>).map((key) => <label key={key}>{fields[key]}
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
        {(report.sales === null || report.orders === null) && <p>— 表示成交字段缺失，补齐后再判断成本和收益。</p>}
        {daily && <p className={styles.subtle}>退款 {report.refund == null ? "未完整回传" : money(report.refund)} ·
          净成交额 {report.sales === null || report.refund == null ? "—" : money(Math.round((report.sales-report.refund)*100)/100)} · 投入产出比按退款前计算</p>}
        {plan.targetCost && report.orders !== null && report.orders > 0 && !daily?.some(d => !d.attributed) && <p className={styles.subtle}>
          目标成交成本 {money(plan.targetCost)} · 实际 {cpa(report)} · {report.spend / report.orders > plan.targetCost ? "高于目标" : "达到目标"}
        </p>}
        {daily?.length ? <details>
          <summary>{daily[0]!.date} 至 {daily.at(-1)!.date} · {daily.length} 天 · {daily.some(d => !d.attributed) ? "归因中" : "归因完成"}</summary>
          <p className={styles.subtle}>{daily[0]?.qianchuan ? "千川 · 北京时间 · " + daily[0].qianchuan.windowDays + " 天归因，使用只读对账修订。" : "在计划列表重新导入同一日期即可修订。"}</p>
          {daily.map(d => <p key={d.date}>{d.date} · {money(d.spend)} · {ctr(d)} 点击率 · {number(d.orders)} 单 · 退款 {d.refund == null ? "—" : money(d.refund)} · {d.attributed ? "已归因" : "归因中"}</p>)}
        </details> : null}
        {retention && <div className={styles.reviewStats}>
          {retention.map(item => <div key={item.label}><span>{item.label} 留存</span>
            <strong>{item.base ? (100 * item.kept / item.base).toFixed(1) + "%" : "—"}</strong>
            <span>{item.kept} / {item.base}</span></div>)}
        </div>}
        {analysis && <div className={styles.advice}><ChartNoAxesCombined size={18} />
          <div><strong>优先验证 · {analysis.focus}</strong>
            <p>{analysis.reason}{analysis.evidence}</p>
            <p>{analysis.brief}</p>
            <details><summary>查看筛查规则</summary>
              同期单变量对照每组至少 1000 次曝光，点击率差至少 0.5 个百分点。分段留存按进入该段的观看次数计算，每组至少 200 次、相差至少 5 个百分点。仅用于提出假设，需随机分流复测。
            </details>
            <Button size="small" onClick={() => setNote(analysis.brief)}>填入下一版方向</Button>
          </div>
        </div>}
      </> : <Button onClick={() => setEditing(true)}>录入投放数据</Button>}
      {plan.material && projectId && analysis && <>
        <MaterialVideoReview plan={plan} plans={plans} projectId={projectId} analysis={analysis} save={onPlans} />
        <IterationPanel plan={plan} plans={plans} change={onChange} focus={analysis.focus} suggestion={analysis.brief} />
      </>}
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
