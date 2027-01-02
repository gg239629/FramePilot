import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Checkbox, Input, InputNumber } from "antd";
import type { ReportLookup } from "@ecomgen/contracts";
import { api, unwrap } from "../../api/client";
import { reconcile } from "./dailyReports";
import { fields, type Plan } from "./delivery";
import styles from "./Delivery.module.css";

const path = "/projects/{projectId}/delivery/qianchuan";

/** 查询与采用分开执行，用户须确认单素材、同口径才能写入项目。 */
export function Reconciliation({ projectId, plan, plans, change }: {
  projectId: string; plan: Plan; plans: Plan[]; change: (plan: Plan) => void;
}) {
  const previous = plan.report?.daily?.at(-1);
  const saved = previous?.qianchuan;
  const [advertiserId, advertiser] = useState(saved?.advertiserId ?? "");
  const [adId, ad] = useState(saved?.adId ?? "");
  const [windowDays, days] = useState(saved?.windowDays ?? 0);
  const [date, setDate] = useState(previous?.date ?? "");
  const [confirmed, confirm] = useState(false);
  const [complete, finish] = useState(false);
  const [refund, setRefund] = useState<number>();
  const [result, show] = useState<ReportLookup>();
  const [issue, error] = useState("");
  const [busy, wait] = useState(false);
  const [open, expand] = useState(false);
  const params = { path: { projectId } };
  const history = useQuery({ queryKey: ["qc-lookup", projectId], enabled: open, retry: false,
    queryFn: () => unwrap(api.GET(path, { params })) });
  const local = plan.report?.daily?.find(d => d.date === date);
  const metrics = result?.metrics;
  async function lookup() {
    error(""); wait(true); show(undefined); finish(false); confirm(false); setRefund(local?.refund);
    try {
      const body = { planId: plan.id, date, scope: { advertiserId, adId, windowDays, zone: "Asia/Shanghai" as const } };
      const item = await unwrap(api.POST(path, { params, body }));
      show(item);
      void history.refetch();
    } catch (e) { error((e as Error).message); }
    finally { wait(false); }
  }
  function apply() {
    if (!result || !confirmed) return;
    try {
      if (plans.some(p => {
        const q = p.report?.daily?.[0]?.qianchuan;
        return p.id !== plan.id && q?.advertiserId === advertiserId && q.adId === adId;
      })) throw Error("该千川计划已绑定其他本地计划");
      change({ ...plan, report: reconcile(plan, result, complete, refund) });
      show(undefined); error("");
    } catch (e) { error((e as Error).message); }
  }
  return <details className={styles.lab} onToggle={e => expand(e.currentTarget.open)}>
    <summary>巨量千川 · 只读对账</summary>
    <p>短视频带货 · 北京时间 · 人民币。归因窗口请按平台配置填写，仅用于核对口径。</p>
    <div className={styles.form}>
      <label>广告主 ID<Input disabled={!!saved || busy} value={advertiserId} onChange={e => { advertiser(e.target.value.trim()); show(undefined); }} /></label>
      <label>千川计划 ID<Input disabled={!!saved || busy} value={adId} onChange={e => { ad(e.target.value.trim()); show(undefined); }} /></label>
      <label>报表日期<Input type="date" disabled={busy} value={date} onChange={e => { setDate(e.target.value); show(undefined); }} /></label>
      <label>归因窗口（天）<InputNumber disabled={!!saved || busy} min={1} max={90} precision={0} value={windowDays || null}
        onChange={n => { days(n ?? 0); show(undefined); }} /></label>
    </div>
    <Button loading={busy} disabled={!date || !windowDays || ![adId, advertiserId].every(id => /^[1-9]\d{0,19}$/.test(id))}
      onClick={lookup}>查询当日差异</Button>
    {(issue || result?.issue) && <p role="alert">{issue || result?.issue}</p>}
    {metrics && <div className={styles.stack}>
      <table><thead><tr><th>指标</th><th>本地</th><th>平台</th><th>差额</th></tr></thead>
        <tbody>{(Object.keys(fields) as (keyof typeof fields)[]).map(k => {
          const before = local?.[k], after = metrics[k];
          return <tr key={k}><td>{fields[k]}</td><td>{before ?? "—"}</td><td>{after ?? "缺失"}</td>
            <td>{before == null || after == null ? "—" : Number((after - before).toFixed(2))}</td></tr>;
        })}</tbody></table>
      <label>当日累计退款（元，留空保留原值） <InputNumber precision={2} min={0} value={refund ?? null} onChange={v => setRefund(v ?? undefined)} /></label>
      <Checkbox disabled={metrics.sales === null || metrics.orders === null} checked={complete} onChange={e => finish(e.target.checked)}>已核对平台归因完成</Checkbox>
      <Checkbox checked={confirmed} onChange={e => confirm(e.target.checked)}>已核实该计划仅投本素材，账户、时区、归因口径一致</Checkbox>
      {plan.report && !plan.report.daily && <p>采用日报会替换原手填累计值。</p>}
      <Button type="primary" disabled={!confirmed} onClick={apply}>采用当日数据</Button>
    </div>}
    <details><summary>查看近期查询记录</summary>
      {history.isError && <p>查询记录加载失败</p>}
      {history.data?.items.filter(i => i.planId === plan.id).map(i => <p key={i.traceId}>
        {new Date(i.time).toLocaleString()} · {i.date} · {i.issue || "查询成功"}<br/>{i.traceId}</p>)}
    </details>
  </details>;
}
