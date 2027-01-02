import { compareMaterial, testVariable } from "@ecomgen/contracts";
import { Button, Drawer, Input, Select } from "antd";
import { useState } from "react";
import { cpa, money, type Plan } from "./delivery";
import { businessDate, progress, type Iteration } from "./iterations";
import { estimatedProfit } from "./planning";
import ui from "./Materials.module.css";

function records(plans: Plan[]) {
  const index = new Map(plans.map(plan => [plan.id, plan]));
  return plans.flatMap(plan => (plan.iterations ?? []).map(task => ({
    plan, task, status: progress(plan, task, task.variant ? index.get(task.variant) : undefined),
  })));
}

export function IterationBoard({ plans, open }: { plans: Plan[]; open: (id: string) => void }) {
  const [mode, setMode] = useState<"改版任务" | "项目经验库">();
  const [query, setQuery] = useState("");
  const items = records(plans);
  const work = items.filter(item => item.status !== "已复查").sort((a, b) => a.task.due.localeCompare(b.task.due));
  const history = items.filter(item => item.status === "已复查");
  const matches = (mode === "项目经验库" ? history : work).filter(({ plan, task, status }) =>
    [plan.name, plan.business?.product, task.owner, task.focus, task.brief, task.result?.note, task.result?.decision, status]
      .join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <Button onClick={() => { setMode("改版任务"); setQuery(""); }}>改版任务 {work.length}</Button>
    <Button onClick={() => { setMode("项目经验库"); setQuery(""); }}>项目经验库 {history.length}</Button>
    {mode && <Drawer open title={mode} size={540} onClose={() => setMode(undefined)}>
      <div className={ui.stack}>
        <Input allowClear placeholder="搜索商品、负责人、改版方向或结论" value={query} onChange={e => setQuery(e.target.value)} />
        {!matches.length && <small>{query ? "没有匹配的记录" : mode === "改版任务" ? "从素材复盘创建改版任务" : "确认同期复查后，记录会在此处汇总"}</small>}
        {matches.map(({ plan, task, status }) => <div className={ui.card} key={task.id}>
          <strong>{status} · {plan.name}</strong>
          <small>{task.owner} · 截止 {task.due} · {task.focus}</small>
          <span>{task.brief}</span>
          {status === "已复查" && task.result && <><b>{task.result.decision} · {cpa(task.result.before)} → {cpa(task.result.after)}</b>
            <span>{task.result.note}</span></>}
          <Button onClick={() => { setMode(undefined); open(plan.id); }}>查看素材复盘</Button>
        </div>)}
      </div>
    </Drawer>}
  </>;
}

function Check({ plan, task, plans, update }: {
  plan: Plan; task: Iteration; plans: Plan[]; update: (item: Iteration) => void;
}) {
  const [note, setNote] = useState(task.result?.note ?? "");
  const peer = plans.find(p => p.id === task.variant);
  const status = progress(plan, task, peer);
  const compared = peer && compareMaterial(plan, peer);
  const snapshot = compared?.snapshot;
  const linked = new Set(plans.flatMap(p => p.iterations?.map(t => t.variant) ?? []));
  const choices = plans.filter(p => !linked.has(p.id) && testVariable(plan, p));
  const profit = snapshot && peer?.business && estimatedProfit(peer.business, snapshot.after);
  return <div className={ui.card}>
    <strong>{status} · {task.focus}</strong>
    <small>{task.owner} · 截止 {task.due}</small>
    <span>{task.brief}</span>
    {!task.variant && <>
      {!task.delivered && <Button onClick={() => update({ ...task, delivered: true })}>标记已制作</Button>}
      <Select aria-label="选择新版素材" placeholder="关联已导入的新版" showSearch optionFilterProp="label"
        options={choices.map(p => ({ label: `${p.name} · ${p.material!.adId} · 仅改${testVariable(plan, p)}`, value: p.id }))}
        onChange={id => update({ ...task, variant: id, delivered: true })} />
      {!choices.length && <small>导入新版报表并核对两版的广告主、商品、归因窗口、价格、落地页、时段和出价。素材、受众、文案仅允许一项不同。每个新版只关联一次。</small>}
    </>}
    {peer && <span>新版 · {peer.name} · {peer.material?.adId}</span>}
    {peer && !task.result && <Button onClick={() => update({ ...task, variant: undefined })}>重新选择新版</Button>}
    {compared?.issue && <small>{compared.issue}</small>}
    {snapshot && <><b>{snapshot.decision}</b>
      <span>{snapshot.after.daily![0]!.date} 至 {snapshot.after.daily!.at(-1)!.date} · 仅改{compared.variable}
        <br />成交成本 {cpa(snapshot.before)} → {cpa(snapshot.after)} · 目标 {money(snapshot.target)}
        <br />成交 {snapshot.before.orders} → {snapshot.after.orders} 单 · 按新版单量估算{compared.difference >= 0 ? "节省" : "多花"} {money(Math.abs(compared.difference))}
        <br />新版退款后预估贡献利润 {profit == null ? "待补退款和成本" : money(profit)}</span>
      {status === "已复查" ? <span>{task.result?.note}</span> : <>
        <small>同期观察仅供判断。请核实分流、优惠及其他变更，并记录下一步决定。</small>
        <Input.TextArea aria-label="复查记录" value={note} maxLength={1000} onChange={e => setNote(e.target.value)} />
        <Button disabled={!note.trim()} type="primary" onClick={() => update({ ...task, result: {
          ...snapshot, note: note.trim(), savedAt: new Date().toISOString(),
        } })}>确认复查并归档</Button>
      </>}
    </>}
  </div>;
}

export function IterationPanel({ plan, plans, focus, suggestion, change }: {
  plan: Plan; plans: Plan[]; focus: string; suggestion: string; change: (plan: Plan) => void;
}) {
  const [owner, setOwner] = useState("");
  const [due, setDue] = useState("");
  const [brief, setBrief] = useState(suggestion);
  const tasks = plan.iterations ?? [];
  const history = records(plans).filter(row => row.status === "已复查");
  function create() {
    const task = { id: crypto.randomUUID(), created: new Date().toISOString(), owner: owner.trim(), due, brief: brief.trim(), focus };
    change({ ...plan, iterations: [task, ...tasks] });
    setOwner("");
    setDue("");
  }
  return <section className={ui.stack}>
    <strong>改版与验证</strong>
    {tasks.map(task => <Check key={task.id} task={task} plans={plans} plan={plan}
      update={item => change({ ...plan, iterations: tasks.map(t => t.id === item.id ? item : t) })} />)}
    <details open={!tasks.length}><summary>{tasks.length >= 100 ? "已达到每条素材 100 个任务的上限" : "新建改版任务"}</summary>
      <div className={ui.stack}>
        {history.length > 0 && <Select aria-label="复用经验" placeholder="从项目经验库复用要求" value={undefined}
          options={history.map(({ task }) => ({ label: `${task.result!.decision} · ${task.brief}`, value: task.id }))}
          onChange={id => setBrief(history.find(row => row.task.id === id)!.task.brief)} />}
        <Input.TextArea aria-label="改版要求" rows={3} maxLength={1500} value={brief} onChange={e => setBrief(e.target.value)} />
        <div className={ui.grid}>
          <label>负责人<Input aria-label="负责人" maxLength={80} value={owner} onChange={e => setOwner(e.target.value)} /></label>
          <label>截止日期<Input aria-label="截止日期" type="date" min={businessDate()} value={due} onChange={e => setDue(e.target.value)} /></label>
        </div>
        <Button type="primary" disabled={!owner.trim() || !brief.trim() || due < businessDate() || tasks.length >= 100} onClick={create}>创建改版任务</Button>
      </div>
    </details>
  </section>;
}
