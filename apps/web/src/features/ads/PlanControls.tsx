import { App, Button, Checkbox, Input, InputNumber, Select, Switch } from "antd";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { accountFor, cpa, ctr, money, roas, type Creative, type Plan } from "./delivery";
import { diagnose } from "./diagnosis";
import { decide, launchIssues, policies, reviewIssues, settingsFor, strategyFields, validStrategy, type Approval, type Settings } from "./strategy";
import { economics, estimatedProfit } from "./planning";
import { OptimizationAgent } from "./OptimizationAgent";
import { PlanEditor } from "./PlanEditor";
import { PlanReview } from "./PlanReview";
import layout from "./PlanEditor.module.css";
import { Poster } from "./CreativeBoard";
import styles from "./Automation.module.css";

const sections = ["详情", "审核", "策略", "素材", "复盘", "Agent", "记录"] as const;
export type Section = typeof sections[number] | "编辑";
const approvals: Approval[] = ["待核实", "审核中", "已通过", "已拒绝"];

interface Props {
  plan: Plan;
  plans: Plan[];
  creatives: Creative[];
  project?: ProjectDetail;
  section: Section;
  onSection: (section: Section) => void;
  onSave: (plans: Plan[]) => void;
  onPlan: (plan: Plan, section: Section) => void;
}

