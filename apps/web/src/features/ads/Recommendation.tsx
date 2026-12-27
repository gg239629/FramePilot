import { App, Button, Checkbox, Input, Select } from "antd";
import { ArrowUpRight, ChartColumn, Columns2, Copy, Download, Ellipsis, Pause, Play, Plus, Search, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { useProjects } from "../../api/hooks/useProjects";
import { PlanEditor, Thumbnail } from "./PlanEditor";
import { PlanReview } from "./PlanReview";
import { PlanCompare } from "./PlanCompare";
import { Automation } from "./AutomationPanel";
import { launchIssues, reviewIssues, settingsFor } from "./strategy";
import { accountFor, accounts, budgetStatus, cpa, ctr, money, number, planKey, projectCreatives, readPlans, roas, samples, totals,
  type Creative, type Plan, type Status } from "./delivery";
import styles from "./Delivery.module.css";

function Summary({ plans }: { plans: Plan[] }) {
  const total = totals(plans);
  const budget = plans.reduce((sum, plan) => sum + plan.budget, 0);
  const hasReport = plans.some((plan) => plan.report);
  const percent = budget ? (total.spend / budget) * 100 : 0;
  const stats = [
    ["曝光量", number(total.views)], ["点击率", ctr(total)], ["成交订单", number(total.orders)],
    ["成交成本", cpa(total)], ["投入产出比", roas(total)],
  ];
  return <section className={styles.summary} aria-label="投放概览">
    <div className={styles.spend}>
      <span>总消耗</span>
      <strong>{hasReport ? money(total.spend) : "—"}</strong>
      <div className={styles.rail} data-over={percent > 100}><i style={{ width: Math.min(100, percent) + "%" }} /></div>
      <small>预算 {money(budget)} <b>{hasReport ? percent.toFixed(1) + "%" : "—"}</b></small>
    </div>
    {stats.map(([label, value]) => <div key={label}>
      <span>{label}</span><strong>{hasReport ? value : "—"}</strong>
      <small>{label === "点击率" && hasReport ? number(total.clicks) + " 次点击" :
        label === "投入产出比" && hasReport ? "成交额 " + money(total.sales) :
        label === "成交成本" ? "消耗 / 订单" : label === "曝光量" ? "累计曝光" : "累计成交"}</small>
    </div>)}
  </section>;
}

function Breakdown({ plans, creatives, onReview }: { plans: Plan[]; creatives: Creative[]; onReview: (plan: Plan) => void }) {
  const ranked = creatives.map((item) => {
    const related = plans.filter((plan) => plan.creativeId === item.id && plan.report);
    return { item, related, report: totals(related) };
  }).filter((row) => row.related.length).sort((a, b) => b.report.sales - a.report.sales);
  const maxSales = Math.max(1, ...ranked.map((row) => row.report.sales));
  return <div className={styles.ranking}>
    <div className={styles.heading}><strong>素材成交额</strong><span>按素材汇总当前筛选的计划</span></div>
    {!ranked.length && <div className={styles.empty}>录入投放数据后即可对比素材表现</div>}
    {ranked.map(({ item, related, report }) => <article key={item.id}>
      <Thumbnail creative={item} />
      <div className={styles.rankName}><strong>{item.name}</strong><span>{related.length} 个计划 · 点击率 {ctr(report)}</span></div>
      <div className={styles.sales}><strong>{money(report.sales)}</strong>
        <div className={styles.rail}><i style={{ width: report.sales / maxSales * 100 + "%" }} /></div>
      </div>
      <span>投入产出比 <b>{roas(report)}</b></span>
      <Select size="small" aria-label={item.name + "复盘计划"} placeholder="选择计划复盘" value={undefined}
        options={related.map((plan) => ({ value: plan.id, label: plan.name }))}
        onChange={(id) => onReview(related.find((plan) => plan.id === id)!)} />
    </article>)}
  </div>;
}

function exportPlans(plans: Plan[]) {
  const rows = [["计划", "平台", "账户", "状态", "目标", "开始日期", "结束日期", "目标成交成本", "预算", "消耗", "曝光量", "点击量", "订单", "成交额", "点击率", "成交成本", "投入产出比", "文案", "复盘备注"],
    ...plans.map((p) => [p.name, accountFor(p.account).platform, accountFor(p.account).name, p.status, p.goal,
      p.startDate, p.endDate, p.targetCost, p.budget,
      p.report?.spend, p.report?.views, p.report?.clicks, p.report?.orders, p.report?.sales,
      p.report && ctr(p.report), p.report && cpa(p.report), p.report && roas(p.report), p.copy, p.note])];
  const csv = rows.map((row) => row.map((cell) => {
    const value = String(cell ?? "").replace(/^[\s]*[=+@-]/, (match) => "'" + match);
    return '"' + value.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "FramePilot-投放预览.csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Recommendation({ project, loading, embedded = false }: { project?: ProjectDetail; loading: boolean; embedded?: boolean }) {
  const [params, setParams] = useSearchParams();
  const projectId = embedded ? project!.id : params.get("project") ?? "";
  const baseParams: Record<string, string> = embedded
    ? { mode: params.get("mode") ?? "tvc", view: params.get("view") ?? "canvas", delivery: "1" }
    : projectId ? { project: projectId } : {};
  const projects = useProjects();
  const { notification, modal } = App.useApp();
  const [plans, setPlans] = useState<Plan[]>(() => readPlans(projectId).map(plan =>
    plan.status === "投放中" && settingsFor(plan).approval !== "已通过" ? { ...plan, status: "已暂停" } : plan));
  const [tab, setTab] = useState<"plans" | "assets">("plans");
  const automated = params.get("tab") === "automation" || (!params.has("tab") && !params.has("media") && !params.has("review"));
  const [platform, setPlatform] = useState(params.has("media") ? "" : params.get("platform") ?? "");
  const [account, setAccount] = useState("");
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const [editor, setEditor] = useState<Plan | "new" | null>(params.has("media") || params.has("new") ? "new" : null);
  const [review, setReview] = useState<string | undefined>(params.get("review") ?? undefined);
  const creatives = project ? projectCreatives(project) : projectId ? [] : samples;
  const findCreative = (id: string) => creatives.find((item) => item.id === id);
  const visible = plans.filter((p) => (!platform || accountFor(p.account).platform === platform)
    && (!account || p.account === account) && (!status || p.status === status)
    && p.name.toLowerCase().includes(query.trim().toLowerCase()));
  const selected = visible.filter((plan) => checked.includes(plan.id));
  const current = plans.find((plan) => plan.id === review);
  const chosen = creatives.filter((item) => params.getAll("media").includes(item.id)).map((item) => item.id);
  const budgetAlerts = visible.filter(budgetStatus);
  const claims = project?.prohibitedClaims ?? [];
  const blockers = (plan: Plan) => launchIssues(plan, settingsFor(plan), claims, !!findCreative(plan.creativeId));
  const blockedSelection = selected.filter(plan => blockers(plan).length > 0);

  function save(next: Plan[]) {
    setPlans(next);
    try {
      localStorage.setItem(planKey(projectId), JSON.stringify(next));
    } catch {
      notification.warning({ title: "浏览器存储不可用，本次修改仅在当前页面有效" });
    }
  }
  function closeEditor() {
    setEditor(null);
    if (params.has("media") || params.has("new")) setParams({ ...baseParams, tab: automated ? "automation" : "plans" }, { replace: true });
  }
  function savePlans(items: Plan[], review = false) {
    save([...items, ...plans.filter((p) => !items.some((item) => item.id === p.id))]);
    setTab("plans");
    setQuery("");
    setPlatform("");
    setAccount("");
    setStatus("");
    setChecked([]);
    closeEditor();
    if (review && items[0]) setParams({ ...baseParams, tab: "automation", audit: items[0].id });
    notification.success({ title: editor === "new" ? "已保存 " + items.length + " 个本地草稿" : "已保存计划" });
  }
  function changeStatus(targets: Plan[], next: Status) {
    if (next === "投放中" && targets.some(p => blockers(p).length)) {
      notification.warning({ title: "请先完成审核和投放前检查" });
      return;
    }
    save(plans.map((p) => targets.includes(p) ? { ...p, status: next } : p));
    setChecked([]);
    notification.success({ title: "已更新预览状态", description: "未向广告平台提交请求" });
  }
  function copy(targets: Plan[]) {
    const copies = targets.map((item): Plan => ({
      ...item, id: crypto.randomUUID(), name: item.name + " · 副本", status: "草稿", report: undefined, note: undefined, automation: undefined,
    }));
    save([...copies, ...plans]);
    setChecked([]);
    setStatus("");
    setQuery("");
    notification.success({ title: "已复制为草稿，可编辑投放账户" });
  }
  function remove(targets: Plan[]) {
    modal.confirm({ title: "删除 " + targets.length + " 个本地计划？", content: "该计划的录入数据和复盘备注也会删除。",
      okText: "删除", cancelText: "取消", okButtonProps: { danger: true },
      onOk: () => { save(plans.filter((p) => !targets.includes(p))); setChecked([]); } });
  }
  const all = visible.length > 0 && selected.length === visible.length;
  const changeFilter = (update: () => void) => { setChecked([]); update(); };
  return <div className={styles.delivery}>
    {automated && <Automation key={projectId} plans={plans} creatives={creatives} project={project}
      onSave={save} onCreate={() => setEditor("new")}
      onPlans={() => setParams({ ...baseParams, tab: "plans" })} onProject={embedded ? undefined : id => setParams({ ...(id ? { project: id } : {}), tab: "automation" })}
      projects={projects.data?.items ?? []} projectId={projectId} />}
    {!automated && <>
    <div className={styles.top}>
      <div className={styles.project}>
        {embedded ? <strong className={styles.heading}>广告投放</strong> : <Select aria-label="投放项目" showSearch optionFilterProp="label" value={projectId}
          options={[{ label: "示例项目 · 品牌推广", value: "" },
            ...(projects.data?.items.map((item) => ({ value: item.id, label: item.name })) ?? [])]}
          onChange={(id) => setParams({ ...(id ? { project: id } : {}), tab: "plans" })} />}
        <span>{projectId ? "前端预览 · 本地计划 · 手动录入数据" : "示例账户与模拟数据"}</span>
      </div>
      <div className={styles.actions}>
        <Button icon={<ChartColumn size={16} />} onClick={() => setParams({ ...baseParams, tab: "automation" })}>自动投放</Button>
        <Button icon={<Download size={15} />} disabled={!visible.length} onClick={() => exportPlans(selected.length ? selected : visible)}>导出报表</Button>
        <Button type="primary" icon={<Plus size={16} />} disabled={loading} onClick={() => setEditor("new")}>新建计划</Button>
      </div>
    </div>
    <Summary plans={visible} />
    <section className={styles.panel}>
      <div className={styles.toolbar}>
        <div className={styles.tabs}>
          <button aria-pressed={tab === "plans"} onClick={() => setTab("plans")}>投放计划 <span>{visible.length}</span></button>
          <button aria-pressed={tab === "assets"} onClick={() => { setTab("assets"); setChecked([]); }}>素材表现</button>
        </div>
        <div className={styles.filters}>
          <Input aria-label="搜索计划" prefix={<Search size={15} />} allowClear placeholder="搜索计划" value={query}
            onChange={(event) => changeFilter(() => setQuery(event.target.value))} />
          <Select aria-label="筛选平台" value={platform} onChange={(value) => changeFilter(() => { setPlatform(value); setAccount(""); })}
            options={["", "抖音", "小红书", "快手"].map((value) => ({ value, label: value || "全部平台" }))} />
          <Select aria-label="筛选账户" value={account} onChange={(value) => changeFilter(() => setAccount(value))}
            options={[{ value: "", label: "全部账户" }, ...accounts.filter((a) => !platform || a.platform === platform)
              .map((a) => ({ value: a.id, label: a.name }))]} />
          <Select aria-label="筛选状态" value={status} onChange={(value) => changeFilter(() => setStatus(value))}
            options={["", "投放中", "已暂停", "草稿"].map((value) => ({ value, label: value || "全部状态" }))} />
        </div>
      </div>
      {tab === "assets" ? <Breakdown plans={visible} creatives={creatives} onReview={(p) => setReview(p.id)} /> : <>
        {budgetAlerts.length > 0 && <div className={styles.budgetAlert}>
          {budgetAlerts.length} 个计划已使用至少 80% 的预算
          {budgetAlerts.some((plan) => plan.report!.spend > plan.budget) && "，请检查超支计划"}
        </div>}
        {selected.length > 0 && <div className={styles.bulk}>
          已选 {selected.length} 项
          <Button size="small" icon={<Columns2 size={14} />} disabled={selected.length !== 2}
            onClick={() => setComparing(true)}>对比计划</Button>
          <Button size="small" icon={<Play size={13} />} disabled={blockedSelection.length > 0}
            onClick={() => changeStatus(selected, "投放中")}>模拟启用</Button>
          {blockedSelection.length > 0 && <span className={styles.blocked}>{blockedSelection.length} 项未通过开投检查</span>}
          <Button size="small" icon={<Pause size={13} />} onClick={() => changeStatus(selected, "已暂停")}>暂停</Button>
          <Button size="small" icon={<Copy size={13} />} onClick={() => copy(selected)}>复制</Button>
          <Button size="small" danger icon={<Trash2 size={13} />} onClick={() => remove(selected)}>删除</Button>
        </div>}
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead><tr>
              <th><Checkbox aria-label="全选计划" disabled={!visible.length} checked={all} indeterminate={!all && selected.length > 0}
                onChange={(event) => setChecked(event.target.checked ? visible.map((p) => p.id) : [])} /></th>
              <th>计划与素材</th><th>平台 / 账户</th><th>状态</th><th>消耗 / 预算</th>
              <th>点击率</th><th>成交订单</th><th>成交成本</th><th>投入产出比</th><th>操作</th>
            </tr></thead>
            <tbody>{visible.map((p) => {
              const creative = findCreative(p.creativeId);
              const a = accountFor(p.account);
              const isActive = p.status === "投放中";
              const settings = settingsFor(p);
              const audit = reviewIssues(p, settings, claims, !!creative);
              const issues = blockers(p);
              const approval = settings.approval === "已通过" && audit.length ? "待复核" : settings.approval;
              return <tr key={p.id} data-checked={checked.includes(p.id)}>
                <td><Checkbox aria-label={"选择" + p.name} checked={checked.includes(p.id)}
                  onChange={(event) => setChecked(event.target.checked ? [...checked, p.id] : checked.filter((id) => id !== p.id))} /></td>
                <td><button className={styles.plan} onClick={() => setReview(p.id)}>
                  <Thumbnail creative={creative} /><span><strong>{p.name}</strong><small>{creative?.name ?? "素材不可用"}</small></span>
                </button></td>
                <td><span className={styles.platform} data-platform={a.platform}>{a.platform}</span><small>{a.name}</small></td>
                <td>
                  <span className={styles.status} data-status={p.status}>{p.status}</span>
                  <Link className={styles.checkLink} data-blocked={issues.length > 0}
                    title={issues.join("；") || "审核通过"}
                    to={"?" + new URLSearchParams({ ...baseParams, tab: "automation", audit: p.id, ...(audit.length ? {} : { check: "1" }) })}>
                    {audit.length ? "审核 · " + approval : issues.length ? "待开投检查" : "审核通过"}
                  </Link>
                </td>
                <td>{p.report ? money(p.report.spend) : "—"}
                  <small>{money(p.budget)}{budgetStatus(p) && <em className={styles.warning}>{budgetStatus(p)}</em>}</small>
                </td>
                <td>{p.report ? ctr(p.report) : "—"}</td><td>{p.report ? number(p.report.orders) : "—"}</td>
                <td>{p.report ? cpa(p.report) : "—"}</td>
                <td><strong className={styles.roas}>{p.report ? roas(p.report) : "—"}</strong></td>
                <td><div className={styles.rowActions}>
                  <button onClick={() => setReview(p.id)}>复盘</button>
                  <button aria-label={(isActive ? "暂停" : "模拟启用") + p.name}
                    disabled={!isActive && issues.length > 0}
                    title={isActive ? "暂停" : issues.join("；") || "模拟启用"}
                    onClick={() => changeStatus([p], isActive ? "已暂停" : "投放中")}>
                    {isActive ? <Pause size={15} /> : <Play size={15} />}
                  </button>
                  <button aria-label={"编辑" + p.name} title="编辑计划" onClick={() => setEditor(p)}><Ellipsis size={18} /></button>
                </div></td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        {!visible.length && <div className={styles.empty}>
          <ChartColumn size={30} />
          {loading ? "正在读取项目素材" : plans.length ? "没有符合筛选条件的计划" : "用项目素材创建第一条投放计划"}
          {!loading && !plans.length && !creatives.length && <Link to={"/projects/" + encodeURIComponent(projectId) + "?mode=tvc&view=canvas"}>去创作素材</Link>}
        </div>}
      </>}
    </section>
    <div className={styles.bottom}>
      <span>投放状态仅供预览，不会提交广告或产生费用</span>
      <Link to={projectId ? "/projects/" + encodeURIComponent(projectId) + "?mode=tvc&view=shots" : "/"}>
        {projectId ? "回工作台生成下一版视频" : "返回工作台"} <ArrowUpRight size={15} />
      </Link>
    </div>
    </>}
    {editor && !loading && <PlanEditor projectId={projectId} projectName={project?.name} claims={project?.prohibitedClaims ?? []}
      creatives={creatives} selected={chosen} platform={params.get("platform") ?? platform}
      initial={editor === "new" ? undefined : editor} onSave={savePlans} onClose={closeEditor} />}
    {comparing && !current && selected.length === 2 && <PlanCompare plans={[selected[0]!, selected[1]!]}
      creatives={creatives} onClose={() => setComparing(false)} onReview={(plan) => setReview(plan.id)} />}
    {current && <PlanReview plan={current} projectId={projectId} creative={findCreative(current.creativeId)}
      onClose={() => {
        setReview(undefined);
        if (params.has("review")) setParams(baseParams, { replace: true });
      }} onChange={(item) => save(plans.map((p) => p.id === item.id ? item : p))} />}
  </div>;
}
