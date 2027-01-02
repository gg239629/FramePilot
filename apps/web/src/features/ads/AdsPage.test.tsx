import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../../test/msw/server";
import { BASE } from "../../test/msw/handlers";
import type { Plan } from "./delivery";
import { parseTable, readTable } from "./reportFile";
import { prepareMaterials, suggestMapping } from "./materialImport";
import { progress, signal } from "./iterations";
import { estimatedProfit } from "./planning";
import { compareMaterial, testVariable } from "@ecomgen/contracts";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation, useParams } from "react-router";
import { afterEach, expect, it } from "vitest";
import { renderWithProviders } from "../../test/render";
import { PROJECT_FIXTURE } from "../../test/msw/fixtures";
import { AdsPage } from "./AdsPage";
import { decide, defaults, settingsFor, type Pair } from "./strategy";
import { buildPlans, budgetTotal, demoPlans } from "./delivery";
import { dailyTemplate, followUpBaseline, needsFollowUp, prepareImport } from "./dailyReports";
import { crossDrafts, crossResult } from "./experiments";
import { varyShot, marksFor } from "./FilmReview";
import { reconcile } from "./dailyReports";
import { diagnose } from "./diagnosis";

afterEach(() => {
  localStorage.removeItem("framepilot:delivery:v1:sample");
  localStorage.removeItem("framepilot:delivery:v1:" + PROJECT_FIXTURE.id);
});

function openAds(path: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/ads/:section" element={<AdsPage />} />
      <Route path="/projects/:projectId" element={<ProjectProbe />} />
      <Route path="/" element={<div>首页占位</div>} />
    </Routes>,
    { initialEntries: [path] },
  );
}

function ProjectProbe() {
  const { projectId } = useParams();
  const { search } = useLocation();
  return <div>项目工作台 {projectId}{search}</div>;
}

const dayHeader = dailyTemplate([])[0]!.join(",");
const dayRow = "p1,trail,2026-12-01,120.10,10000,120,12,560,是,9000,3600,1800,900";

const materialHeader = "统计日期,广告主ID,计划ID,素材ID,消耗,曝光量,点击量,订单,成交额,退款额,归因完成,受众,广告文案,素材名称";
const beforeRow = '2026/12/1,1234567890123456789,321,456,600,10000,120,12,"1,200",0,是,通勤,保温,原版';
const afterRow = beforeRow.replace("456,600,", "457,300,").replace(",120,", ",300,").replace("原版", "新版");
const importOptions = { product: "杯", price: 100, target: 30, cost: 35, windowDays: 7, attributed: false,
  comparable: true, destination: "cup", time: "全天", bidding: "目标30", audience: "", copy: "" };
function materialRows(rows: string[], plans: Plan[] = []) {
  const table = parseTable([materialHeader, ...rows].join("\r\n"));
  return prepareMaterials(table, suggestMapping(table[0]!), importOptions, plans);
}

