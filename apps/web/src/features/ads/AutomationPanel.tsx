import { Button, Drawer, Input, Select } from "antd";
import { ArrowRight, ChevronRight, CircleAlert, Layers, Plus, Search, Settings2, ShieldCheck, Sparkles } from "lucide-react";
import { useState, type ReactNode } from "react";
import { IterationBoard } from "./IterationPanel";
import { signal } from "./iterations";
import { Link, useSearchParams } from "react-router";
import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { accountFor, accounts, budgetStatus, cpa, demoPlans, money, number, roas, totals, type Creative, type Plan } from "./delivery";
import { launchIssues, reviewIssues, settingsFor } from "./strategy";
import { estimatedProfit } from "./planning";
import { Thumbnail } from "./PlanEditor";
import { OverviewChart } from "./OverviewChart";
import { needsFollowUp } from "./dailyReports";
import { PlanControls, type Section } from "./PlanControls";
import styles from "./Automation.module.css";

interface Props {
  importButton: ReactNode;
  onReview: (id: string) => void;
  plans: Plan[];
  creatives: Creative[];
  project?: ProjectDetail;
  projectId: string;
  projects: { id: string; name: string }[];
  onSave: (plans: Plan[]) => void;
  onCreate: () => void;
  onPlans: () => void;
  onProject?: (id: string) => void;
}

