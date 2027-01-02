import { Button, Checkbox, Input, InputNumber, Select } from "antd";
import { ArrowRight, ArrowUpRight, Check, CircleAlert, Sparkles } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { accountFor, cpa, ctr, money, number, samePeriod, type Creative, type Optimization, type Plan, type Report } from "./delivery";
import { conclusion, conversion, diagnose } from "./diagnosis";
import { followUpBaseline, needsFollowUp } from "./dailyReports";
import { reviewIssues, settingsFor } from "./strategy";
import { Poster } from "./CreativeBoard";
import { estimatedProfit } from "./planning";
import { sameAdvertiser } from "@ecomgen/contracts";
import styles from "./OptimizationAgent.module.css";

interface Props {
  plan: Plan;
  plans: Plan[];
  creatives: Creative[];
  project?: ProjectDetail;
  onSave: (plans: Plan[]) => void;
  onAudit: (plan: Plan) => void;
  onReport: (plan: Plan) => void;
}

const steps = ["异常诊断", "素材改版", "效果复查"];
const reportFields = { spend: "消耗（元）", views: "曝光量", clicks: "点击量", orders: "成交订单" } as const;

function Comparison({ baseline, result, target }: { baseline: Report; result?: Report; target: number }) {
  const metrics = [
    ["成交成本", cpa(baseline), result && cpa(result)],
    ["点击率", ctr(baseline), result && ctr(result)],
    ["点击后成交率", conversion(baseline), result && conversion(result)],
    ["成交订单", number(baseline.orders), result && number(result.orders)],
  ];
  return <div className={styles.compare}>
    <div><span>指标</span><span>原版</span><span>{result ? "新版" : "目标"}</span></div>
    {metrics.map(([label, before, after], i) => <div key={label}>
      <span>{label}</span><strong>{before}</strong><strong>{after ?? (i === 0 ? money(target) : "—")}</strong>
    </div>)}
  </div>;
}