it("素材日报保留长编号和带引号字段，同期只比较单变量，退款修订后需重新复查", () => {
  expect(parseTable('名称,说明\n"文字,测试","分行\n""引号"""')[1]).toEqual(["文字,测试", '分行\n"引号"']);
  const batch = materialRows([beforeRow, afterRow]);
  const a = batch.next[0]!, b = batch.next[1]!;
  expect(a.material?.advertiserId).toBe("1234567890123456789");
  expect(materialRows([beforeRow], batch.next).identical).toBe(1);
  expect(() => materialRows([beforeRow, beforeRow])).toThrow(/重复/);
  expect(() => materialRows([beforeRow.replace("1234567890123456789", "1.23E+18")])).toThrow(/科学计数法/);
  expect(signal(a)?.title).toBe("成交成本偏高");
  expect(diagnose(a, batch.next).focus).toBe("素材对照");
  const other = { ...b, material: { ...b.material!, advertiserId: "987" } };
  expect(testVariable(a, other)).toBeUndefined();
  expect(diagnose(a, [other]).focus).toBe("补充对照");
  expect(testVariable(a, { ...b, material: { ...b.material!, windowDays: 1 } })).toBeUndefined();
  const comparison = compareMaterial(a, b);
  expect(comparison.difference).toBe(300);
  const task = { id: crypto.randomUUID(), created: new Date().toISOString(), owner: "剪辑", due: "2027-01-01",
    focus: "素材", brief: "更换开场", variant: b.id, result: { ...comparison.snapshot!, savedAt: new Date().toISOString(), note: "保留" } };
  expect(progress(a, task, b)).toBe("已复查");
  const corrected = materialRows([afterRow.replace(",0,是", ",20,是")], batch.next).next[1]!;
  expect(progress(a, task, corrected)).toBe("数据已修订");
  expect(estimatedProfit(b.business!, corrected.report!)).toBe(460);
  expect(estimatedProfit(b.business!, { ...b.report!, refund: undefined })).toBeUndefined();
  const waiting = materialRows([afterRow.replace("是", "否")], batch.next).next[1]!;
  expect(compareMaterial(a, waiting).snapshot).toBeUndefined();
  expect(signal(waiting)?.title).toBe("订单归因中");
  const zero = materialRows([beforeRow.replace('12,"1,200"', "0,0")]).next[0]!;
  expect(signal(zero)?.title).toBe("消耗未成交");
  expect(estimatedProfit(zero.business!, zero.report!)).toBe(-600);
  const periods = Array.from({ length: 6 }, (_, i) => beforeRow.replace("2026/12/1", `2026/12/${i+1}`)
    .replace("456,600,", "456,240,").replace(",120,", i < 3 ? ",300," : ",120,"));
  expect(signal(materialRows(periods).next[0]!)?.title).toBe("素材表现波动");
  expect(signal(materialRows(periods.slice(1)).next[0]!)).toBeUndefined();
  expect(compareMaterial(a, materialRows([afterRow.replace("12/1", "12/2")]).next[0]!).issue).toMatch(/同日期/);
  expect(compareMaterial(a, materialRows([afterRow.replace('12,"1,200"', '9,"1,200"')]).next[0]!).issue).toMatch(/至少/);
});

it("XLSX 可读共享文本和空列，拒绝精度受损的数值编号", async () => {
  const { zipSync, strToU8 } = await import("fflate");
  const book = (kind: string) => {
    const bytes = zipSync({
      "xl/workbook.xml": strToU8("<workbook/>"),
      "xl/sharedStrings.xml": strToU8("<sst><si><t>计划ID</t></si></sst>"),
      "xl/worksheets/sheet1.xml": strToU8(`<worksheet><row><c r="C1" t="s"><v>0</v></c></row>
        <row><c r="C2" t="${kind}"><v>1234567890123456789</v></c></row></worksheet>`),
    });
    return { name: "report.xlsx", size: bytes.length, arrayBuffer: async () => bytes.buffer } as File;
  };
  expect(await readTable(book("str"))).toEqual([["", "", "计划ID"], ["", "", "1234567890123456789"]]);
  await expect(readTable(book("n"))).rejects.toMatchObject({ message: expect.stringMatching(/精度/) });
});

it("从广告投放入口导入并创建任务，关联新版，确认复查，刷新后从经验库查回", async () => {
  let snapshot = { revision: 0, plans: [] as Plan[] };
  const url = `${BASE}/projects/${PROJECT_FIXTURE.id}/delivery`;
  server.use(http.get(url, () => HttpResponse.json(snapshot)), http.put(url, async ({ request }) => {
    const data = await request.json() as typeof snapshot;
    snapshot = { revision: data.revision + 1, plans: data.plans };
    return HttpResponse.json(snapshot);
  }));
  const user = userEvent.setup();
  const path = "/ads/recommendation?project=" + PROJECT_FIXTURE.id;
  const page = openAds(path);
  const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
  const click = async (name: string | RegExp) => user.click(await screen.findByRole("button", { name }));
  await click("导入素材报表");
  fill("粘贴素材报表", [materialHeader, beforeRow, afterRow].join("\n"));
  await click("读取粘贴内容");
  fill("商品标识", "杯");
  fill("目标成交成本（元）", "30");
  fill("归因窗口（天）", "7");
  fill("成交单价（元）", "100");
  await user.click(screen.getByRole("checkbox", { name: /本批均为信息流/ }));
  fill("落地页编号或链接", "cup");
  fill("投放时段", "全天");
  fill("出价方式和金额", "目标30");
  await click("预览导入");
  await click("确认导入");
  await click(/成交成本偏高.*原版/);
  fill("负责人", "小李");
  fill("截止日期", "2099-01-01");
  await click("创建改版任务");
  await click("标记已制作");
  await user.click(screen.getByRole("combobox", { name: "选择新版素材" }));
  await user.click(await screen.findByText(/新版.*仅改素材/, { selector: ".ant-select-item-option-content" }));
  fill("复查记录", "下周继续保留对照");
  await click("确认复查并归档");
  await waitFor(() => expect(snapshot.plans[0]?.iterations?.[0]?.result?.note).toBe("下周继续保留对照"));
  page.unmount();
  openAds(path);
  await click(/项目经验库 1/);
  expect(await screen.findByText("下周继续保留对照")).toBeInTheDocument();
}, 30000);

