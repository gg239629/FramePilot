import { Button, Checkbox, Drawer, Input, InputNumber, Select, Switch } from "antd";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Film, Image, Sparkles } from "lucide-react";
import { Link } from "react-router";
import { accounts, budgetTotal, buildPlans, money, accountFor, type Account, type BusinessGoal, type Creative, type Placement, type Plan } from "./delivery";
import { economics, recommend } from "./planning";
import { defaults, policies, settingsFor, strategyFields, validStrategy, type Strategy } from "./strategy";
import ui from "./PlanEditor.module.css";
import styles from "./Delivery.module.css";

export function Thumbnail({ creative }: { creative?: Creative }) {
  if (!creative?.url) return <span className={styles.thumb} title="尚未关联文件"><Image size={18} /></span>;
  return <span className={styles.thumb}>
    {creative.video ? <video src={creative.url} muted preload="metadata" /> :
      <img src={creative.url} alt="" style={{ objectPosition: creative.position }} />}
    {creative.video && <Film size={12} />}
  </span>;
}

interface Props {
  creatives: Creative[];
  initial?: Plan;
  selected: string[];
  projectId: string;
  projectName?: string;
  claims: string[];
  inline?: boolean;
  initialSection?: number;
  onClose: () => void;
  onSave: (plans: Plan[], review?: boolean) => void;
  platform?: string;
}

