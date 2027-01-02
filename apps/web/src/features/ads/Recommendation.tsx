import { App, Button, Checkbox, Input, Select } from "antd";
import { ArrowUpRight, ChartColumn, Columns2, Copy, Download, Ellipsis, Pause, Play, Plus, Search, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { dailyTemplate, prepareImport } from "./dailyReports";
import { historicalClip, mediaForPlans, persistDelivery, pinMedia, useFilms, useProjectDelivery, videoSource, type Workspace } from "./projectDelivery";
import { Link, useSearchParams } from "react-router";
import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { useProjects } from "../../api/hooks/useProjects";
import { useCreativeRuns } from "../../api/hooks/useCreativeRuns";
import { PlanEditor, Thumbnail } from "./PlanEditor";
import { PlanReview } from "./PlanReview";
import { PlanCompare } from "./PlanCompare";
import { Automation } from "./AutomationPanel";
import { MaterialImportDrawer } from "./MaterialImportDrawer";
import { API_BASE_URL } from "../../config/env";
import { launchIssues, reviewIssues, settingsFor } from "./strategy";
import { accountFor, accounts, budgetStatus, cpa, ctr, money, number, planKey, projectCreatives, readPlanSnapshot, roas, samples, totals,
  type Creative, type Plan, type Status } from "./delivery";
import styles from "./Delivery.module.css";

function Summary({ plans }: { plans: Plan[] }) {
  const total = totals(plans);
  const budget = plans.reduce((sum, plan) => sum + plan.budget, 0);
  const hasReport = plans.some((plan) => plan.report);
  const percent = budget && plans.every(p => p.budget) ? (total.spend / budget) * 100 : 0;
  const stats = [
    ["曝光量", number(total.views)], ["点击率", ctr(total)], ["成交订单", number(total.orders)],
    ["成交成本", cpa(total)], ["投入产出比", roas(total)],
  ];
  return <section className={styles.summary} aria-label="投放概览">
    <div className={styles.spend}>
      <span>总消耗</span>
      <strong>{hasReport ? money(total.spend) : "—"}</strong>
      <div className={styles.rail} data-over={percent > 100}><i style={{ width: Math.min(100, percent) + "%" }} /></div>
      <small>预算 {budget ? money(budget) : "未填写"} <b>{hasReport && budget && !plans.some(p => !p.budget) ? percent.toFixed(1) + "%" : "—"}</b></small>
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
  }).filter((row) => row.related.length).sort((a, b) => (b.report.sales ?? -1) - (a.report.sales ?? -1));
  const maxSales = Math.max(1, ...ranked.map((row) => row.report.sales ?? 0));
  return <div className={styles.ranking}>
    <div className={styles.heading}><strong>素材成交额</strong><span>按素材汇总当前筛选的计划</span></div>
    {!ranked.length && <div className={styles.empty}>录入投放数据后即可对比素材表现</div>}
    {ranked.map(({ item, related, report }) => <article key={item.id}>
      <Thumbnail creative={item} />
      <div className={styles.rankName}><strong>{item.name}</strong><span>{related.length} 个计划 · 点击率 {ctr(report)}</span></div>
      <div className={styles.sales}><strong>{money(report.sales)}</strong>
        <div className={styles.rail}><i style={{ width: (report.sales ?? 0) / maxSales * 100 + "%" }} /></div>
      </div>
      <span>投入产出比 <b>{roas(report)}</b></span>
      <Select size="small" aria-label={item.name + "复盘计划"} placeholder="选择计划复盘" value={undefined}
        options={related.map((plan) => ({ value: plan.id, label: plan.name }))}
        onChange={(id) => onReview(related.find((plan) => plan.id === id)!)} />
    </article>)}
  </div>;
}

function exportPlans(plans: Plan[]) {
  const rows = [["本地计划ID", "本地素材ID", "受众", "计划", "平台", "账户", "状态", "目标", "开始日期", "结束日期", "目标成交成本", "预算", "消耗", "曝光量", "点击量", "订单", "成交额", "点击率", "成交成本", "投入产出比", "文案", "复盘备注", "广告主ID", "计划ID", "素材ID", "归因窗口（天）", "退款额", "归因状态"],
    ...plans.map((p) => [p.id, p.creativeId, p.audience, p.name, accountFor(p.account).platform, p.material?.advertiserId ?? accountFor(p.account).name, p.material ? "报表记录" : p.status, p.goal,
      p.startDate, p.endDate, p.targetCost, p.budget,
      p.report?.spend, p.report?.views, p.report?.clicks, p.report?.orders, p.report?.sales,
      p.report && ctr(p.report), p.report && cpa(p.report), p.report && roas(p.report), p.copy, p.note,
      ...[p.material?.advertiserId, p.material?.adId, p.material?.materialId].map(id => id && "'" + id),
      p.material?.windowDays, p.report?.refund, p.report?.daily && (p.report.daily.some(d => !d.attributed) ? "归因中" : "完成")])];
  downloadCsv(rows, "FramePilot-投放预览.csv");
}

