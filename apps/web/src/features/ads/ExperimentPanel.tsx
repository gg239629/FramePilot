import { useState } from "react";
import { Button, Checkbox, Input, Select } from "antd";
import { crossDrafts, crossResult } from "./experiments";
import { ctr, type Creative, type Plan } from "./delivery";
import styles from "./Delivery.module.css";

/** 固定母版计划，生成独立草稿，平台分流由操作者核验。 */
export function ExperimentPanel({ plan, plans, creatives, save }: {
  plan: Plan; plans: Plan[]; creatives: Creative[]; save: (plans: Plan[]) => void;
}) {
  const [other, choose] = useState<string>();
  const [first, one] = useState(plan.audience);
  const [second, two] = useState("");
  const [error, warn] = useState("");
  const experiment = plan.experiment;
  const result = experiment && crossResult(plan, plans);
  function create() {
    try { save([...crossDrafts(plan, other!, first, second), ...plans]); }
    catch (e) { warn((e as Error).message); }
  }
  return <details open={!!experiment} className={styles.lab}>
    <summary>素材 × 受众 · 交叉试验</summary>
    {experiment && result ? <div className={styles.stack}>
      <small>{experiment.id.slice(0,8)} · {new Date(experiment.createdAt).toLocaleString()}</small>
      {result.cells.map(p => <details key={p.id}>
        <summary>{p.experiment!.arm}{p.experiment!.group} · {p.audience} · {p.report ? ctr(p.report) + "（" + p.report.clicks + "/" + p.report.views + "）" : "缺日报"}</summary>
        <p>{p.name} · {p.creativeId}</p>
        <p>随机桶号 {p.experiment!.buckets.join(" · ")}</p>
      </details>)}
      <Checkbox checked={experiment.checked} onChange={e => save(plans.map(p => p.experiment?.id === experiment.id ?
        { ...p, experiment: { ...p.experiment, checked: e.target.checked } } : p))}>
        已核实平台两组受众互斥，各组按桶随机分流，未开启自动拓展
      </Checkbox>
      <strong>{result.reason}</strong>
      <small>仅筛查点击率方向，未检验统计显著性。</small>
    </div> : <div className={styles.stack}>
      <p>以当前计划为 A，固定商品、文案、版位和预算。为每组受众随机分配 100 个桶，A、B 各占一半。只生成本地草稿。</p>
      <Select aria-label="对照素材 B" placeholder="选择对照素材 B" value={other} onChange={choose}
        options={creatives.filter(c => c.id !== plan.creativeId).map(c => ({ label: c.name, value: c.id }))} />
      <Input aria-label="受众 1" placeholder="受众 1" value={first} onChange={e => one(e.target.value)} />
      <Input aria-label="受众 2" placeholder="与受众 1 互斥的受众 2" value={second} onChange={e => two(e.target.value)} />
      {error && <span role="alert">{error}</span>}
      <Button disabled={!other || !first.trim() || !second.trim()} onClick={create}>生成 4 个随机分组草稿</Button>
    </div>}
  </details>;
}