export function PlanEditor({ creatives, initial, selected, projectId, projectName, claims, onClose, onSave, platform, inline, initialSection = 0 }: Props) {
  const [name, setName] = useState(initial?.name ?? "");
  const [selectedAccounts, setAccounts] = useState<Account[]>([initial?.account ?? accounts.find(item => item.platform === platform)?.id ?? "dy-a"]);
  const [goal, setGoal] = useState(initial?.goal ?? "商品成交");
  const [audience, setAudience] = useState(initial?.audience ?? "不限");
  const [budget, setBudget] = useState<number | null>(initial?.budget ?? 500);
  const [targetCost, setTargetCost] = useState<number | null>(initial?.targetCost ?? null);
  const [startDate, setStartDate] = useState(initial?.startDate ?? "");
  const [endDate, setEndDate] = useState(initial?.endDate ?? "");
  const [copy, setCopy] = useState(initial?.copy ?? "");
  const [ids, setIds] = useState(initial ? [initial.creativeId] : selected);
  const [business, setBusiness] = useState<BusinessGoal>(initial?.business ?? {
    product: projectName || creatives.find(c => c.id === ids[0])?.name || "",
    destination: "", price: null, cost: null, profit: null, mode: initial ? "手动设置" : "按利润计算",
    tracking: false, inventory: false,
  });
  const [placement, setPlacement] = useState<Placement>(initial?.placement ?? {
    channel: initial && initial.audience !== "不限" ? "信息流" : "智能投放", time: "全天", keywords: "", bidding: "最大转化",
  });
  const [strategy, setStrategy] = useState<Strategy>(initial ? settingsFor(initial).strategy : { ...defaults, limit: 600 });
  const [enabled, setEnabled] = useState(initial ? settingsFor(initial).enabled : true);
  const [applied, setApplied] = useState(false);
  const [section, setSection] = useState(initialSection);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    top.current?.scrollIntoView?.({ block: "start" });
  }, [section]);
  const [showReview, setShowReview] = useState(false);
  const count = ids.length * selectedAccounts.length;
  const account = selectedAccounts[0];
  const commerce = goal === "商品成交";
  const margin = economics(business);
  const calculated = commerce && business.mode === "按利润计算";
  const target = !commerce ? null : calculated ? margin?.allowance ?? null : targetCost;
  const readyTarget = target !== null && target > 0 && target <= 1000000;
  const policy = account && policies[accountFor(account).platform];
  const advice = account && business.product.trim() ? recommend(business.product.trim(), account, placement.channel, readyTarget ? target : null, goal) : undefined;
  const dateError = Boolean(startDate && endDate && startDate > endDate);
  const valid = !!name.trim() && count > 0 && !!budget && budget > 0 && budget <= 10000000 && !dateError &&
    ids.every(id => creatives.some(c => c.id === id));
  const effectiveStrategy = { ...strategy, target: readyTarget ? target : null };
  const words = [...claims, ...(initial?.automation?.words ?? "保证见效、全网最低").split(/[,，、\n]/)].map(t => t.trim()).filter(Boolean);
  const hit = words.find(t => copy.toLowerCase().includes(t.toLowerCase()));
  const checks = [
    !business.product.trim() && "补充商品名称",
    !business.destination.trim() && "填写商品页或推广对象",
    commerce && !readyTarget && "设置有效的目标成交成本",
    commerce && !business.inventory && "确认库存",
    !business.tracking && "确认转化追踪",
    commerce && (!enabled || !validStrategy(effectiveStrategy) || (strategy.limit ?? 0) < (budget ?? 0)) && "检查自动策略与预算上限",
    !copy.trim() && "填写广告文案",
    hit && "文案命中「" + hit + "」",
    placement.channel === "搜索" && !placement.keywords.trim() && "填写搜索关键词",
    !placement.time.trim() && "设置投放时段",
    placement.channel === "信息流" && !audience.trim() && "填写受众定向",
  ].filter(Boolean);
  const save = (review: boolean) => {
    if (!valid || !budget || (review && checks.length)) return;
    const items = buildPlans({
      name, accounts: selectedAccounts, creatives: ids, goal, audience: placement.channel === "智能投放" ? "平台智能定向" : audience, budget, copy: copy.trim(),
      startDate, endDate, targetCost: readyTarget ? target! : undefined,
      business: { ...business, product: business.product.trim(), destination: business.destination.trim() }, placement,
    }, initial).map(plan => {
      if (initial?.report && !plan.report) {
        plan = { ...plan, id: crypto.randomUUID(), name: plan.name + " · 改版", note: undefined };
      }
      const settings = settingsFor(plan);
      return { ...plan, automation: { ...settings, enabled: commerce && enabled && validStrategy(effectiveStrategy),
        originalId: plan.id !== initial?.id && initial ? initial.id : settings.originalId,
        strategy: effectiveStrategy, history: [initial ? "更新投放配置" : "创建计划草稿", ...settings.history].slice(0, 50) } };
    });
    onSave(items, review);
  };
  function applyRecommendation() {
    if (!advice) return;
    setAudience(advice.audience);
    setPlacement({ ...placement, time: advice.time, keywords: advice.keywords, bidding: advice.bidding });
    setApplied(true);
    setSection(1);
  }
  const tabs = ["经营目标", "投放计划", "审核与策略"];
  const summary = <aside className={ui.sidebar}>
    <div className={ui.estimate}>
      <span>{commerce ? "目标成交成本" : "单计划预算"}</span>
      <strong>{commerce ? readyTarget ? money(target!) : "待设置" : money(budget ?? 0)}</strong>
      {commerce && <div className={ui.row}><span>最低投产比</span><b>{business.price && readyTarget ? (Math.ceil(Math.round(business.price * 100) * 100 / Math.round(target! * 100)) / 100).toFixed(2) : "—"}</b></div>}
      {commerce && margin && <div className={ui.row}><span>每单广告前利润</span><b>{money(margin.margin)}</b></div>}
      <div className={ui.row}><span>{count} 条计划 · 合计预算</span><b>{money(budgetTotal(budget ?? 0, count))}</b></div>
    </div>
    <div className={ui.recommendation}>
      <div className={ui.row}><strong><Sparkles size={16} />AI 投放推荐</strong><span>规则预览</span></div>
      {advice ? <>
        <b>{advice.caption}</b>
        <p>{advice.reason}</p>
        <div className={ui.row}><span>受众</span><b>{advice.audience}</b></div>
        <div className={ui.row}><span>时段</span><b>{advice.time}</b></div>
        {advice.keywords && <div className={ui.row}><span>关键词</span><b>{advice.keywords}</b></div>}
        <div className={ui.row}><span>出价</span><b>{advice.bidding}</b></div>
        <Button onClick={applyRecommendation}>{applied ? "重新应用推荐" : "应用推荐到计划"} <ArrowRight size={14} /></Button>
      </> : <p>填写商品名称并选择账户后查看推荐。</p>}
    </div>
    <div className={ui.row}><span>平台审核</span><b>{initial?.automation?.approval ?? "待核实"}</b></div>
    <div className={ui.row}><span>自动策略</span><b>{commerce && enabled ? "已配置" : "关闭"}</b></div>
  </aside>;
  const footer = <div className={styles.footer}>
      <span>本地预览 · {count} 条计划 · 总预算 {money(budgetTotal(budget ?? 0, count))}</span>
      <div className={ui.row}>
        {inline && <Button onClick={onClose}>返回计划</Button>}
        <Button disabled={!valid} onClick={() => save(false)}>{initial ? "保存修改" : "保存草稿"}</Button>
        <Button type="primary" onClick={() => {
          if (section < 2) setSection(section + 1);
          else if (valid && !checks.length) save(true);
          else setShowReview(true);
        }}>{section < 2 ? "下一步 · " + tabs[section + 1] : "保存并进入审核"}</Button>
      </div>
    </div>;
  const content = <>
    <div className={ui.layout} ref={top}>
      <div className={ui.main}>
        <nav className={ui.nav} aria-label="计划配置">{tabs.map((label, i) =>
          <button key={label} aria-current={i === section ? "step" : undefined} onClick={() => setSection(i)}>{label}</button>)}</nav>
        <div className={styles.form}>
          {section === 0 && <>
            <label className={styles.full}>计划名称
              <Input aria-label="计划名称" placeholder="例如 春季新品 · 通勤人群" value={name} maxLength={60} onChange={e => setName(e.target.value)} />
            </label>
            <label>商品名称<Input value={business.product} placeholder="例如 无线降噪耳机" maxLength={60}
              onChange={e => { setBusiness({ ...business, product: e.target.value }); setApplied(false); }} /></label>
            <label>投放目标<Select aria-label="投放目标" value={goal} onChange={value => {
              setGoal(value);
              setPlacement({ ...placement, bidding: value === "商品成交" ? "最大转化" : value === "获取点击" ? "最大点击" : "按曝光出价" });
            }}
              options={["商品成交", "获取点击", "品牌曝光"].map(value => ({ value }))} /></label>
            <label className={styles.full}>商品页或推广对象
              <Input value={business.destination} placeholder="商品链接、商品 ID 或直播间 ID" maxLength={500}
                onChange={e => setBusiness({ ...business, destination: e.target.value })} />
            </label>
            {commerce && <>
              <div className={ui.subhead}><strong>每单利润目标</strong>
                <Select aria-label="成本目标方式" value={business.mode} onChange={mode => setBusiness({ ...business, mode })}
                  options={["按利润计算", "手动设置"].map(value => ({ value }))} />
              </div>
              <label>成交单价（元）<InputNumber min={0.01} max={1000000} precision={2} value={business.price}
                onChange={price => setBusiness({ ...business, price })} /></label>
              <label>每单非广告成本（元）<InputNumber min={0} max={1000000} precision={2} value={business.cost}
                onChange={cost => setBusiness({ ...business, cost })} /></label>
              {calculated ? <label>期望每单利润（元）<InputNumber min={0} max={1000000} precision={2} value={business.profit}
                onChange={profit => setBusiness({ ...business, profit })} /></label> :
                <label>目标成交成本（元）<InputNumber min={0.01} max={1000000} precision={2} value={targetCost} onChange={setTargetCost} /></label>}
              <div className={ui.result}><span>可用广告费 / 单</span><strong>{readyTarget ? money(target!) : "—"}</strong></div>
              <p className={styles.subtle}>非广告成本包括货品、履约、平台费用及预计退款损失。{calculated && " 可用广告费 = 成交单价 − 非广告成本 − 期望利润。"}</p>
              {calculated && margin && margin.allowance <= 0 && <span className={styles.full} role="alert">当前利润目标没有留出广告预算，请调整成本或利润要求。</span>}
            </>}
            <div className={ui.subhead}><strong>推广渠道</strong></div>
            <label className={styles.full}>投放账户
              <Select aria-label="投放账户" mode="multiple" placeholder="选择投放账户" value={selectedAccounts}
                onChange={(values: Account[]) => { setAccounts(initial ? values.slice(-1) : values); setApplied(false); }}
                options={accounts.map(item => ({ value: item.id, label: item.platform + " · " + item.name }))} />
            </label>
            <label>投放模式<Select value={placement.channel} onChange={channel => {
              setPlacement({ ...placement, channel, keywords: "" });
              if (channel === "智能投放") setAudience("平台智能定向");
              setApplied(false);
            }} options={["智能投放", "信息流", "搜索"].map(value => ({ value }))} /></label>
            <label>单计划预算（元）<InputNumber min={1} max={10000000} precision={2} value={budget}
              onChange={value => {
                if (!initial && value) setStrategy({ ...strategy, limit: Math.ceil(value * 1.2) });
                setBudget(value);
              }} /></label>
          </>}
          {section === 1 && <>
            <div className={ui.subhead}><strong>定向和出价</strong><span>{applied ? "已应用推荐 · 可编辑" : "手动设置"}</span></div>
            <div className={styles.full}>{placement.channel} · {placement.channel === "智能投放" ? "平台智能定向" : audience}</div>
            <label>出价方式<Select value={placement.bidding} onChange={bidding => setPlacement({ ...placement, bidding })}
              options={(commerce ? ["最大转化", "目标成本"] : ["最大点击", "按曝光出价"]).map(value => ({ value }))} /></label>
            <label>投放时段<Input value={placement.time} onChange={e => setPlacement({ ...placement, time: e.target.value })} /></label>
            <label>开始日期<Input type="date" value={startDate} max={endDate || undefined} onChange={e => setStartDate(e.target.value)} /></label>
            <label>结束日期<Input type="date" value={endDate} min={startDate || undefined} onChange={e => setEndDate(e.target.value)} /></label>
            {dateError && <span role="alert" className={styles.full}>结束日期应晚于或等于开始日期</span>}
            {placement.channel !== "智能投放" && <label className={styles.full}>受众定向
              <Input value={audience} maxLength={80} placeholder="年龄、地区、兴趣" onChange={e => setAudience(e.target.value)} />
            </label>}
            {placement.channel === "搜索" && <label className={styles.full}>搜索关键词
              <Input value={placement.keywords} placeholder="用顿号分隔关键词" onChange={e => setPlacement({ ...placement, keywords: e.target.value })} />
            </label>}
            <label className={styles.full}>广告文案
              <Input.TextArea rows={2} maxLength={300} value={copy} placeholder="填写广告标题或行动引导" onChange={e => setCopy(e.target.value)} />
            </label>
            <div className={styles.full}>
              <div className={styles.heading}><strong>广告素材</strong><span>每个账户与素材组合创建一个计划</span></div>
              <div className={styles.picker}>
                {creatives.map(item => <label key={item.id} data-selected={ids.includes(item.id)}>
                  <Checkbox aria-label={item.name} checked={ids.includes(item.id)}
                    onChange={e => setIds(initial ? [item.id] : e.target.checked ? [...ids, item.id] : ids.filter(id => id !== item.id))} />
                  <Thumbnail creative={item} /><span>{item.name}</span>
                </label>)}
              </div>
              {!creatives.length && <div className={styles.empty}>当前项目暂无可投放素材
                <Link to={projectId ? "/projects/" + encodeURIComponent(projectId) + "?mode=tvc&view=canvas" : "/"}>去创作素材</Link>
              </div>}
            </div>
          </>}
          {section === 2 && <>
            <div className={ui.subhead}><strong>平台审核前检查</strong><span>{policy?.name ?? "待选账户"}</span></div>
            <div className={styles.full}><Checkbox checked={business.tracking} onChange={e => setBusiness({ ...business, tracking: e.target.checked })}>已确认转化追踪与归因口径</Checkbox></div>
            {commerce && <div className={styles.full}><Checkbox checked={business.inventory} onChange={e => setBusiness({ ...business, inventory: e.target.checked })}>已确认商品库存与履约能力</Checkbox></div>}
            <p className={styles.subtle}>本地检索禁用词，平台审核结果在保存后手动登记。</p>
            {commerce && <>
              <div className={ui.subhead}><strong>自动预算策略</strong><Switch checked={enabled} onChange={setEnabled} /></div>
              {strategyFields.filter(([key]) => key !== "target").map(([key, title, min, max]) => <label key={key}>{title}
                <InputNumber min={min} max={max} precision={min === 1 ? 0 : 2} value={strategy[key]} disabled={!enabled}
                  onChange={value => setStrategy({ ...strategy, [key]: value })} />
              </label>)}
              <p className={styles.subtle}>同账户、同目标计划间调拨。达到回退线时提示复查，预算调整需确认。</p>
            </>}
            <div className={ui.checks}>
              <strong>{checks.length || !valid ? "待补全的配置" : "已具备审核条件"}</strong>
              {(!valid && showReview) && <span>请检查计划名称、账户、素材、预算和日期。</span>}
              {checks.map((check, i) => <span key={i}>{check}</span>)}
              {(!valid || checks.length > 0) && <div className={ui.row}><Button onClick={() => setSection(0)}>检查经营目标</Button><Button onClick={() => setSection(1)}>检查计划</Button></div>}
            </div>
          </>}
        </div>
      </div>
      {summary}
    </div>
    {inline && footer}
  </>;
  return inline ? content : <Drawer open title={initial ? "编辑投放计划" : "新建投放计划"} size={960} onClose={onClose}
    footer={footer}>{content}</Drawer>;
}