it("日报按日期修订，重传、导出后再导入均不重复计费，坏行整批拒绝", () => {
  const csv = [dayHeader, dayRow, "p1,trail,2026-12-02,20.20,1000,50,5,99,否,,,,"].join("\r\n");
  const batch = prepareImport(csv, demoPlans);
  expect(batch.replaced).toBe(1);
  expect(batch.next[0]!.report).toMatchObject({ spend: 140.3, clicks: 170, views: 11000 });
  const roundTrip = dailyTemplate(batch.next).map(row => row.map(cell => '"' + (cell ?? "") + '"').join(",")).join("\n");
  expect(prepareImport(roundTrip, batch.next).next).toEqual(batch.next);
  const updated = prepareImport(dayHeader + "\n" + dayRow.replace("120.10", "130"), batch.next);
  expect(updated.next[0]!.report?.spend).toBe(150.2);
  expect(updated.next[0]!.report?.daily).toHaveLength(2);
  expect(batch.next[0]!.report?.spend).toBe(140.3);
  for (const bad of [dayRow, dayRow.replace("trail", "other"), dayRow.replace("12-01", "02-30"),
    dayRow.replace("3600", "9500"), dayRow.replace("120.10", "-1"), dayRow.replace("10000", "1")]) {
    expect(() => prepareImport(csv + "\n" + bad, batch.next)).toThrow(/第 4 行/);
  }
});

it("仅比较同期单变量，区分受众、广告文案和素材，按各段起始观看计算留存", () => {
  const { next } = prepareImport([dayHeader, dayRow,
    "p5,trail,2026-12-01,350,10000,300,12,500,是,9000,5400,2700,1350"].join("\n"), demoPlans);
  const plan = { ...next[0]!, business: { product: "杯", destination: "cup", price: 99, cost: 35, profit: 10,
    mode: "手动设置" as const, tracking: true, inventory: true },
    placement: { channel: "信息流" as const, time: "全天", bidding: "最大转化", keywords: "" } };
  const peer = { ...plan, id: "p5", report: next[4]!.report, creativeId: "clip:b" };
  expect(diagnose(plan, [peer]).focus).toBe("0–3 秒 留存");
  expect(diagnose(plan, [{ ...peer, audience: "通勤" }]).focus).toBe("补充对照");
  expect(diagnose(plan, [{ ...peer, creativeId: "trail", audience: "通勤" }]).focus).toBe("受众匹配");
  const copy = { ...peer, creativeId: "trail", copy: "只改文案" };
  expect(diagnose(plan, [copy]).focus).toBe("广告文案");
  expect(diagnose(plan, [copy, peer]).focus).toBe("交叉验证");
  expect(diagnose(plan, [{ ...peer, report: { ...peer.report!, views: 900 } }]).focus).toBe("补充对照");
  const mid = prepareImport(dayHeader + "\n" + dayRow.replace("3600", "5400"), [plan]).next[0]!;
  expect(diagnose(mid, [peer]).focus).toBe("3–8 秒 留存");
  const end = prepareImport(dayHeader + "\n" + dayRow.replace("3600,1800", "5400,2700"), [plan]).next[0]!;
  expect(diagnose(end, [peer]).focus).toBe("8 秒至完播 留存");
});