export function Automation({ plans, creatives, project, projectId, projects, onSave, onCreate, onPlans, onProject, importButton, onReview }: Props) {
  const [platform, setPlatform] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const [filter, setFilter] = useState("");
  const [params, setParams] = useSearchParams();
  const [active, setActive] = useState<{ id: string; section: Section }>();
  const currentPanel = active ?? (params.has("audit") ? { id: params.get("audit")!, section: params.has("check") ? "详情" as const : "审核" as const } :
    params.has("agent") ? { id: params.get("agent")!, section: "Agent" as const } : undefined);
  function closePanel() {
    setActive(undefined);
    if (!params.has("agent") && !params.has("audit")) return;
    const next = new URLSearchParams(params);
    next.delete("audit");
    next.delete("check");
    next.delete("agent");
    setParams(next, { replace: true });
  }
  const current = plans.find(p => p.id === currentPanel?.id);
  const visible = plans.filter(p => (!platform || accountFor(p.account).platform === platform) &&
    (!status || (p.material ? "报表记录" : p.status) === status) &&
    [p.name, p.material?.advertiserId, p.material?.adId, p.material?.materialId, p.business?.product].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const stats = totals(visible);
  const budget = visible.reduce((sum, p) => sum + p.budget, 0);
  const running = visible.filter(p => p.status === "投放中").length;
  const profit = visible.filter(p => p.report).map(p => p.business ? estimatedProfit(p.business, p.report!) : undefined);
  const knownProfit = profit.filter((value): value is number => value !== undefined);
  const media = new Map(creatives.map(c => [c.id, c]));
  const find = (p: Plan) => media.get(p.creativeId);
  const issues = (p: Plan) => reviewIssues(p, settingsFor(p), project?.prohibitedClaims ?? [], !!find(p));
  const blockers = (p: Plan) => launchIssues(p, settingsFor(p), project?.prohibitedClaims ?? [], !!find(p));
  const open = (p: Plan, section: Section) => {
    if (p.material) {
      closePanel();
      setPending(false);
      onReview(p.id);
      return;
    }
    setActive({ id: p.id, section });
  };
  const optimizationFor = (p: Plan) => plans.find(q => q.automation?.originalId === p.id && q.automation.optimization);
  const tasks = visible.flatMap<{ plan: Plan; section: Section; icon: typeof ShieldCheck; title?: string; detail: string }>(p => {
    if (p.material) {
      const alert = signal(p);
      return alert ? [{ plan: p, section: "复盘", icon: CircleAlert, ...alert }] : [];
    }
    const settings = settingsFor(p);
    const audit = issues(p);
    const revision = optimizationFor(p);
    if (audit.length) return [{ plan: p, section: "审核", icon: ShieldCheck,
      title: settings.approval === "已拒绝" ? "审核未通过" : settings.approval === "审核中" ? "平台审核中" : "待核实审核",
      detail: settings.rejection || accountFor(p.account).platform }];
    if (p.business && p.status === "草稿") {
      const reason = blockers(p)[0];
      return [{ plan: p, section: reason?.includes("预算策略") ? "策略" : "详情", icon: CircleAlert,
        title: reason ? "待完成开投检查" : "待开启投放", detail: reason ?? "审核通过" }];
    }
    if (p.automation?.optimization && p.status === "投放中" && needsFollowUp(p, plans.find(q => q.id === p.automation?.originalId))) {
      return [{ plan: p, section: "Agent", icon: Sparkles, title: "改版待复查", detail: p.report ? "对比原版和新版" : "待录入投放数据" }];
    }
    if (budgetStatus(p)) return [{ plan: p, section: "策略" as const, icon: CircleAlert, title: budgetStatus(p), detail: "已消耗 " + Math.round(p.report!.spend / p.budget * 100) + "%" }];
    if (p.report?.daily?.some(d => !d.attributed)) {
      return [{ plan: p, section: "复盘", icon: CircleAlert, title: "订单归因中", detail: "补齐日报后再判断成交成本" }];
    }
    if (!revision && p.report?.orders && p.report.spend / p.report.orders > (settings.strategy.target ?? 0)) {
      return [{ plan: p, section: "Agent", icon: Sparkles, title: "成交成本偏高", detail: cpa(p.report) + " / 单 · 目标 " + money(settings.strategy.target ?? 0) }];
    }
    if (visible.length > 1 && p.report && p.report.spend > stats.spend * 0.35) {
      return [{ plan: p, section: "策略" as const, icon: CircleAlert, title: "消耗占比偏高", detail: "占总消耗 " + Math.round(p.report.spend / stats.spend * 100) + "%" }];
    }
    return [];
  });
  const suggested = tasks.find(item => item.section === "复盘" || item.section === "Agent")?.plan ?? visible.find(p => p.report || p.automation?.optimization);
  const taskList = (expanded: boolean) => <div className={expanded ? styles.allTasks : styles.tasks}>
    {tasks.filter(item => !expanded || !filter || item.section === filter).map(({ plan, section, title, detail, icon: Icon }) =>
      <button key={plan.id} data-section={section} onClick={() => open(plan, section)}>
        <i><Icon size={18} /></i>
        <div><strong>{title}</strong><span>{plan.name} · {detail}</span></div>
        {expanded && <div className={styles.taskInfo}>
          <strong>{accountFor(plan.account).platform} · {plan.material?.advertiserId ?? accountFor(plan.account).name}</strong>
          <span>{plan.material ? "报表记录" : plan.status} · {money(plan.report?.spend ?? 0)} / {plan.budget ? money(plan.budget) : "未填写"}</span>
        </div>}
        <ChevronRight size={16} />
      </button>)}
    {!tasks.some(item => !expanded || !filter || item.section === filter) && <div className={styles.empty}>暂无待处理事项</div>}
  </div>;
  const showTrend = !projectId && visible.length === demoPlans.length &&
    demoPlans.every(d => visible.some(p => p.id === d.id && JSON.stringify(p.report) === JSON.stringify(d.report)));
  const metrics = [
    ["广告消耗", money(stats.spend), budget ? "已填预算 " + money(budget) : "预算未填写"],
    ["成交金额", money(stats.sales), "成交 " + number(stats.orders) + " 单"],
    ["投入产出比", roas(stats), "成交金额 / 消耗"],
    ["成交成本", cpa(stats), "平均每单"],
    ["预估利润", knownProfit.length ? money(knownProfit.reduce((sum, value) => sum + value, 0)) : "—", knownProfit.length ? "覆盖 " + knownProfit.length + " / " + profit.length + " 份报表" : "待补成本、退款或归因"],
    visible.some(p => p.material) ? ["素材记录", String(visible.filter(p => p.material).length), "按计划和素材统计"] :
      ["投放中", running + " / " + visible.length, "自动策略已启用 " + visible.filter(p => settingsFor(p).enabled && p.status === "投放中" && !blockers(p).length).length + " 条"],
  ];
  return <div className={styles.root}>
    <header className={styles.line}>
      <div className={styles.line}>
        <h1>广告投放</h1>
        {onProject && <Select aria-label="投放项目" value={projectId} showSearch optionFilterProp="label"
          options={[{ value: "", label: "品牌推广 · 示例账户" }, ...projects.map(p => ({ value: p.id, label: p.name }))]} onChange={onProject} />}
        {!onProject && <span>{project?.name}</span>}
      </div>
      <div className={styles.line}>
        {importButton}
        <Button icon={<Sparkles size={15} />} disabled={!suggested} onClick={() => suggested && open(suggested, "Agent")}>投放优化 Agent</Button>
        <Button icon={<Layers size={15} />} onClick={onPlans}>计划与素材</Button>
        <Button type="primary" icon={<Plus size={16} />} onClick={onCreate}>新建计划</Button>
      </div>
    </header>
    <div className={styles.line}>
      <div className={styles.platforms}>{["", ...new Set(accounts.map(a => a.platform))].map(value =>
        <button key={value} aria-pressed={platform === value} onClick={() => setPlatform(value)}>{value || "全部平台"}</button>)}</div>
      {projectId && <div className={styles.line}><IterationBoard plans={plans} open={onReview} /></div>}
      <span>{projectId ? "项目报表" : "示例数据 · 选择项目后导入素材报表"} · 模拟投放 · 账户未连接</span>
    </div>
    <section className={styles.metrics}>
      {metrics.map(([name, value, detail]) => <div key={name}>
        <span>{name}</span><strong>{value}</strong><small>{detail}</small>
      </div>)}
    </section>
    <div className={styles.grid}>
      <OverviewChart plans={visible} showTrend={showTrend} />
      <section className={styles.panel}>
        <div className={styles.line}><h2>待处理 <span>{tasks.length}</span></h2>
          <button className={styles.taskLink} onClick={() => { setFilter(""); setPending(true); }}>查看全部 <ArrowRight size={14} /></button>
        </div>
        {taskList(false)}
      </section>
    </div>
    <section className={styles.list}>
      <div className={styles.line}>
        <h2>计划监控 <span>{visible.length}</span></h2>
        <div className={styles.line}>
          <Input aria-label="搜索计划" allowClear prefix={<Search size={15} />} placeholder="搜索计划" value={query} onChange={e => setQuery(e.target.value)} />
          <Select aria-label="筛选状态" value={status} options={["", "投放中", "已暂停", "草稿", "报表记录"].map(value => ({ value, label: value || "全部状态" }))} onChange={setStatus} />
        </div>
      </div>
      <div className={styles.scroll}>
        <table>
          <thead><tr>{["计划 / 账户", "状态", "审核 / 归因", "消耗 / 预算", "成交成本", "投入产出比", "策略 / 监控", "操作"].map(x => <th key={x}>{x}</th>)}</tr></thead>
          <tbody>{visible.map(p => {
            const settings = settingsFor(p);
            const warnings = issues(p);
            const account = accountFor(p.account);
            if (p.material && p.report) return <tr key={p.id}>
              <td><button className={styles.plan} onClick={() => onReview(p.id)}>
                <Thumbnail creative={find(p)} /><div><strong>{p.name}</strong><span>抖音 · {p.material.advertiserId}</span></div>
              </button></td>
              <td>报表记录</td><td>{p.report.daily?.some(d => !d.attributed) ? "归因中" : "归因完成"}</td>
              <td>{money(p.report.spend)} <span>/ {p.budget ? money(p.budget) : "未填写"}</span></td>
              <td>{cpa(p.report)}</td><td>{roas(p.report)}</td>
              <td>{signal(p)?.title ?? "仅监控"}</td>
              <td><button className={styles.action} onClick={() => onReview(p.id)}>素材复盘 <ArrowRight size={14} /></button></td>
            </tr>;
            const pct = p.budget ? (p.report?.spend ?? 0) / p.budget * 100 : 0;
            return <tr key={p.id}>
              <td><button className={styles.plan} onClick={() => open(p, "详情")}>
                <Thumbnail creative={find(p)} /><div><strong>{p.name}</strong><span>{account.platform} · {account.name}</span></div>
              </button></td>
              <td><span className={styles.status} data-active={p.status === "投放中"}>{p.status === "草稿" && !blockers(p).length ? "待开投" : p.status}</span></td>
              <td><button data-warning={!!warnings.length} onClick={() => open(p, "审核")}>{warnings.length && settings.approval === "已通过" ? "待复核" : settings.approval}</button></td>
              <td>{money(p.report?.spend ?? 0)} <span>/ {money(p.budget)}</span>
                <div className={styles.rail} data-warning={pct >= 80}><i style={{ width: Math.min(100, pct) + "%" }} /></div>
              </td>
              <td>{p.report ? <button className={styles.action} onClick={() => open(p, "Agent")}>{cpa(p.report)} <Sparkles size={13} /></button> :
                p.automation?.optimization ? <button onClick={() => open(p, "Agent")}>复查</button> : "—"}</td>
              <td>{p.report ? roas(p.report) : "—"}</td>
              <td><button className={styles.action} onClick={() => open(p, "策略")}><Settings2 size={15} />
                {settings.enabled ? p.status === "投放中" && !blockers(p).length ? "已启用" : "已配置" : "未启用"}</button></td>
              <td><button className={styles.action} onClick={() => open(p, "详情")}>详情 <ArrowRight size={14} /></button></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      {!visible.length && <div className={styles.empty}>{plans.length ? "没有匹配的计划" : "新建计划后可配置审核和预算策略"}</div>}
    </section>
    {pending && !current && <Drawer open title="待处理" size={780} onClose={() => setPending(false)}>
      <div className={styles.root}>
        <div className={styles.line}>
          <div className={styles.platforms}>{["", "复盘", "审核", "策略", "详情", "Agent"].map(section =>
            <button key={section} aria-pressed={filter === section} onClick={() => setFilter(section)}>
              {section === "详情" ? "开投检查" : section || "全部"} {tasks.filter(t => !section || t.section === section).length}
            </button>)}</div>
          <span>{platform || "全部平台"} · {project?.name ?? "示例账户"}</span>
        </div>
        {taskList(true)}
      </div>
    </Drawer>}
    {current && !current.material && currentPanel && <Drawer open title={current.name} size={960} onClose={closePanel}>
      <PlanControls key={current.id} plan={current} plans={plans} creatives={creatives.filter(c => !c.id.startsWith("material:"))} project={project}
        section={currentPanel.section} onSection={section => open(current, section)} onSave={onSave} onPlan={open} />
    </Drawer>}
    {projectId && <Link to={"/projects/" + encodeURIComponent(projectId) + "?mode=tvc&view=shots"}>回工作台生成下一版视频</Link>}
  </div>;
}
