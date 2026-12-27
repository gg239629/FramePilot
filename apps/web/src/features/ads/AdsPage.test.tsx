import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation, useParams } from "react-router";
import { afterEach, expect, it } from "vitest";
import { renderWithProviders } from "../../test/render";
import { PROJECT_FIXTURE } from "../../test/msw/fixtures";
import { AdsPage } from "./AdsPage";
import { decide, defaults, type Pair } from "./strategy";
import { buildPlans, budgetTotal, demoPlans } from "./delivery";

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
  expect(screen.getByRole("heading", { name: "广告投放" })).toBeInTheDocument();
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
