import { App, Button, Checkbox, Drawer, Input, InputNumber, Select } from "antd";
import { useRef, useState } from "react";
import { money, type Plan } from "./delivery";
import { names, prepareMaterials, required, suggestMapping, type ImportOptions, type Mapping } from "./materialImport";
import { parseTable, readTable } from "./reportFile";
import ui from "./Materials.module.css";

interface Props {
  plans: Plan[];
  save: (plans: Plan[], csv: boolean) => Promise<boolean>;
  close: () => void;
  download: (rows: unknown[][], name: string) => void;
}

export function MaterialImportDrawer({ plans, save, close, download }: Props) {
  const { notification } = App.useApp();
  const file = useRef<HTMLInputElement>(null);
  const [paste, setPaste] = useState("");
  const [rows, setRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Mapping>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ base: Plan[]; data: ReturnType<typeof prepareMaterials> }>();
  const [options, setOptions] = useState<ImportOptions>({
    product: "", price: null, cost: null, target: null, windowDays: null, attributed: false,
    comparable: false, destination: "", time: "", bidding: "", audience: "", copy: "",
  });
  function reset() {
    setPreview(undefined);
    setError("");
  }
  function update(values: Partial<ImportOptions>) {
    reset();
    setOptions({ ...options, ...values });
  }
  async function read(input?: File) {
    reset();
    setRows([]);
    setBusy(true);
    try {
      const table = input ? await readTable(input) : parseTable(paste);
      if (table.length < 2 || table.length > 10001) throw Error("请提供表头和 1 至 10000 行有效数据");
      setRows(table);
      setMapping(suggestMapping(table[0]!));
      if (input) setPaste("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "读取失败，请粘贴表格");
    } finally { setBusy(false); }
  }
  async function submit() {
    if (!preview || preview.base !== plans) {
      try {
        setPreview({ base: plans, data: prepareMaterials(rows, mapping, options, plans) });
        setError("");
      } catch (e) { setError(e instanceof Error ? e.message : "请核对数据"); }
      return;
    }
    setBusy(true);
    try {
      if (await save(preview.data.next, true)) {
        notification.success({ title: `已更新 ${preview.data.items.length} 条素材记录` });
        close();
      } else setError("保存失败，请关闭导入窗口查看服务器提示");
    } finally { setBusy(false); }
  }
  const data = preview?.base === plans ? preview.data : undefined;
  const headers = rows[0]?.map((v, i) => ({ label: `${i + 1} · ${v || "空表头"}`, value: i }));
  const fields = [["target", "目标成交成本（元）"], ["windowDays", "归因窗口（天）"], ["price", "成交单价（元）"], ["cost", "每单非广告成本（元）"]] as const;
  return <Drawer open title="导入素材报表" size={720} onClose={busy ? undefined : close} footer={<div className={ui.stack}>
    {error && <span role="alert" className={ui.warn}>{error}</span>}
    {preview && !data && <span>项目记录已变化，请重新预览</span>}
    {data && <div role="status">新增 {data.added} 天次 · 覆盖 {data.corrected} · 未变 {data.identical} · 归因中 {data.pending}
      <br />本批消耗 {money(data.totals.spend)} · 新建 {data.created} 条素材记录。同日期覆盖，其他日期保留。</div>}
    <Button type="primary" loading={busy} disabled={!rows.length} onClick={submit}>{data ? "确认导入" : "预览导入"}</Button>
  </div>}>
    <div className={ui.stack}>
      <div className={ui.line}>
        <Button disabled={busy} onClick={() => file.current?.click()}>选择 CSV、TSV 或 XLSX</Button>
        <Button type="link" onClick={() => download([names], "千川素材日报模板.csv")}>下载空白模板</Button>
        <input ref={file} hidden type="file" accept=".csv,.tsv,.xlsx,.txt" aria-label="上传素材报表" onChange={e => {
          const selected = e.target.files?.[0];
          e.target.value = "";
          if (selected) void read(selected);
        }} />
      </div>
      <small>每批一个商品、一个归因窗口，按北京时间自然日统计。编号请用文本格式，金额单位为元。文件上限 5 MB。</small>
      <Input.TextArea rows={3} value={paste} aria-label="粘贴素材报表" disabled={busy}
        placeholder="或粘贴含表头的 Excel 数据" onChange={e => { reset(); setRows([]); setPaste(e.target.value); }} />
      <Button disabled={!paste.trim() || busy} onClick={() => void read()}>读取粘贴内容</Button>
      {headers && <>
        <strong>已读取 {rows.length - 1} 行 · 前三行预览</strong>
        <div className={ui.scroll}><table><tbody>{rows.slice(0, 4).map((row, i) =>
          <tr key={i}>{row.map((cell, j) => <td key={j}>{cell.slice(0, 80)}</td>)}</tr>)}</tbody></table></div>
        <details open={required.some(k => mapping[k] === undefined)}><summary>字段匹配 · {Object.values(mapping).filter(i => i != null).length} 列已匹配</summary>
          <div className={ui.grid}>{names.map(name => <label key={name}>{name}{required.includes(name) && " *"}
            <Select aria-label={"匹配" + name} value={mapping[name]} allowClear placeholder="忽略" options={headers}
              onChange={value => { reset(); setMapping({ ...mapping, [name]: value }); }} />
          </label>)}</div>
        </details>
      </>}
      <label>商品标识<Input aria-label="商品标识" maxLength={200} value={options.product} placeholder="商品 ID 或稳定的 SKU"
        onChange={e => update({ product: e.target.value })} /></label>
      <div className={ui.grid}>{fields.map(([key, title]) => <label key={key}>{title}
        <InputNumber aria-label={title} value={options[key]} min={key === "cost" ? 0 : key === "windowDays" ? 1 : 0.01}
          max={key === "windowDays" ? 90 : 1000000} precision={key === "windowDays" ? 0 : 2} onChange={v => update({ [key]: v })} />
      </label>)}</div>
      <Checkbox checked={options.attributed} onChange={e => update({ attributed: e.target.checked })}>确认已完成归因（仅用于归因列为空的行）</Checkbox>
      <Checkbox checked={options.comparable} onChange={e => update({ comparable: e.target.checked })}>本批均为信息流，已核对以下对照条件</Checkbox>
      {options.comparable && <div className={ui.grid}>
        {([["destination", "落地页编号或链接"], ["time", "投放时段"], ["bidding", "出价方式和金额"],
          ["audience", "默认受众"], ["copy", "默认广告文案"]] as const).map(([key, title]) =>
          <label key={key}>{title}<Input aria-label={title} maxLength={500} value={options[key]} onChange={e => update({ [key]: e.target.value })} /></label>)}
      </div>}
      <small>受众和文案优先读取表格，缺失时使用默认值。无文案请填“无”。未核对对照条件时可先监控成本，后续用原编号重新导入补齐。</small>
    </div>
  </Drawer>;
}