function downloadCsv(rows: unknown[][], filename: string) {
  const csv = rows.map((row) => row.map((cell) => {
    const value = String(cell ?? "").replace(/^[\s]*[=+@-]/, (match) => "'" + match);
    return '"' + value.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface Props { project?: ProjectDetail; loading: boolean; embedded?: boolean }

export function Recommendation(props: Props) {
  const [params] = useSearchParams();
  const projectId = props.project?.id ?? params.get("project");
  const query = useProjectDelivery(props.project);
  if (projectId && !props.project && !props.loading) return <p>项目不可用，请重新选择项目。</p>;
  if (projectId && query.isError) return <div role="alert">读取投放数据失败 · {query.error.message}
    <Button onClick={() => void query.refetch()}>重试</Button></div>;
  if (projectId && (!query.data || query.isFetching)) return <p>正在读取投放计划和日报…</p>;
  return <DeliveryPanel {...props} initial={query.data} />;
}

function DeliveryPanel({ project, loading, embedded = false, initial }: Props & { initial?: Workspace }) {
  const [params, setParams] = useSearchParams();
  const projectId = embedded ? project!.id : params.get("project") ?? "";
  const baseParams: Record<string, string> = embedded
    ? { mode: params.get("mode") ?? "tvc", view: params.get("view") ?? "canvas", delivery: "1" }
    : projectId ? { project: projectId } : {};
  const projects = useProjects();
  const { notification, modal } = App.useApp();
  const [{ plans, raw }, setSnapshot] = useState(() => {
    const snapshot = initial ? { plans: initial.plans, raw: null } : readPlanSnapshot(projectId);
    const plans = snapshot.plans.map((plan): Plan =>
      plan.status === "投放中" && settingsFor(plan).approval !== "已通过" ? { ...plan, status: "已暂停" } : plan);
    return { plans, raw: snapshot.raw };
  });
  const writer = useRef(Promise.resolve(initial ?? { revision: 0, plans: [] }));
  const confirmed = useRef(plans);
  const latestPlans = useRef(plans);
  latestPlans.current = plans;
  const [revision, setRevision] = useState(initial?.revision ?? 0);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const films = useFilms(project?.id);
  const [tab, setTab] = useState<"plans" | "assets">("plans");
  const upload = useRef<HTMLInputElement>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [materialOpen, setMaterialOpen] = useState(false);
  const automated = params.get("tab") === "automation" || (!params.has("tab") && !params.has("media") && !params.has("review"));
  const [platform, setPlatform] = useState(params.has("media") ? "" : params.get("platform") ?? "");
  const [account, setAccount] = useState("");
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const [editor, setEditor] = useState<Plan | "new" | null>(params.has("media") || params.has("new") ? "new" : null);
  const [review, setReview] = useState<string | undefined>(params.get("review") ?? undefined);
  const runs = useCreativeRuns(project?.id);
  const live = project ? projectCreatives(project, runs.isSuccess ? runs.data.items : undefined) : [];
  const creatives = project ? mediaForPlans(live, films.data?.items ?? []) : samples;
  const media = new Map(creatives.map(c => [c.id, c]));
  for (const p of plans) {
    if (!p.material || !p.creativeId.startsWith("material:") || media.has(p.creativeId)) continue;
    const { videoHash, name } = p.material;
    const url = videoHash ? `${API_BASE_URL}/projects/${projectId}/delivery/videos/${videoHash}` : "";
    const item = { id: p.creativeId, name, url, video: true };
    media.set(item.id, item);
    creatives.push(item);
  }
  const findCreative = (id: string) => media.get(id);
  const visible = plans.filter((p) => (!platform || accountFor(p.account).platform === platform)
    && (!account || (p.material?.advertiserId ?? p.account) === account) && (!status || (p.material ? "报表记录" : p.status) === status)
    && p.name.toLowerCase().includes(query.trim().toLowerCase()));
  const selected = visible.filter((plan) => checked.includes(plan.id));
  const current = plans.find((plan) => plan.id === review);
  const requested = params.getAll("media");
  const chosen = requested.flatMap(id => {
    const clip = live.find(c => c.id === id && c.shotId);
    const source = videoSource(clip?.url);
    const key = source?.kind === "asset" ? "asset:" + source.id : source ? id + "@" + source.id : id;
    return findCreative(key) ? [key] : [];
  });
  const budgetAlerts = visible.filter(budgetStatus);
  const claims = project?.prohibitedClaims ?? [];
  const blockers = (plan: Plan) => launchIssues(plan, settingsFor(plan), claims, !!findCreative(plan.creativeId));
  const blockedSelection = selected.filter(plan => blockers(plan).length > 0);
  const hasMaterial = selected.some(p => p.material);
  const importButton = projectId && <Button disabled={saving || !!failure} onClick={() => setMaterialOpen(true)}>导入素材报表</Button>;

  async function save(next: Plan[], requireStorage = false) {
    if (projectId) {
      if (failure) return false;
      if (latestPlans.current !== plans) {
        notification.warning({ title: "计划已更新，请重新打开记录核对后保存" });
        return false;
      }
      const pinned = pinMedia(next, creatives);
      const request = persistDelivery(projectId, writer.current, pinned, requireStorage ? "csv" : "edit");
      writer.current = request;
      setSaving(true);
      setSnapshot({ plans: pinned, raw: null });
      try {
        const saved = await request;
        confirmed.current = saved.plans;
        setRevision(saved.revision);
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : "写入失败";
        if (writer.current === request) {
          setSnapshot({ plans: confirmed.current, raw: null });
          setReview(undefined);
        }
        setFailure(message);
        notification.error({ title: "投放变更未保存", description: message });
        return false;
      } finally {
        if (writer.current === request) setSaving(false);
      }
    }
    try {
      const encoded = JSON.stringify(next);
      localStorage.setItem(planKey(projectId), encoded);
      setSnapshot({ plans: next, raw: encoded });
    } catch {
      if (requireStorage) {
        notification.error({ title: "日报未导入，请检查浏览器存储权限和剩余空间" });
        return false;
      }
      notification.warning({ title: "浏览器存储不可用，本次修改仅在当前页面有效" });
      setSnapshot({ plans: next, raw });
    }
    return true;
  }
  async function importFile(file: File) {
    try {
      if (file.size > 3_000_000) throw Error("请使用 3 MB 以内的 CSV 文件");
      const result = prepareImport(await file.text(), plans);
      for (const plan of result.next) {
        if (!plan.creativeId.startsWith("film:")) continue;
        const film = films.data?.items.find(item => plan.creativeId === "film:" + item.id);
        if (!film) throw Error("请等待项目成片加载完成");
        for (const day of plan.report?.daily ?? []) {
          if (day.curve && Math.abs(day.curve.at(-1)!.second - film.seconds) > 0.05) {
            throw Error(plan.name + " 的观看曲线必须以完播时间 " + Number(film.seconds.toFixed(3)) + " 秒结束");
          }
          if (day.retention && film.seconds <= 8) throw Error(plan.name + " 短于或等于 8 秒，请只填观看曲线");
        }
      }
      modal.confirm({
        title: `导入 ${result.planCount} 个计划的 ${result.count} 条日报？`,
        content: `按日期更新已有的 ${result.corrected} 条日报，保留其他日期。` +
          (result.replaced ? `${result.replaced} 个计划原有的手填累计值将被替换，请确认日报覆盖完整周期。` : ""),
        okText: "确认导入", cancelText: "取消",
        onOk: async () => {
          if (!projectId && raw !== localStorage.getItem(planKey(projectId))) {
            notification.warning({ title: "计划已更新，请刷新后重新导入" });
            return;
          }
          if (await save(result.next, true)) {
            setImportOpen(false);
            notification.success({ title: "已导入日报并更新计划指标" });
          }
        },
      });
    } catch (error) {
      notification.error({ title: "日报未导入", description: error instanceof Error ? error.message : "请检查文件" });
    }
  }
  function closeEditor() {
    setEditor(null);
    if (params.has("media") || params.has("new")) setParams({ ...baseParams, tab: automated ? "automation" : "plans" }, { replace: true });
  }
  async function savePlans(items: Plan[], review = false) {
    if (!await save([...items, ...plans.filter((p) => !items.some((item) => item.id === p.id))])) return;
    setTab("plans");
    setQuery("");
    setPlatform("");
    setAccount("");
    setStatus("");
    setChecked([]);
    closeEditor();
    if (review && items[0]) setParams({ ...baseParams, tab: "automation", audit: items[0].id });
    notification.success({ title: editor === "new" ? "已保存 " + items.length + " 个草稿" : "已保存计划" });
  }
  async function changeStatus(targets: Plan[], next: Status) {
    if (next === "投放中" && targets.some(p => blockers(p).length)) {
      notification.warning({ title: "请先完成审核和投放前检查" });
      return;
    }
    if (!await save(plans.map((p) => targets.includes(p) ? { ...p, status: next } : p))) return;
    setChecked([]);
    notification.success({ title: "已更新预览状态", description: "未向广告平台提交请求" });
  }
  async function copy(targets: Plan[]) {
    const copies = targets.map((item): Plan => ({
      ...item, id: crypto.randomUUID(), name: item.name + " · 副本", status: "草稿", report: undefined, material: undefined, iterations: undefined, experiment: undefined, note: undefined, automation: undefined,
    }));
    if (!await save([...copies, ...plans])) return;
    setChecked([]);
    setStatus("");
    setQuery("");
    notification.success({ title: "已复制为草稿，可编辑投放账户" });
  }
  function remove(targets: Plan[]) {
    if (plans.some(p => !targets.includes(p) && p.iterations?.some(t => targets.some(target => target.id === t.variant)))) {
      notification.warning({ title: "新版已关联改版任务，请保留对照记录" });
      return;
    }
    modal.confirm({ title: "删除 " + targets.length + " 个计划？", content: "该计划的录入数据和复盘备注也会删除。",
      okText: "删除", cancelText: "取消", okButtonProps: { danger: true },
      onOk: () => { save(plans.filter((p) => !targets.includes(p))); setChecked([]); } });
  }
  const all = visible.length > 0 && selected.length === visible.length;
  const changeFilter = (update: () => void) => { setChecked([]); update(); };
  return <div className={styles.delivery}>
    {failure && <div className={styles.budgetAlert} role="alert">保存失败，已撤回本次未保存的变更 · {failure}
      <Button onClick={() => exportPlans(plans)}>导出上次保存的报表</Button>
      <Button onClick={() => window.location.reload()}>重载服务器版本</Button></div>}
    {projectId && !failure && <span className={styles.subtle} role="status">{saving ? "正在保存…" : "项目投放数据 · 服务端版本 " + revision}</span>}
    {films.isError && <div className={styles.budgetAlert}>读取项目成片失败。
      <Button size="small" onClick={() => void films.refetch()}>重试</Button></div>}
    {runs.isError && <div className={styles.budgetAlert}>评审记录读取失败，暂时隐藏生成的镜头。
      <Button size="small" onClick={() => void runs.refetch()}>重新读取</Button></div>}
    {automated && <Automation key={projectId} plans={plans} creatives={creatives} project={project}
      importButton={importButton} onReview={setReview}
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
        <span>{projectId ? "项目计划 · 手填或导入日报" : "示例账户 · 本地演练"}</span>
      </div>
      <div className={styles.actions}>
        {importButton}
        <Button icon={<ChartColumn size={16} />} onClick={() => setParams({ ...baseParams, tab: "automation" })}>自动投放</Button>
        <Button disabled={!visible.some(p => !p.material)} aria-expanded={importOpen} onClick={() => setImportOpen(!importOpen)}>导入日报</Button>
        <Button icon={<Download size={15} />} disabled={!visible.length} onClick={() => exportPlans(selected.length ? selected : visible)}>导出报表</Button>
        <Button type="primary" icon={<Plus size={16} />} disabled={loading} onClick={() => setEditor("new")}>新建计划</Button>
      </div>
    </div>
    {importOpen && <div className={styles.panel}>
      <div className={styles.toolbar}>
        <strong>按计划和日期回传</strong>
        <div className={styles.actions}>
          <Button onClick={() => downloadCsv(dailyTemplate((selected.length ? selected : visible).filter(p => !p.material), true), "FramePilot-日报模板.csv")}>下载日报模板</Button>
          <Button type="primary" onClick={() => upload.current?.click()}>选择 CSV</Button>
          <input ref={upload} type="file" hidden aria-label="上传日报" accept=".csv" onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void importFile(file);
          }} />
        </div>
      </div>
      <p className={styles.advice}>模板包含所选或筛选后的计划及已有日报。日期填 YYYY-MM-DD，金额单位为元，归因完成填是或否。订单和成交额留空表示缺失，自动标为归因中。退款填累计金额。可选填起播、3 秒、8 秒、完播，或从起播到完播的观看曲线，如 0:9000|3:5400|15:600。保存为 UTF-8 CSV 后上传。</p>
    </div>}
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
              .map((a) => ({ value: a.id, label: a.name })),
              ...Array.from(new Set(plans.flatMap(p => p.material ? [p.material.advertiserId] : [])), value => ({ value, label: value }))]} />
          <Select aria-label="筛选状态" value={status} onChange={(value) => changeFilter(() => setStatus(value))}
            options={["", "投放中", "已暂停", "草稿", "报表记录"].map((value) => ({ value, label: value || "全部状态" }))} />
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
          <Button size="small" icon={<Play size={13} />} disabled={hasMaterial || blockedSelection.length > 0}
            onClick={() => changeStatus(selected, "投放中")}>模拟启用</Button>
          {blockedSelection.length > 0 && <span className={styles.blocked}>{blockedSelection.length} 项未通过开投检查</span>}
          <Button size="small" disabled={hasMaterial} icon={<Pause size={13} />} onClick={() => changeStatus(selected, "已暂停")}>暂停</Button>
          <Button size="small" disabled={hasMaterial} icon={<Copy size={13} />} onClick={() => copy(selected)}>复制</Button>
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
                  <Thumbnail creative={creative ?? historicalClip(p)} /><span><strong>{p.name}</strong><small>{creative?.name ?? historicalClip(p)?.name ?? "素材不可用"}</small></span>
                </button></td>
                <td><span className={styles.platform} data-platform={a.platform}>{a.platform}</span><small>{p.material?.advertiserId ?? a.name}</small></td>
                <td>
                  <span className={styles.status} data-status={p.status}>{p.material ? "报表记录" : p.status}</span>
                  {!p.material && <Link className={styles.checkLink} data-blocked={issues.length > 0}
                    title={issues.join("；") || "审核通过"}
                    to={"?" + new URLSearchParams({ ...baseParams, tab: "automation", audit: p.id, ...(audit.length ? {} : { check: "1" }) })}>
                    {audit.length ? "审核 · " + approval : issues.length ? "待开投检查" : "审核通过"}
                  </Link>}
                </td>
                <td>{p.report ? money(p.report.spend) : "—"}
                  <small>{p.budget ? money(p.budget) : "未填写"}{budgetStatus(p) && <em className={styles.warning}>{budgetStatus(p)}</em>}</small>
                </td>
                <td>{p.report ? ctr(p.report) : "—"}</td><td>{p.report ? number(p.report.orders) : "—"}</td>
                <td>{p.report ? cpa(p.report) : "—"}</td>
                <td><strong className={styles.roas}>{p.report ? roas(p.report) : "—"}</strong></td>
                <td><div className={styles.rowActions}>
                  <button onClick={() => setReview(p.id)}>复盘</button>
                  {!p.material && <><button aria-label={(isActive ? "暂停" : "模拟启用") + p.name}
                    disabled={!isActive && issues.length > 0}
                    title={isActive ? "暂停" : issues.join("；") || "模拟启用"}
                    onClick={() => changeStatus([p], isActive ? "已暂停" : "投放中")}>
                    {isActive ? <Pause size={15} /> : <Play size={15} />}
                  </button>
                  <button aria-label={"编辑" + p.name} title="编辑计划" onClick={() => setEditor(p)}><Ellipsis size={18} /></button></>}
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
    {editor && !loading && !(project && (runs.isPending || films.isPending)) && <PlanEditor projectId={projectId} projectName={project?.name} claims={project?.prohibitedClaims ?? []}
      creatives={creatives.filter(c => !c.id.startsWith("material:"))} selected={chosen} platform={params.get("platform") ?? platform}
      initial={editor === "new" ? undefined : editor} onSave={savePlans} onClose={closeEditor} />}
    {comparing && !current && selected.length === 2 && <PlanCompare plans={[selected[0]!, selected[1]!]}
      creatives={creatives} onClose={() => setComparing(false)} onReview={(plan) => setReview(plan.id)} />}
    {materialOpen && <MaterialImportDrawer plans={plans} save={save} close={() => setMaterialOpen(false)} download={downloadCsv} />}
    {current && <PlanReview creatives={creatives.filter(c => !c.id.startsWith("material:"))} onPlans={next => {
      void save(next).then(ok => { if (ok && next.length > plans.length) {
        setReview(next[0]?.id); setStatus(""); setQuery(""); setChecked([]);
        setParams({ ...baseParams, tab: "plans", review: next[0]!.id }, { replace: true });
        notification.success({ title: "已创建 4 个交叉试验草稿" });
      } });
    }} key={current.id} plans={plans} plan={current} projectId={projectId} creative={findCreative(current.creativeId)}
      onClose={() => {
        setReview(undefined);
        if (params.has("review")) setParams(baseParams, { replace: true });
      }} onChange={(item) => save(plans.map((p) => p.id === item.id ? item : p))} />}
  </div>;
}