function FollowUp({ draft, optimization, original, onSave, onAudit, onReport, local }: {
  original?: Report;
  draft?: Plan; optimization: Optimization; onSave: (next: Optimization) => void;
  onAudit: () => void; onReport: () => void; local: boolean;
}) {
  const { target, minimum, followUp } = optimization;
  const example = { spend: 600, views: 20000, clicks: 800, orders: 27, sales: 0 };
  const [report, setReport] = useState<Report | undefined>(draft?.report ?? followUp?.report ?? (draft ? undefined : example));
  const [sample, setSample] = useState(!draft || (!draft.report && !!followUp?.sample));
  const [confirmed, setConfirmed] = useState(false);
  const baseline = !sample && original?.daily ? followUpBaseline(original, draft?.report) : optimization.baseline;
  const valid = report && report.spend > 0 && report.views > 0 && report.clicks <= report.views && report.orders !== null && report.orders <= report.clicks;
  const delta = report && baseline.orders && report.orders && baseline.spend
    ? (report.spend * baseline.orders / (baseline.spend * report.orders) - 1) * 100 : undefined;
  const beforeProfit = draft?.business ? estimatedProfit(draft.business, baseline) : undefined;
  const afterProfit = draft?.business && report ? estimatedProfit(draft.business, report) : undefined;
  const pending = !sample && (baseline.daily?.some(d => !d.attributed) || draft?.report?.daily?.some(d => !d.attributed));
  const unmatched = !sample && (baseline.daily || draft?.report?.daily) && (!draft?.report || !samePeriod(baseline, draft.report));
  const outcome = pending ? "等待两版订单归因完成" : unmatched ? "请导入与原版同期的新版日报" :
    valid && report ? conclusion(baseline, report, target, minimum) : "";
  const canSave = valid && !pending && !unmatched && (sample || confirmed);
  return <>
    <div className={styles.head}>
      <strong>{draft?.name ?? "新版效果预览"}</strong>
      {draft && <Button size="small" onClick={onAudit}>审核 · {settingsFor(draft).approval}</Button>}
    </div>
    {draft && <span>{draft.copy}</span>}
    <div className={styles.head}><b>新版报表</b>
      {!local && draft && <Button size="small" onClick={() => {
        setReport(example);
        setSample(true);
        setConfirmed(false);
      }}>填入示例数据</Button>}
      {local && <Button size="small" onClick={onReport}>录入投放数据</Button>}
    </div>
    {report ? <>
      <div className={styles.inputs}>{(Object.keys(reportFields) as Array<keyof typeof reportFields>).map(key =>
        <label key={key}>{reportFields[key]}<InputNumber disabled={!sample && !!draft?.report?.daily} value={report[key]} min={0} max={1000000000}
          precision={key === "spend" ? 2 : 0} onChange={value => {
            setReport({ ...report, [key]: value ?? 0 });
            setConfirmed(false);
          }} /></label>)}
        {draft?.business && <label>成交金额（元）<InputNumber disabled={!sample && !!draft?.report?.daily} min={0} max={1000000000} precision={2}
          value={report.sales} onChange={value => {
            setReport({ ...report, sales: value ?? 0 });
            setConfirmed(false);
          }} /></label>}
      </div>
      <span>{sample ? "示例复查 · 独立于投放报表，审核状态保持不变" : "复查数据仅用于版本对比"}</span>
      {!sample && <Checkbox checked={confirmed} onChange={e => setConfirmed(e.target.checked)}>两版统计周期、受众和归因口径一致</Checkbox>}
      {!valid && <span role="alert">请检查消耗和曝光，点击不能超过曝光，订单不能超过点击。</span>}
      {baseline.daily && !sample && <span>按新版投放日期匹配，原版覆盖 {baseline.daily.length} 天，新版 {draft?.report?.daily?.length ?? 0} 天。</span>}
      <Comparison baseline={baseline} target={target} result={report} />
      {valid && <div className={styles.verdict}>
        <span>{sample ? "示例结论" : "复查结论"} · 目标 {money(target)} / 单 · 最少 {minimum} 单</span>
        <strong>{outcome}</strong>
        {beforeProfit !== undefined && afterProfit !== undefined && <span>预估利润 {money(beforeProfit)} → {money(afterProfit)}</span>}
        {delta !== undefined && <span>每单成本 {cpa(baseline)} → {cpa(report)}（{delta > 0 ? "+" : ""}{delta.toFixed(1)}%）</span>}
      </div>}
      {draft && <Button type="primary" disabled={!canSave} onClick={() => onSave({
        ...optimization, followUp: { report, baseline, sample, conclusion: outcome },
      })}>保存复查结论</Button>}
    </> : <div className={styles.callout}>
      <b>等待新版投放数据</b>
      <span>{local ? "完成审核后录入同周期投放报表，再对比新旧版本。" : "可填入示例数据查看成本变化，也可录入自己的复查数据。"}</span>
      <Button onClick={() => { setReport({ spend: 0, views: 0, clicks: 0, orders: 0, sales: 0 }); setSample(false); }}>手动填写复查数据</Button>
    </div>}
  </>;
}