export function PlanControls({ plan, plans, creatives, project, section, onSection, onSave, onPlan }: Props) {
  const { notification } = App.useApp();
  const saved = useMemo(() => settingsFor(plan), [plan]);
  const [settings, setSettings] = useState(saved);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    top.current?.scrollIntoView?.({ block: "start" });
  }, [section]);
  const [copy, setCopy] = useState(plan.copy ?? "");
  const [creativeId, setCreativeId] = useState(plan.creativeId);
  const [partner, setPartner] = useState<string>();
  const [ready, setReady] = useState(false);
  const [lastChange, setLastChange] = useState<{ before: Plan[]; after: Plan[] }>();
  const account = accountFor(plan.account);
  const policy = policies[account.platform];
  const creative = creatives.find(c => c.id === plan.creativeId);
  const claims = project?.prohibitedClaims ?? [];
  const issues = reviewIssues(plan, settings, claims, !!creative);
  const strategy = settings.strategy;
  const valid = validStrategy(strategy);
  const blockers = launchIssues(plan, saved, claims, !!creative);
  const profit = plan.business && plan.report ? estimatedProfit(plan.business, plan.report) : undefined;
  const peers = plans.filter(p => !p.material && p.id !== plan.id && p.account === plan.account && p.goal === plan.goal &&
    (!plan.business || p.business?.product === plan.business.product));
  const peer = partner ? peers.find(p => p.id === partner) : peers[0];
  const peerIssues = peer ? launchIssues(peer, settingsFor(peer), claims, creatives.some(c => c.id === peer.creativeId)) : [];
  const decision = peer ? decide([plan, peer], strategy, [...issues, ...peerIssues], ready) : undefined;
  const canRun = !blockers.length && valid && saved.enabled && settings.enabled && plan.status === "投放中" && saved === settings;
  const nextCreative = creatives.find(c => c.id === creativeId);
  const version = plan.automation?.originalId ? 2 : 1;
  const hint = plan.report ? diagnose(plan, plans).brief : "补充使用场景和商品卖点，保留原素材用于对照。";

  function log(p: Plan, config: Settings, action: string): Plan {
    const time = new Date().toLocaleString("zh-CN", { hour12: false });
    return { ...p, automation: { ...config, history: [time + " · " + action, ...config.history].slice(0, 50) } };
  }
  function save(action: string, update: Partial<Plan> = {}) {
    const config = { ...settings };
    if (update.targetCost && plan.business && update.targetCost !== plan.targetCost) {
      update.business = { ...plan.business, mode: "手动设置" };
    }
    const next = { ...plan, ...update };
    if (next.status === "投放中" && launchIssues(next, config, claims, !!creative).length) next.status = "已暂停";
    const changed = log(next, config, action);
    setSettings(changed.automation!);
    setLastChange(undefined);
    onSave(plans.map(p => p.id === plan.id ? changed : p));
    if (!project) notification.success({ title: action + " · 已保存到本地" });
  }
  function adjust() {
    if (!peer || !decision?.amount || !canRun) return;
    const updated = plans.map(p => {
      const index = p.id === plan.id ? 0 : p.id === peer.id ? 1 : -1;
      if (index < 0) return p;
      const budget = index === 0 ? decision.budgets[0] : decision.budgets[1];
      return log({ ...p, budget }, index === 0 ? settings : settingsFor(p), "预算 " + money(p.budget) + " → " + money(budget));
    });
    setLastChange({ before: plans, after: updated });
    setSettings(settingsFor(updated.find(p => p.id === plan.id)!));
    onSave(updated);
    setReady(false);
  }
  function createVersion() {
    if (!copy.trim() || !nextCreative) return;
    const draft: Plan = {
      ...plan, id: crypto.randomUUID(), name: plan.name + " · 改版", status: "草稿", creativeId, copy: copy.trim(),
      report: undefined, material: undefined, iterations: undefined, experiment: undefined, annotations: undefined, note: settings.rejection || undefined, automation: {
        ...settings, approval: "待核实", qualified: false, landing: false, enabled: false,
        originalId: plan.id, rejection: undefined, optimization: undefined, history: ["由「" + plan.name + "」改版，待审核"],
      },
    };
    onSave([draft, ...plans]);
    notification.success({ title: "已创建新版草稿", description: "新素材需重新审核。可在计划监控中查看。" });
    onPlan(draft, "审核");
  }

  const business = plan.business;
  const margin = business && economics(business);
  const original = plans.find(p => p.id === plan.automation?.originalId);
  const child = plans.find(p => p.automation?.originalId === plan.id && p.automation?.optimization);
  const target = saved.strategy.target;
  const launch = plan.status === "投放中" ? "投放中" : blockers.length ? "待检查" : "可开投";
  const currentSpend = plan.report?.spend ?? 0;
  const status = issues.length && saved.approval === "已通过" ? "待复核" : saved.approval;
  const configStatus = !saved.enabled ? "未启用" : plan.status === "投放中" && !blockers.length ? "已启用" : "已配置";
  const edit = () => onSection("编辑");
  const report = () => onSection("复盘");
  if (section === "编辑") return <PlanEditor inline initial={plan} selected={[]} projectId={project?.id ?? ""}
    projectName={project?.name} claims={claims} creatives={creatives} onClose={() => onSection("详情")}
    onSave={(items, review) => {
      const next = items[0];
      if (!next) return;
      if (next.id !== plan.id) {
        onSave([next, ...plans]);
        onPlan(next, "审核");
        return;
      }
      onSave(plans.map(p => p.id === plan.id ? next : p));
      setSettings(settingsFor(next));
      setCopy(next.copy ?? "");
      setCreativeId(next.creativeId);
      setReady(false);
      setLastChange(undefined);
      onSection(review || next.automation?.approval === "待核实" ? "审核" : "详情");
    }} />;
  return <div className={layout.layout} ref={top}>
    <div className={styles.controls}>
      <nav className={layout.nav} aria-label="计划工作区">{sections.map(s =>
        <button key={s} aria-current={s === section ? "step" : undefined} onClick={() => onSection(s)}>{s}</button>)}</nav>
      <div className={styles.line}><strong>{account.platform} · {account.name}</strong><span>{plan.status} · {plan.goal}</span></div>
      {section === "Agent" && <OptimizationAgent plan={plan} plans={plans} creatives={creatives} project={project}
        onSave={onSave} onAudit={p => onPlan(p, "审核")} onReport={p => onPlan(p, "复盘")} />}
      {section === "复盘" && <PlanReview inline key={plan.id} creatives={creatives} onPlans={next => {
        onSave(next);
        if (next.length > plans.length) onPlan(next[0]!, "复盘");
      }} plans={plans} plan={plan} creative={creative} projectId={project?.id ?? ""}
        onClose={() => onSection("详情")} onChange={next => onSave(plans.map(p => p.id === plan.id ? next : p))} />}
    {section === "详情" && <>
      {plan.business && <div className={styles.insight}>
        <strong>{plan.business.product || "待填写商品"} · {plan.placement?.channel} · {plan.placement?.bidding}</strong>
        <p>{plan.business.destination || "待填写推广对象"} · {plan.placement?.time}</p>
        <p>{plan.audience} {plan.placement?.keywords && " · " + plan.placement.keywords}</p>
        <p>成交成本目标 {plan.targetCost ? money(plan.targetCost) : "—"} · 预估利润 {profit === undefined ? "—" : money(profit)}</p>
      </div>}
      <Poster creative={creative} copy={plan.copy || creative?.name} index={0} version={version} />
      <div className={styles.fields}>
        {[
          ["消耗 / 预算", money(plan.report?.spend ?? 0) + " / " + money(plan.budget)],
          ["成交成本", plan.report ? cpa(plan.report) : "—"],
          ["点击率", plan.report ? ctr(plan.report) : "—"],
          ["投入产出比", plan.report ? roas(plan.report) : "—"],
        ].map(([key, value]) => <div key={key}><span>{key}</span><strong>{value}</strong></div>)}
      </div>
      <div className={styles.line}><Button onClick={edit}>编辑计划</Button><Button onClick={report}>投放复盘</Button>
        <Button type="primary" onClick={() => onSection("素材")}>优化素材</Button></div>
      <Button type="primary" disabled={plan.status !== "投放中" && (!!blockers.length || settings !== saved)} onClick={() => save(
        plan.status === "投放中" ? "暂停投放" : "启用投放", { status: plan.status === "投放中" ? "已暂停" : "投放中" },
      )}>{plan.status === "投放中" ? "暂停计划" : "启用计划"}</Button>
      {plan.status !== "投放中" && blockers.length > 0 && <ul>{blockers.map(item => <li key={item}>{item}</li>)}</ul>}
      {issues.length > 0 && <Button onClick={() => onSection("审核")}>处理审核 · {issues.length} 项</Button>}
    </>}
    {section === "审核" && <>
      <div className={styles.line}><strong><ShieldCheck size={16} />{policy.name} · 审核记录</strong>
        <a href={policy.url} target="_blank" rel="noreferrer">官方规则 <ArrowUpRight size={14} /></a></div>
      <span>手动登记平台结果，保存后按本地规则检查文案。</span>
      <div className={styles.planPreview}>
        <Poster creative={creative} copy={plan.copy || creative?.name} index={0} version={version} />
        <div><strong>{creative?.name ?? "待补充素材"}</strong><span>{business?.destination || "待填写商品页或推广对象"}</span></div>
      </div>
      <label>平台审核状态<Select value={settings.approval} options={approvals.map(value => ({ value }))}
        onChange={approval => setSettings({ ...settings, approval })} /></label>
      {settings.approval === "已拒绝" && <label>拒审原因<Input.TextArea rows={2} value={settings.rejection ?? ""} maxLength={300}
        placeholder="填写平台反馈，便于定位素材、资质或商品页问题"
        onChange={e => setSettings({ ...settings, rejection: e.target.value })} /></label>}
      <Checkbox checked={settings.qualified} onChange={e => setSettings({ ...settings, qualified: e.target.checked })}>{policy.check}</Checkbox>
      <Checkbox checked={settings.landing} onChange={e => setSettings({ ...settings, landing: e.target.checked })}>落地页与推广内容一致</Checkbox>
      <label>禁用词<Input value={settings.words} onChange={e => setSettings({ ...settings, words: e.target.value })} /></label>
      <span>项目禁用词 · {claims.join("、") || "无"}</span>
      {!plan.copy && <span>待填写广告文案</span>}
      {issues.length ? <ul>{issues.map(issue => <li key={issue}>{issue}</li>)}</ul> : <strong>本地预检通过</strong>}
      <Button type="primary" onClick={() => {
        save("审核记录 · " + settings.approval);
        if (!issues.length) onSection("详情");
      }}>保存审核记录</Button>
      <div className={styles.line}>
        <Button onClick={() => onSection("素材")}>修改素材与文案</Button>
        <Button onClick={edit}>调整计划与商品页</Button>
        <Button onClick={() => onSection("详情")}>开投检查</Button>
      </div>
      {project && <Link to={"/projects/" + encodeURIComponent(project.id) + "?mode=tvc&view=canvas&review=" + encodeURIComponent(plan.id)}>
        回工作台修改素材 <ArrowUpRight size={14} /></Link>}
    </>}
    {section === "策略" && <>
      <div className={styles.line}><strong>自动预算策略</strong>
        <Switch checked={settings.enabled} disabled={plan.goal !== "商品成交"} onChange={enabled => setSettings({ ...settings, enabled })} /></div>
      <div className={styles.fields}>{strategyFields.map(([key, name, min, max]) => <label key={key}>{name}
        <InputNumber min={min} max={max} precision={min === 1 ? 0 : 2} value={strategy[key]}
          onChange={value => setSettings({ ...settings, strategy: { ...strategy, [key]: value } })} />
      </label>)}</div>
      {issues.length > 0 && <span>可提前配置策略，审核通过后才能执行。</span>}
      {plan.goal !== "商品成交" && <span>当前预算调拨策略仅适用于商品成交目标。</span>}
      <Button type="primary" disabled={!valid} onClick={() => save("更新预算策略", { targetCost: strategy.target ?? undefined })}>保存策略</Button>
      <strong>预算调拨</strong>
      <span>同账户、同目标计划之间调拨，保留已消耗金额。当前为本地操作。</span>
      <Select value={peer?.id} placeholder="选择配对计划" options={peers.map(p => ({ value: p.id, label: p.name }))}
        onChange={id => { setPartner(id); setReady(false); }} />
      {!peers.length && <span>当前账户没有其他可配对的同目标计划。</span>}
      {peer && <>
        <Checkbox checked={ready} onChange={e => setReady(e.target.checked)}>确认报表周期一致，归因已完成</Checkbox>
        <div className={styles.insight}>{decision?.reason}
          {decision?.amount ? <p>{plan.name} {money(plan.budget)} → {money(decision.budgets[0])}<br />
            {peer.name} {money(peer.budget)} → {money(decision.budgets[1])}</p> : null}</div>
        {settings !== saved && <span>请先保存审核和策略设置。</span>}
        <Button disabled={!canRun || !decision?.amount} onClick={adjust}>应用预算调整</Button>
      </>}
      {lastChange?.after === plans && <Button onClick={() => {
        onSave(lastChange.before);
        setSettings(settingsFor(lastChange.before.find(p => p.id === plan.id)!));
        setLastChange(undefined);
      }}>撤销本次调拨</Button>}
    </>}
    {section === "素材" && <>
      <div className={styles.insight}>{settings.rejection || plan.note || hint}</div>
      <Poster creative={nextCreative} copy={copy} index={1} version={version + 1} />
      <label>广告素材<Select value={creativeId} options={creatives.map(c => ({ value: c.id, label: c.name }))} onChange={setCreativeId} /></label>
      <label>广告文案<Input.TextArea rows={3} maxLength={200} value={copy} onChange={e => setCopy(e.target.value)} /></label>
      <Button type="primary" disabled={!nextCreative || !copy.trim() || (copy.trim() === (plan.copy ?? "").trim() && creativeId === plan.creativeId)} onClick={createVersion}>保存新版草稿</Button>
      {project && <Link to={"/projects/" + encodeURIComponent(project.id) + "?mode=tvc&view=canvas&review=" + encodeURIComponent(plan.id)}>
        去工作台制作新素材 <ArrowUpRight size={14} /></Link>}
    </>}
    {section === "记录" && <>
      {plans.filter(p => p.automation?.originalId === plan.id).map(p => <Button key={p.id} onClick={() => onPlan(p, p.automation?.optimization ? "Agent" : "审核")}>{p.name} · {settingsFor(p).approval}</Button>)}
      {saved.history.map((action, i) => <div key={i}>{action}</div>)}
      {!saved.history.length && <span>暂无操作记录</span>}
    </>}
    </div>
    <aside className={layout.sidebar}>
      <div className={layout.estimate}>
        <span>{plan.goal === "商品成交" ? "目标成交成本" : "单计划预算"}</span>
        <strong>{plan.goal === "商品成交" ? target ? money(target) : "待设置" : money(plan.budget)}</strong>
        <div className={layout.row}><span>商品</span><b>{business?.product || creative?.name || "待补录"}</b></div>
        {business?.price && target ? <div className={layout.row}><span>最低投产比</span><b>{(Math.ceil(business.price / target * 100) / 100).toFixed(2)}</b></div> : null}
        {margin && <div className={layout.row}><span>每单广告前利润</span><b>{money(margin.margin)}</b></div>}
        <div className={layout.row}><span>已消耗 / 预算</span><b>{money(currentSpend)} / {money(plan.budget)}</b></div>
        <div className={styles.rail} data-warning={currentSpend >= plan.budget * 0.8}><i style={{ width: Math.min(100, currentSpend / plan.budget * 100) + "%" }} /></div>
        <div className={layout.row}><span>预估利润</span><b>{profit === undefined ? "—" : money(profit)}</b></div>
      </div>
      <div className={layout.recommendation}>
        <div className={layout.row}><span>平台审核</span><b>{status}</b></div>
        <div className={layout.row}><span>自动策略</span><b>{configStatus}</b></div>
        <div className={layout.row}><span>开投状态</span><b>{launch}</b></div>
        {plan.status !== "投放中" && blockers.length > 0 && <p>{blockers[0]}</p>}
        {plan.placement && <div className={layout.row}><span>投放模式</span><b>{plan.placement.channel} · {plan.placement.time}</b></div>}
        <Button onClick={edit}>{business ? "经营目标与 AI 推荐" : "补录经营目标与 AI 推荐"}</Button>
      </div>
      {original && <Button onClick={() => onPlan(original, "详情")}>查看原版计划</Button>}
      {child && <Button onClick={() => onPlan(child, "Agent")}>查看改版与复查</Button>}
      {section !== "审核" && issues.length > 0 && <Button onClick={() => onSection("审核")}>处理审核</Button>}
      {section !== "复盘" && !plan.report && <Button onClick={report}>录入投放数据</Button>}
      {section !== "Agent" && plan.report && <Button onClick={() => onSection("Agent")}>投放优化 Agent</Button>}
      <span>本地预览 · 未连接广告账户</span>
    </aside>
  </div>;
}