it("改版复查取原版同期数据，后续补单触发复查，相同日报重传保持已确认", () => {
  const { next } = prepareImport([dayHeader, dayRow, dayRow.replace("12-01", "12-02"),
    "p5,trail,2026-12-02,500,10000,300,12,500,是,,,,"].join("\n"), demoPlans);
  const original = next[0]!;
  const report = next[4]!.report!;
  const baseline = followUpBaseline(original.report!, report);
  expect(baseline.spend).toBe(120.1);
  const child = { ...next[4]!, automation: { ...settingsFor(next[4]!), optimization: {
    baseline: original.report!, target: 30, minimum: 10, diagnosis: "", focus: "", brief: "",
    followUp: { baseline, report, sample: false, conclusion: "已复查" },
  } } };
  const correction = dayHeader + "\n" + dayRow.replace("12-01", "12-02");
  expect(needsFollowUp(child, prepareImport(correction, next).next[0])).toBe(false);
  expect(needsFollowUp(child, prepareImport(correction.replace(",12,", ",13,"), next).next[0])).toBe(true);
});

it("勾选确认也不能绕过归因未完成或日报日期不一致的预算拦截", () => {
  const csv = [dayHeader, dayRow, "p5,trail,2026-12-01,500,10000,300,12,500,是,,,,"].join("\n");
  function check(input: string) {
    const { next } = prepareImport(input, demoPlans);
    return decide([next[0]!, next[4]!], { ...defaults, limit: 3000 }, [], true);
  }
  expect(check(csv).amount).toBeGreaterThan(0);
  expect(check(csv.replace("是", "否")).amount).toBe(0);
  expect(check(csv.replace("12-01", "12-02")).amount).toBe(0);
});

it("调拨必须通过预检并保留已消耗金额，且不能突破单计划上限", () => {
  const pair: Pair = [
    { ...demoPlans[0]!, status: "投放中", budget: 1000, report: { ...demoPlans[0]!.report!, spend: 500, orders: 25 } },
    { ...demoPlans[0]!, id: "other", status: "投放中", budget: 1000, report: { ...demoPlans[0]!.report!, spend: 970, orders: 15 } },
  ];
  expect(decide(pair, defaults, ["审核中"], true).amount).toBe(0);
  expect(decide(pair, defaults, [], false).amount).toBe(0);
  expect(decide(pair, { ...defaults, minimum: 16 }, [], true).amount).toBe(0);
  expect(decide(pair, defaults, [], true).budgets).toEqual([1030, 970]);
  expect(decide(pair, { ...defaults, limit: 1010 }, [], true).budgets).toEqual([1010, 990]);
});

it("控制台调拨预算后可以撤销，保持同账户合计预算不变", async () => {
  const user = userEvent.setup();
  openAds("/ads/recommendation?tab=automation");
  await user.click(await screen.findByRole("button", { name: /接近预算.*越野跑鞋/ }));
  await user.click(screen.getByRole("checkbox", { name: /确认报表周期一致/ }));
  await user.click(screen.getByRole("button", { name: "应用预算调整" }));
  expect(screen.getByText("¥1,840 / ¥2,320")).toBeInTheDocument();
  const read = () => JSON.parse(localStorage.getItem("framepilot:delivery:v1:sample")!);
  expect([read()[0].budget, read()[4].budget]).toEqual([2320, 1080]);
  await user.click(screen.getByRole("button", { name: "撤销本次调拨" }));
  expect([read()[0].budget, read()[4].budget]).toEqual([2200, 1200]);
}, 15000);

it("控制台从待办进入优化，保留原报表并将改版草稿送回审核", async () => {
  const user = userEvent.setup();
  openAds("/ads/recommendation?tab=automation");
  await user.click(await screen.findByRole("button", { name: /成交成本偏高.*复古微单/ }));
  await user.click(screen.getByRole("button", { name: /生成改版建议/ }));
  await user.click(screen.getByRole("button", { name: "按建议改写文案" }));
  await user.click(screen.getByRole("checkbox", { name: /确认保留原版/ }));
  await user.click(screen.getByRole("button", { name: "保存新版草稿" }));
  await user.click(screen.getByRole("button", { name: "填入示例数据" }));
  await user.click(screen.getByRole("button", { name: "保存复查结论" }));
  const plans = JSON.parse(localStorage.getItem("framepilot:delivery:v1:sample")!);
  expect(plans[0].automation.optimization.followUp).toMatchObject({ sample: true, conclusion: "成本下降且已达标，建议保留新版" });
  expect(plans[0].automation.optimization.baseline).toEqual(demoPlans[3]!.report);
  expect(plans[0]).toMatchObject({ status: "草稿", automation: { approval: "待核实", enabled: false, originalId: "p4" } });
  expect(plans[0].report).toBeUndefined();
  expect(plans.find((p: { id: string }) => p.id === "p4").report).toEqual(demoPlans[3]!.report);
}, 15000);