export function OptimizationAgent({ plan, plans, creatives, project, onSave, onAudit, onReport }: Props) {
  const child = plan.automation?.optimization ? plan : plans.find(p => p.automation?.originalId === plan.id && p.automation.optimization);
  const source = child ? plans.find(p => p.id === child.automation?.originalId) : plan;
  const saved = child?.automation?.optimization;
  const baseline = saved?.baseline ?? source?.report;
  const analysis = source && baseline ? diagnose({ ...source, report: baseline }, plans) : undefined;
  const [step, setStep] = useState(saved ? 2 : 0);
  const [brief, setBrief] = useState(saved?.brief ?? analysis?.brief ?? "");
  const [copy, setCopy] = useState(child?.copy ?? source?.copy ?? "");
  const [creativeId, setCreativeId] = useState(child?.creativeId ?? source?.creativeId);
  const [confirmed, setConfirmed] = useState(false);
  const creative = creatives.find(c => c.id === creativeId);
  const original = creatives.find(c => c.id === source?.creativeId);
  const cfg = settingsFor(source ?? plan);
  const audit = reviewIssues(source ?? plan, cfg, project?.prohibitedClaims ?? [], !!original);
  const alerts = reviewIssues({ ...plan, copy }, { ...cfg, qualified: true, landing: true, approval: "已通过" },
    project?.prohibitedClaims ?? [], !!creative);
  if (!baseline || !source || !analysis) return <div className={styles.callout}>
    <strong>{source ? "需要投放报表才能诊断" : "原计划已删除"}</strong>
    {source && <Button onClick={() => onReport(source)}>录入投放数据</Button>}
  </div>;
  const target = saved?.target ?? analysis.target;
  const eligible = baseline.views > 0 && baseline.spend > 0 && baseline.clicks <= baseline.views && baseline.orders !== null && baseline.orders <= baseline.clicks;
  const diagnosis = saved?.diagnosis ?? analysis.reason + analysis.evidence;
  const preview = { baseline, target, minimum: analysis.minimum, brief, diagnosis, focus: analysis.focus };
  const originalCopy = source.copy || original?.name || "";
  const rewrite = !project && source.creativeId === "camera" ? "街头摄影爱好者，带上复古微单，捕捉转角的光影。" :
    !project && source.creativeId === "trail" ? "山路起伏，先看越野跑鞋的鞋底细节。" :
    !project && source.creativeId === "audio" ? "地铁通勤，戴上耳机听完这一集播客。" :
    (analysis.focus === "0–3 秒 留存" ? "出发前，先看看这个细节。" : "你会在哪个场景用到它？") + originalCopy;
  const sourceName = source.name;
  const canCreate = confirmed && !alerts.length && !!brief.trim() && !!copy.trim() &&
    (creativeId !== source.creativeId || copy.trim() !== (source.copy ?? "").trim());
  function createDraft() {
    if (!canCreate || !source || !baseline || !analysis || !creativeId || child) return;
    const draft: Plan = {
      ...source, id: crypto.randomUUID(), name: source.name + " · 改版", status: "草稿",
      creativeId, copy: copy.trim(), note: brief.trim(), report: undefined, material: undefined, iterations: undefined, experiment: undefined, annotations: undefined,
      automation: { ...cfg, originalId: source.id, approval: "待核实", qualified: false, landing: false, enabled: false,
        history: ["投放优化 Agent · 已创建改版任务，等待审核"],
        optimization: { ...preview, brief: brief.trim() },
      },
    };
    onSave([draft, ...plans]);
    setStep(2);
  }
  return <div className={styles.agent}>
    <div className={styles.head}>
      <strong><Sparkles size={17} />投放优化 Agent</strong>
      <span>前端预览 · 本地规则分析</span>
    </div>
    <nav aria-label="优化流程">{steps.map((label, i) => <button key={label} aria-current={step === i ? "step" : undefined}
      disabled={i === 2 && !saved && (!!project || !eligible) || i === 1 && !eligible} onClick={() => setStep(i)}>
      {i < step ? <Check size={15} /> : <b>{i + 1}</b>}{label}
    </button>)}</nav>
    {step === 0 && <>
      <div className={styles.signal}>
        <div><span>实际成交成本</span><strong>{cpa(baseline)}</strong></div>
        <div><span>目标成本</span><strong>{money(target)}</strong></div>
        <div><span>相对目标</span><strong>{baseline.orders && target ? (baseline.spend > baseline.orders * target ? "+" : "") + ((baseline.spend / baseline.orders / target - 1) * 100).toFixed(0) + "%" : "—"}</strong></div>
      </div>
      <div className={styles.head}><b>{sourceName}</b><span>{accountFor(source.account).platform} · {source.audience}</span></div>
      <div className={styles.funnel}>{[["曝光", baseline.views], ["点击", baseline.clicks], ["成交", baseline.orders]].map(([label, n]) =>
        <div key={label}><span>{label}</span><strong>{n === null ? "—" : number(Number(n))}</strong></div>)}</div>
      <div className={styles.callout}>
        <strong>优先验证 · {saved?.focus ?? analysis.focus}</strong>
        <p>{diagnosis}</p>
        <span>点击率 {ctr(baseline)} · 点击后成交率 {conversion(baseline)} · 消耗 {money(baseline.spend)}</span>
      </div>
      <details><summary>查看诊断依据</summary>
        <p>成交成本 = 消耗 ÷ 成交订单。点击率 = 点击 ÷ 曝光。点击后成交率 = 成交订单 ÷ 点击。</p>
        <p>素材与受众差异可能影响结果。改版时只改变一个变量，复查时确认统计口径。</p>
      </details>
      {audit.length > 0 && <div className={styles.warning}><CircleAlert size={16} />{audit.join(" · ")}</div>}
      {!eligible && <Button onClick={() => onReport(source)}>补全投放数据</Button>}
      {eligible && <Button type="primary" onClick={() => {
        if (!saved && !copy) setCopy(rewrite);
        setStep(1);
      }}>{saved ? "查看改版任务" : "生成改版建议"} <ArrowRight size={15} /></Button>}
    </>}
    {step === 1 && <>
      <div className={styles.visuals}>
        <Poster creative={original} copy={source.copy || original?.name} index={0} version={1} />
        <Poster creative={creative} copy={copy} index={1} version={2} />
      </div>
      <label>改版要求<Input.TextArea rows={3} value={brief} disabled={!!saved} maxLength={500} onChange={e => setBrief(e.target.value)} /></label>
      <label>新版素材<Select value={creativeId} disabled={!!saved} options={creatives.map(c => ({ value: c.id, label: c.name }))} onChange={setCreativeId} /></label>
      <label>广告文案<Input.TextArea rows={2} value={copy} disabled={!!saved} maxLength={200} onChange={e => setCopy(e.target.value)} /></label>
      {!saved && <Button onClick={() => setCopy(rewrite)}>按建议改写文案</Button>}
      {alerts.length > 0 && <div className={styles.warning}>{alerts.join(" · ")}</div>}
      {saved ? <Button type="primary" onClick={() => setStep(2)}>查看复查结果</Button> : <>
        <Checkbox checked={confirmed} onChange={e => setConfirmed(e.target.checked)}>确认保留原版，创建独立草稿并重新审核</Checkbox>
        {copy.trim() === (source.copy ?? "").trim() && creativeId === source.creativeId && <span>请先调整素材或文案。</span>}
        <Button type="primary" disabled={!canCreate} onClick={createDraft}>保存新版草稿</Button>
        {!project && <Button onClick={() => setStep(2)}>预览复查结果</Button>}
      </>}
    </>}
    {step === 2 && <>
      {child && !sameAdvertiser(source, child) ? <p>账户或归因口径不同，请核对两版报表。</p> :
      <FollowUp draft={child} original={source.report} optimization={saved ?? preview} local={!!project} onAudit={() => child && onAudit(child)} onReport={() => child && onReport(child)}
        onSave={optimization => child && onSave(plans.map(p => p.id === child.id ? { ...p,
          automation: { ...settingsFor(p), optimization, history: ["复查 · " + optimization.followUp?.conclusion, ...settingsFor(p).history] } } : p))} />}
      {saved?.followUp && child && <span role="status">{!saved.followUp.sample && needsFollowUp(child, source)
        ? "日报已修订，请重新确认复查结论" : "已保存" + (saved.followUp.sample ? "示例" : "") + "复查 · " + saved.followUp.conclusion}</span>}
      {!child && <Button onClick={() => setStep(1)}>返回改版 · 未创建草稿</Button>}
    </>}
    {project && child && <Link to={"/projects/" + encodeURIComponent(project.id) + "?mode=tvc&view=shots&review=" + encodeURIComponent(child.id)}>
      带改版要求回工作台 <ArrowUpRight size={14} /></Link>}
  </div>;
}