it("顶栏不显示素材分析与视频制作，广告投放页保留商品项目并展示本地计划", async () => {
  const project = "?project=" + PROJECT_FIXTURE.id;
  openAds("/ads/recommendation" + project);
  expect(screen.queryByRole("link", { name: "视频制作" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "素材分析" })).not.toBeInTheDocument();
  expect(await screen.findByRole("heading", { name: "广告投放" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "新建计划" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /回工作台生成下一版视频/ })).toHaveAttribute(
    "href",
    `/projects/${PROJECT_FIXTURE.id}?mode=tvc&view=shots`,
  );
});

it("访问已移除的 /ads/analysis 路由时自动重定向到首页", () => {
  openAds("/ads/analysis?project=" + PROJECT_FIXTURE.id);
  expect(screen.getByText("首页占位")).toBeInTheDocument();
});

it("从示例素材创建计划并录入投放数据，更新点击率且复盘抽屉不再展示素材分析入口", async () => {
  const user = userEvent.setup();
  openAds("/ads/recommendation?media=trail&platform=小红书");
  const name = await screen.findByLabelText("计划名称");
  await user.type(name, "试投");
  await user.click(screen.getByRole("button", { name: "保存草稿" }));
  await user.click(await screen.findByText("试投"));
  await user.click(await screen.findByRole("button", { name: "录入投放数据" }));
  const views = screen.getByLabelText("曝光量");
  await user.clear(views);
  await user.type(views, "100");
  const clicks = screen.getByLabelText("点击量");
  await user.clear(clicks);
  await user.type(clicks, "5");
  await user.click(screen.getByRole("button", { name: "保存数据" }));
  expect(await screen.findAllByText("5.00%")).toHaveLength(2);
  expect(screen.queryByRole("link", { name: "素材分析" })).not.toBeInTheDocument();
});

it("多账户与多素材按组合生成独立草稿，单计划预算按分计算", () => {
  const plans = buildPlans({
    accounts: ["dy-a", "red"], creatives: ["trail", "audio"], name: "新品推广",
    budget: 125.55, goal: "商品成交", audience: "通勤人群",
  });
  expect(plans).toHaveLength(4);
  expect(new Set(plans.map((plan) => plan.account + plan.creativeId)).size).toBe(4);
  expect(new Set(plans.map((plan) => plan.id)).size).toBe(4);
  expect(plans.every((plan) => plan.status === "草稿" && !plan.report)).toBe(true);
  expect(budgetTotal(plans[0]!.budget, plans.length)).toBe(502.2);
});

it("旧草稿、拒审计划和混合批次均不能绕过审核，审核通过的计划可单独启用", async () => {
  const user = userEvent.setup();
  const key = "framepilot:delivery:v1:sample";
  const old = { ...demoPlans[0]!, id: "old", name: "旧草稿", status: "草稿", report: undefined };
  const approved = { ...demoPlans[1]!, status: "已暂停" };
  const rejected = demoPlans[2]!;
  localStorage.setItem(key, JSON.stringify([old, approved, rejected]));
  openAds("/ads/recommendation?tab=plans");
  expect(await screen.findByRole("button", { name: "模拟启用旧草稿" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "模拟启用" + rejected.name })).toBeDisabled();
  await user.click(screen.getByRole("checkbox", { name: "全选计划" }));
  expect(screen.getByRole("button", { name: "模拟启用" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "模拟启用" + approved.name }));
  expect(JSON.parse(localStorage.getItem(key)!).map((p: Pair[number]) => p.status)).toEqual(["草稿", "投放中", "已暂停"]);
  await user.click(screen.getByRole("link", { name: "审核 · 待核实" }));
  expect(await screen.findByText(/巨量广告 · 审核记录/)).toBeInTheDocument();
}, 15000);

it("选择两条计划对比，显示控制条件差异及实际指标", async () => {
  const user = userEvent.setup();
  openAds("/ads/recommendation?tab=plans");
  for (const plan of demoPlans.slice(0, 2)) {
    await user.click(screen.getByRole("checkbox", { name: "选择" + plan.name }));
  }
  await user.click(screen.getByRole("button", { name: "对比计划" }));
  expect(await screen.findByText(/指标差异不能直接归因于素材/)).toBeInTheDocument();
  expect(screen.getAllByText("4.50%")).toHaveLength(2);
  expect(screen.getAllByText("3.82")).toHaveLength(2);
});

it("经营目标推算成交成本，采纳推荐后保存待审核计划", async () => {
  const user = userEvent.setup();
  openAds("/ads/recommendation?new=1");
  await user.type(await screen.findByLabelText("计划名称"), "通勤耳机");
  await user.type(screen.getByLabelText("商品名称"), "无线耳机");
  await user.type(screen.getByLabelText("商品页或推广对象"), "商品001");
  await user.type(screen.getByLabelText("成交单价（元）"), "199");
  await user.type(screen.getByLabelText("每单非广告成本（元）"), "139");
  await user.type(screen.getByLabelText("期望每单利润（元）"), "20");
  expect(screen.getByText("4.98")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /应用推荐到计划/ }));
  await user.click(screen.getByRole("checkbox", { name: "无线降噪耳机" }));
  await user.type(screen.getByLabelText("广告文案"), "地铁上听播客");
  await user.click(screen.getByRole("button", { name: /下一步.*审核与策略/ }));
  await user.click(screen.getByRole("checkbox", { name: /已确认转化追踪/ }));
  await user.click(screen.getByRole("checkbox", { name: /已确认商品库存/ }));
  await user.click(screen.getByRole("button", { name: "保存并进入审核" }));
  expect(await screen.findByText(/巨量广告 · 审核记录/)).toBeInTheDocument();
  const plans = JSON.parse(localStorage.getItem("framepilot:delivery:v1:sample")!);
  expect(plans[0]).toMatchObject({ targetCost: 40, status: "草稿", automation: { approval: "待核实", enabled: true } });
  await user.click(screen.getByRole("button", { name: "开投检查" }));
  expect(screen.getByRole("button", { name: "启用计划" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "审核" }));
  await user.click(screen.getByRole("combobox", { name: /平台审核状态/ }));
  await user.click(await screen.findByText("已通过", { selector: ".ant-select-item-option-content" }));
  await user.click(screen.getByRole("checkbox", { name: /行业资质与推广内容匹配/ }));
  await user.click(screen.getByRole("checkbox", { name: /落地页与推广内容一致/ }));
  await user.click(screen.getByRole("button", { name: "保存审核记录" }));
  expect(screen.getByRole("button", { name: /待开启投放.*通勤耳机/ })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "启用计划" }));
  expect(screen.queryByRole("button", { name: /待开启投放.*通勤耳机/ })).not.toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem("framepilot:delivery:v1:sample")!)[0].status).toBe("投放中");
}, 20000);

it("待办筛选与计划工作区同步，保存拒审原因后可从同一入口继续处理", async () => {
  const user = userEvent.setup();
  openAds("/ads/recommendation");
  await user.click(await screen.findByRole("button", { name: /查看全部/ }));
  await user.click(screen.getByRole("button", { name: /审核 1/ }));
  const queue = screen.getByRole("dialog");
  await user.click(within(queue).getByRole("button", { name: /审核未通过/ }));
  await user.type(screen.getByLabelText("拒审原因"), "商品页信息不一致");
  await user.click(screen.getByRole("button", { name: "保存审核记录" }));
  await user.click(screen.getByRole("button", { name: "调整计划与商品页" }));
  expect(screen.getByText("AI 投放推荐")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "返回计划" }));
  expect(screen.getByText("目标成交成本")).toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem("framepilot:delivery:v1:sample")!).find((p: { id: string }) => p.id === "p3").automation.rejection).toBe("商品页信息不一致");
}, 20000);

it("访问旧 /ads/video 路由时自动重定向到项目 TVC 工作台", () => {
  openAds("/ads/video?project=" + PROJECT_FIXTURE.id);
  expect(screen.getByText(`项目工作台 ${PROJECT_FIXTURE.id}?mode=tvc`)).toBeInTheDocument();
});

it("日对账区分缺数和零成交，补单和退款同日覆盖，禁止窗口串用", () => {
  const result = { planId:"p1", traceId:"one", time:"", date:"2026-12-01",
    scope:{ zone:"Asia/Shanghai" as const, adId:"123", advertiserId:"456", windowDays:7 },
    metrics:{ views:1200, clicks:30, spend:20, orders:null, sales:null } };
  const plan = { ...demoPlans[0]!, report:reconcile(demoPlans[0]!, result, true) };
  expect(plan.report.daily?.[0]).toMatchObject({ orders:null, sales:null, attributed:false });
  const corrected = { ...result, metrics:{...result.metrics, orders:2, sales:109.9} };
  const report = reconcile(plan, corrected, true, 20.1);
  expect(reconcile({...plan,report}, corrected, true)).toEqual(report);
  expect(report).toMatchObject({ spend:20, orders:2, sales:109.9, refund:20.1 });
  expect(() => reconcile(plan,{...result,scope:{...result.scope,windowDays:1}},true)).toThrow(/口径/);
  const csv = dailyTemplate([], true)[0]!.join(",") + "\n" + "p1,trail,2026-12-02,20,1000,50,0,,是,,,,,0,0:900|4:450|15:120";
  const imported = prepareImport(csv,demoPlans).next[0]!;
  expect(imported.report).toMatchObject({ orders:0, sales:null, refund:0 });
  expect(() => prepareImport(csv.replace("4:450","4:980"),demoPlans)).toThrow(/曲线/);
});

it("交叉分桶互斥；缺组、混杂、稀疏均拦截，真实曲线定位到非固定秒点", () => {
  const base = { ...demoPlans[0]!, business:{product:"杯",destination:"url",price:60,cost:10,profit:20,
    mode:"手动设置" as const,tracking:true,inventory:true}, placement:{channel:"信息流" as const,time:"全天",keywords:"",bidding:"点击"} };
  const cells = crossDrafts(base,"audio","通勤","居家");
  expect(crossResult(cells[0]!,cells.slice(1)).reason).toContain("缺失");
  expect(crossResult(cells[0]!,cells).reason).toContain("混杂");
  const full = cells.map((p,i) => {
    const metrics = {spend:20,views:2000,clicks:i%2 ? 60 : 20,orders:1,sales:20};
    const curve = [{second:0,viewers:1200},{second:4,viewers:900},{second:6,viewers:i%2 ? 720 : 450},{second:15,viewers:i%2 ? 360 : 225}];
    return {...p,experiment:{...p.experiment!,checked:true},report:{...metrics,daily:[{...metrics,date:"2026-12-01",attributed:true,curve}]}};
  });
  expect(crossResult(full[0]!,full).reason).toContain("素材 B");
  expect(diagnose(full[0]!,full).segment).toMatchObject({from:4,to:6});
  full[2]!.report.views = 500;
  expect(crossResult(full[0]!,full).reason).toContain("稀疏");
  expect(diagnose(full[0]!,full).focus).toBe("补充对照");
});

it("成片派生仅替换所选镜头轨道，时间戳跟随实际帧数", () => {
  const video = {kind:"asset" as const,id:"v"};
  const shot = {shotId:"s",video,seconds:2.99,subtitle:"原字幕",speech:"台词"};
  const input = {versionId:"master",name:"原片",ratio:"9:16" as const,shots:[shot,{...shot,shotId:"s2"}]};
  expect(marksFor(input)[1]).toMatchObject({from:3,to:6});
  const changed = varyShot(input,0,"画面","",{...video,id:"other"});
  expect(changed.shots[0]).toMatchObject({audio:video,subtitle:"原字幕",video:{id:"other"}});
  expect(changed.shots[1]).toEqual(input.shots[1]);
  expect(varyShot(input,1,"字幕","新字幕").shots).toEqual([shot,{...input.shots[1],subtitle:"新字幕"}]);
  expect(input.shots[0]!.video.id).toBe("v");
});
