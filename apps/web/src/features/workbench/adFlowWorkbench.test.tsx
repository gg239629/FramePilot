import { MODEL_SPEC_DEFAULTS } from "@ecomgen/contracts";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router";
import { afterEach, describe, expect, it } from "vitest";

import {
  ASSET_FIXTURE,
  OUTPUT_B_FIXTURE,
  OUTPUT_FIXTURE,
  PLAN_JOB_FIXTURE,
  PROJECT_ID,
  STORYBOARD_FIXTURE,
  STORYBOARD_ITEM_B_FIXTURE,
  STORYBOARD_ITEM_FIXTURE,
  projectDetailPayload,
} from "../../test/msw/fixtures";
import { BASE, PROVIDER_FIXTURE } from "../../test/msw/handlers";
import { server } from "../../test/msw/server";
import { renderWithProviders } from "../../test/render";
import { planKey, projectCreatives, type Plan } from "../ads/delivery";
import { aiPlanAdCampaign } from "./adFlowEngine";
import { WorkbenchPage } from "./WorkbenchPage";
import { createInitialTvcState, saveProjectTvcState } from "./tvcStore";

const MODEL_FIXTURE = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "林夏",
  spec: { ...MODEL_SPEC_DEFAULTS, gender: "FEMALE" as const, heritage: "EAST_ASIAN" as const },
  notes: "",
  hasReferenceFace: true,
  referenceFaceUrl: "https://files.local/linxia-face.png",
  selectedPortrait: {
    id: "portrait-linxia-1",
    url: "https://files.local/linxia-portrait.png",
  },
  portraitCount: 1,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

function makeSixProductAssets() {
  return Array.from({ length: 6 }, (_, i) => ({
    ...ASSET_FIXTURE,
    id: `10000000-0000-4000-8000-00000000000${i + 1}`,
    storagePath: `projects/${PROJECT_ID}/assets/product-${i + 1}.png`,
    hash: `hash-${i + 1}`,
    originalName: `商品图${i + 1}.png`,
  }));
}

function setupAdFlowWorkbench(options?: {
  query?: string;
  assets?: ReturnType<typeof makeSixProductAssets>;
  scriptFail?: boolean;
  runs?: unknown[];
}) {
  const canvasJobPayloads: Array<Record<string, unknown>> = [];
  const createRunPayloads: Array<Record<string, unknown>> = [];

  server.use(
    http.get(`${BASE}/providers`, () =>
      HttpResponse.json({
        items: [
          {
            ...PROVIDER_FIXTURE,
            models: [
              ...PROVIDER_FIXTURE.models,
              { ...PROVIDER_FIXTURE.models[0], id: "script-test" },
              { ...PROVIDER_FIXTURE.models[1], id: "image-test" },
              { ...PROVIDER_FIXTURE.models[0], id: "video-test", videoProtocol: "ark" },
            ],
          },
        ],
        nextCursor: null,
      }),
    ),
    http.get(`${BASE}/models`, () => HttpResponse.json({ items: [MODEL_FIXTURE], nextCursor: null })),
    http.get(`${BASE}/projects/:projectId/knowledge-documents`, () =>
      HttpResponse.json({ items: [] }),
    ),
    http.get(`${BASE}/projects/:projectId/creative-runs`, () =>
      HttpResponse.json({ items: options?.runs ?? [] }),
    ),
    http.post(`${BASE}/projects/:projectId/creative-runs`, async ({ request }) => {
      createRunPayloads.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json({ id: "run-unexpected" });
    }),
    http.post(`${BASE}/projects/:projectId/canvas-jobs`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      canvasJobPayloads.push(body);
      if (options?.scriptFail) {
        return HttpResponse.json(
          { error: { code: "QUEUE_UNAVAILABLE", message: "Redis 队列未连接" } },
          { status: 503 },
        );
      }
      return HttpResponse.json({
        ...PLAN_JOB_FIXTURE,
        type: "CANVAS",
        id: "script-job-adflow",
        status: "SUCCEEDED",
      });
    }),
    http.get(`${BASE}/canvas-jobs/:jobId/script`, () =>
      HttpResponse.json({
        summary: "AI 实测脚本",
        shots: [
          { visual: "地铁站掏出白色耳机", motion: "快速推镜", dialogue: "通勤想安静听播客？", seconds: 4 },
          { visual: "手指轻触白色耳机机身", motion: "微距特写", dialogue: "轻触即可继续播放", seconds: 5 },
          { visual: "微笑走出地铁站定格", motion: "平稳定格", dialogue: "白色 MetroPods M1", seconds: 6 },
        ],
      }),
    ),
    http.get(`${BASE}/projects/:projectId`, () =>
      HttpResponse.json(
        projectDetailPayload({
          name: "MetroPods M1",
          verifiedFacts: ["白色机身", "轻触播放播客"],
          prohibitedClaims: ["全网第一"],
          ...(options?.assets ? { assets: options.assets } : {}),
          storyboard: { ...STORYBOARD_FIXTURE, status: "CONFIRMED" },
          items: [
            { ...STORYBOARD_ITEM_FIXTURE, status: "GENERATED" },
            { ...STORYBOARD_ITEM_B_FIXTURE, status: "GENERATED" },
          ],
          outputs: [OUTPUT_FIXTURE, OUTPUT_B_FIXTURE],
        }),
      ),
    ),
  );

  renderWithProviders(
    <Routes>
      <Route path="/projects/:projectId" element={<WorkbenchPage />} />
    </Routes>,
    { initialEntries: [`/projects/${PROJECT_ID}${options?.query ?? "?mode=tvc"}`] },
  );

  return { canvasJobPayloads, createRunPayloads };
}

afterEach(() => {
  localStorage.clear();
});

describe("电商广告创作流（方案 A）端到端交互", () => {
  it("选品 6 张图后绑定带图模特自动收紧至 5+1 上限，生成双 Hook 草稿并实时同步主版编辑，清空专业画布后不自动复活", { timeout: 30_000 }, async () => {
    const user = userEvent.setup();
    setupAdFlowWorkbench({ query: "?mode=tvc", assets: makeSixProductAssets() });

    expect(await screen.findByLabelText("广告策划工作台")).toBeInTheDocument();

    // 默认已选商品图1，再依次勾选商品图2..6（共 6 张）
    for (let i = 2; i <= 6; i += 1) {
      await user.click(screen.getByRole("button", { name: `选择商品参考图 商品图${i}.png` }));
    }
    expect(screen.getByText("6/6 张")).toBeInTheDocument();

    // 绑定带定妆照模特「林夏」-> 自动裁剪至 5 张商品图 + 1 张模特图
    await user.click(screen.getByRole("button", { name: "绑定出镜模特 林夏" }));
    expect(await screen.findByText("5/5 张")).toBeInTheDocument();

    // 选择「卖点实测对比」片型和「2 版 A/B」
    await user.click(screen.getByRole("radio", { name: /卖点实测对比/ }));
    await user.click(screen.getByText("2 版 A/B"));

    // 零等待套用电商结构草稿 -> 自动进入第 2 步分镜与变体
    await user.click(screen.getByRole("button", { name: /快速套用电商结构草稿/ }));
    expect(await screen.findByLabelText("Hook 变体对比")).toBeInTheDocument();
    expect(screen.getByText("模板草稿")).toBeInTheDocument();
    expect(screen.getByText("Hook 模板草稿")).toBeInTheDocument();

    // 修改主版镜头 2 台词 -> 自动同步到锁定的 Hook B 镜头 2
    const masterShot2Dialogue = screen.getByLabelText("镜头 2 台词");
    await user.clear(masterShot2Dialogue);
    await user.type(masterShot2Dialogue, "白色机身轻触即播，实测超顺手");

    // 切换到 Hook B 变体卡，验证镜头 2 已同步更新且仍锁定复用
    const hookBTab = screen.getAllByRole("tab").find((el) => el.textContent?.includes("Hook B"))!;
    await user.click(hookBTab);
    expect(await screen.findByDisplayValue("白色机身轻触即播，实测超顺手")).toBeDisabled();
    expect(screen.getByText(/同步复用主版镜头 #2/)).toBeInTheDocument();

    // 切入专业画布 -> 看到已同步的节点，点击清空画布后切回分镜再切回画布，不自动复活
    await user.click(screen.getByRole("button", { name: /专业画布/ }));
    expect(await screen.findByLabelText("视频生成节点画布")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "清空画布" }));
    await user.click(screen.getByRole("button", { name: "确认清空" }));
    expect(await screen.findByRole("heading", { name: "空白创作画布" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /返回广告流/ }));
    expect(await screen.findByLabelText("Hook 变体对比")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /专业画布/ }));
    expect(await screen.findByRole("heading", { name: "空白创作画布" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /从分镜重新同步画布/ })).toBeInTheDocument();
  });

  it("AI 生成广告脚本提交真实 canvas-jobs（参考图 ≤ 6），Hook B 诚实标注草稿；失败时显式报错不伪造成功", async () => {
    const user = userEvent.setup();
    const { canvasJobPayloads } = setupAdFlowWorkbench({
      query: "?mode=tvc",
      assets: makeSixProductAssets(),
    });

    await screen.findByLabelText("广告策划工作台");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /AI 生成广告脚本并进入分镜/ })).toBeEnabled(),
    );
    await user.click(screen.getByRole("button", { name: "绑定出镜模特 林夏" }));
    await user.click(screen.getByText("2 版 A/B"));
    await user.type(screen.getByLabelText("广告卖点与创意要求"), "地铁通勤轻触听播客");
    await user.click(screen.getByRole("button", { name: /AI 生成广告脚本并进入分镜/ }));

    expect(await screen.findByLabelText("Hook 变体对比", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(canvasJobPayloads).toHaveLength(1);
    expect(canvasJobPayloads[0]).toMatchObject({ kind: "script" });
    const refs = (canvasJobPayloads[0]?.references as unknown[]) ?? [];
    expect(refs.length).toBeLessThanOrEqual(6);
    expect(screen.getByText("AI 脚本")).toBeInTheDocument();
    expect(screen.getByText("Hook 模板草稿")).toBeInTheDocument();
  });

  it("AI 脚本接口报错时明确展示失败原因和替代方案，绝不伪造成功；启动自动编排只打开预填抽屉不静默扣费", async () => {
    const user = userEvent.setup();
    const { createRunPayloads } = setupAdFlowWorkbench({
      query: "?mode=tvc",
      scriptFail: true,
    });

    await screen.findByLabelText("广告策划工作台");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /AI 生成广告脚本并进入分镜/ })).toBeEnabled(),
    );
    await user.click(screen.getByRole("button", { name: /AI 生成广告脚本并进入分镜/ }));
    expect(await screen.findByText(/AI 生成广告脚本未完成/)).toBeInTheDocument();
    expect(screen.getAllByText(/Redis 队列未连接/).length).toBeGreaterThan(0);

    // 点击「启动 AI 自动编排」打开预填抽屉，不自动发起 POST /creative-runs
    await user.click(screen.getByRole("button", { name: /启动 AI 自动编排/ }));
    expect(await screen.findByText("分支自动编排与运行恢复")).toBeInTheDocument();
    expect(createRunPayloads).toHaveLength(0);
  });

  it("成片页多版本投放打包自动去重复用镜头、硬拦截评审未通过镜头，并一键带入广告投放新建计划", async () => {
    const user = userEvent.setup();
    const detail = projectDetailPayload({
      id: PROJECT_ID,
      name: "MetroPods M1",
      outputs: [OUTPUT_FIXTURE, OUTPUT_B_FIXTURE],
    }) as unknown as import("../../api/adapters/projectDetail").ProjectDetail;

    const planned = aiPlanAdCampaign({
      detail,
      state: createInitialTvcState(detail),
      models: [],
      archetypeId: "pain-reversal",
      platform: "抖音",
      aspectRatio: "9:16",
      targetDurationSec: 15,
      directorPrompt: "地铁播客",
      hookCount: 2,
      hookStyles: ["pain-question", "result-first"],
      selectedProductRefs: [],
      characters: [],
      mode: "overwrite_master",
    });

    // 为主版 3 镜和 Hook B 镜头 1 填充就绪视频（并同步给 Hook B 锁定的镜头 2/3）
    const master = planned.versions[0]!;
    const hookB = planned.versions[1]!;
    const readyState = {
      ...planned,
      versions: [
        {
          ...master,
          shots: master.shots.map((s, idx) => ({
            ...s,
            videoUrl: `https://files.local/master-${idx + 1}.mp4`,
            videoStatus: "READY" as const,
            videoProgress: 100,
          })),
        },
        {
          ...hookB,
          shots: hookB.shots.map((s, idx) => ({
            ...s,
            videoUrl: idx === 0 ? "https://files.local/hookb-1.mp4" : `https://files.local/master-${idx + 1}.mp4`,
            videoStatus: "READY" as const,
            videoProgress: 100,
          })),
        },
      ],
    };
    saveProjectTvcState(PROJECT_ID, readyState);

    // 模拟主版镜头 2 视觉评审未通过（NEEDS_REPAIR）-> 主版镜头 2 和 Hook B 复用镜头 2 均被硬禁用
    const runWithFailedShot2 = {
      id: "20000000-0000-4000-8000-000000000099",
      projectId: PROJECT_ID,
      versionId: master.id,
      branchId: master.branchId,
      threadId: "thread-99",
      snapshotRevision: 1,
      status: "AWAITING_MANUAL_REVIEW",
      pauseReason: "VISUAL_REVIEW_FAILED",
      pendingAction: null,
      snapshot: {
        schemaVersion: 1,
        projectId: PROJECT_ID,
        versionId: master.id,
        branchId: master.branchId,
        brief: { prompt: "test", platform: "抖音", ratio: "9:16", durationSec: 15 },
        models: {},
        assets: [],
        nodes: [],
        edges: [],
        shots: [],
        budget: { capCents: 2000, currency: "CNY", maxRepairRoundsPerShot: 2 },
      },
      state: {},
      steps: [],
      reviews: [
        {
          id: "rev-1",
          shotId: master.shots[1]!.id,
          revision: 1,
          verdict: "NEEDS_REPAIR",
          confidence: 0.91,
          issues: [{ code: "COLOR_MISMATCH", message: "商品颜色不符" }],
          createdAt: "2026-12-01T00:00:00.000Z",
        },
      ],
      budget: { capCents: 2000, reservedCents: 0, settledCents: 0, remainingCents: 2000, currency: "CNY", pricingStatus: "KNOWN", entries: [] },
      contextAudits: [],
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };

    setupAdFlowWorkbench({
      query: "?mode=tvc&view=synthesis",
      runs: [runWithFailedShot2],
    });

    const pack = await screen.findByLabelText("多版本投放打包");
    expect(pack).toBeInTheDocument();

    // 默认 Hook A/B 去重模式：每版仅选中开场镜头 1 -> 共 2 个素材（跳过复用中后段）
    const handoffBtn = await screen.findByRole("button", { name: /带已选 2 个素材新建 A\/B 投放计划/ });
    expect(handoffBtn).toBeEnabled();

    // 视觉评审未通过的主版镜头 2 和继承该镜头评审的 Hook B 镜头 2 均为 disabled
    expect(screen.getByRole("checkbox", { name: `勾选投放素材 ${master.name} 镜头 2` })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: `勾选投放素材 ${hookB.name} 镜头 2` })).toBeDisabled();

    // 一键带入广告投放 -> 自动打开新建计划弹窗，切到「投放计划」确认两个版本开场镜头均已勾选
    await user.click(handoffBtn);
    await user.click(await screen.findByRole("button", { name: "投放计划" }));
    expect(await screen.findByRole("checkbox", { name: `${master.name} · 镜头 1` })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: `${hookB.name} · 镜头 1` })).toBeChecked();
  });

  it("从广告投放复盘返回分镜页时支持一键按复盘建议裂变新 Hook 镜头 1", async () => {
    const user = userEvent.setup();
    const detail = projectDetailPayload({
      id: PROJECT_ID,
      name: "MetroPods M1",
      outputs: [OUTPUT_FIXTURE],
    }) as unknown as import("../../api/adapters/projectDetail").ProjectDetail;

    const planned = aiPlanAdCampaign({
      detail,
      state: createInitialTvcState(detail),
      models: [],
      archetypeId: "pain-reversal",
      platform: "抖音",
      aspectRatio: "9:16",
      targetDurationSec: 15,
      directorPrompt: "地铁播客",
      hookCount: 1,
      hookStyles: ["pain-question"],
      selectedProductRefs: [],
      characters: [],
      mode: "overwrite_master",
    });
    saveProjectTvcState(PROJECT_ID, planned);

    const reviewPlan: Plan = {
      id: "plan-review-1",
      name: "M1 测投计划",
      account: "dy-a",
      status: "投放中",
      creativeId: "output:1",
      budget: 2000,
      audience: "通勤人群",
      goal: "商品成交",
      note: "开场第 1 秒直接给白色耳机特写",
    };
    localStorage.setItem(planKey(PROJECT_ID), JSON.stringify([reviewPlan]));

    setupAdFlowWorkbench({ query: `?mode=tvc&view=shots&review=${reviewPlan.id}` });

    const reviewHookBtn = await screen.findByRole("button", { name: /按复盘建议裂变新 Hook 镜头 1/ });
    await user.click(reviewHookBtn);

    await waitFor(() => expect(screen.getByText("复盘草稿")).toBeInTheDocument());
    expect((screen.getByLabelText("镜头 1 画面描述") as HTMLTextAreaElement).value).toContain(
      "开场第 1 秒直接给白色耳机特写",
    );
  });

  it("Critical #1/#6/#7: manualDeliveryApprovedShotIds 解锁投放勾选、Hook B 交付清单继承主版评审、复用镜头不误触发 Hook A/B 折叠", async () => {
    const detail = projectDetailPayload({
      id: PROJECT_ID,
      name: "MetroPods M1",
      outputs: [OUTPUT_FIXTURE, OUTPUT_B_FIXTURE],
    }) as unknown as import("../../api/adapters/projectDetail").ProjectDetail;

    const planned = aiPlanAdCampaign({
      detail,
      state: createInitialTvcState(detail),
      models: [],
      archetypeId: "pain-reversal",
      platform: "抖音",
      aspectRatio: "9:16",
      targetDurationSec: 15,
      directorPrompt: "地铁播客",
      hookCount: 2,
      hookStyles: ["pain-question", "result-first"],
      selectedProductRefs: [],
      characters: [],
      mode: "overwrite_master",
    });

    const master = planned.versions[0]!;
    const hookB = planned.versions[1]!;
    // Master 3 镜均有视频；Hook B 镜头 1 尚未出视频，仅镜头 2/3 同步复用了主版视频；当前切到 Hook B 查看交付清单
    saveProjectTvcState(PROJECT_ID, {
      ...planned,
      activeVersionId: hookB.id,
      versions: [
        {
          ...master,
          shots: master.shots.map((s, idx) => ({
            ...s,
            videoUrl: `https://files.local/m-${idx + 1}.mp4`,
            videoStatus: "READY" as const,
            videoProgress: 100,
          })),
        },
        {
          ...hookB,
          shots: hookB.shots.map((s, idx) => ({
            ...s,
            videoUrl: idx === 0 ? undefined : `https://files.local/m-${idx + 1}.mp4`,
            videoStatus: idx === 0 ? ("IDLE" as const) : ("READY" as const),
          })),
        },
      ],
    });

    // 主版镜头 2 评审 NEEDS_REPAIR 且已由 APPROVE_DELIVERY 人工放行；主版镜头 3 评审 NEEDS_REPAIR 未放行
    const run = {
      id: "20000000-0000-4000-8000-000000000101",
      projectId: PROJECT_ID,
      versionId: master.id,
      branchId: master.branchId,
      threadId: "thread-101",
      snapshotRevision: 2,
      status: "AWAITING_MANUAL_REVIEW",
      pauseReason: "VISUAL_REVIEW_FAILED",
      pendingAction: null,
      snapshot: {
        schemaVersion: 1,
        projectId: PROJECT_ID,
        versionId: master.id,
        branchId: master.branchId,
        brief: { prompt: "test", platform: "抖音", ratio: "9:16", durationSec: 15 },
        models: {},
        assets: [],
        nodes: [],
        edges: [],
        shots: [],
        budget: { capCents: 2000, currency: "CNY", maxRepairRoundsPerShot: 2 },
      },
      state: {
        manualDeliveryApprovedShotIds: [master.shots[1]!.id],
      },
      steps: [],
      reviews: [
        {
          id: "rev-2",
          shotId: master.shots[1]!.id,
          revision: 1,
          verdict: "NEEDS_REPAIR",
          confidence: 0.88,
          issues: [{ code: "COLOR", message: "颜色微偏" }],
          createdAt: "2026-12-01T00:00:00.000Z",
        },
        {
          id: "rev-3",
          shotId: master.shots[2]!.id,
          revision: 1,
          verdict: "NEEDS_REPAIR",
          confidence: 0.92,
          issues: [{ code: "ARTIFACT", message: "畸变" }],
          createdAt: "2026-12-01T00:00:00.000Z",
        },
      ],
      budget: { capCents: 2000, reservedCents: 0, settledCents: 0, remainingCents: 2000, currency: "CNY", pricingStatus: "KNOWN", entries: [] },
      contextAudits: [],
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };

    const selection = projectCreatives(detail, [run as unknown as import("../../api/hooks/useCreativeRuns").CreativeRun]);
    const selectedIds = selection.map(c => c.shotId);
    expect(selectedIds).toContain(master.shots[1]!.id);
    expect(selectedIds).toContain(hookB.shots[1]!.id);
    expect(selectedIds).not.toContain(master.shots[2]!.id);
    expect(selectedIds).not.toContain(hookB.shots[2]!.id);
    expect(projectCreatives(detail, undefined).some(c => c.shotId)).toBe(false);
    setupAdFlowWorkbench({ query: "?mode=tvc&view=synthesis", runs: [run] });

    await screen.findByLabelText("多版本投放打包");
    // Critical #1: 已通过 manualDeliveryApprovedShotIds 放行的主版镜头 2 在投放打包中可勾选
    expect(screen.getByRole("checkbox", { name: `勾选投放素材 ${master.name} 镜头 2` })).toBeEnabled();
    // 未放行的主版镜头 3 及其继承的 Hook B 镜头 3 均保持禁用
    expect(screen.getByRole("checkbox", { name: `勾选投放素材 ${master.name} 镜头 3` })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: `勾选投放素材 ${hookB.name} 镜头 3` })).toBeDisabled();

    // Important #6: Hook B 镜头 1 未出视频，仅有主版有独立可投镜头 -> 主版应保留其全部 2 个可投镜头（镜头 1 + 已放行镜头 2），而非折叠为 1 个
    expect(screen.getByRole("button", { name: /带已选 2 个素材新建 A\/B 投放计划/ })).toBeEnabled();

    // Important #7: Hook B 上方「交付清单」必须同步继承主版镜头 3 的未通过评审状态，显示待人工放行
    const checklist = screen.getByLabelText("交付清单");
    expect(checklist.textContent).toContain("待人工放行");
  });

  it("Critical #2: 自动编排快照过滤视频素材并优先保留策划页选中的商品成图与模特参考图", async () => {
    const user = userEvent.setup();
    const videoAsset = {
      ...ASSET_FIXTURE,
      id: "10000000-0000-4000-8000-000000000099",
      storagePath: `projects/${PROJECT_ID}/assets/raw-demo.mp4`,
      hash: "vid-hash",
      originalName: "演示视频.mp4",
      mimeType: "video/mp4",
    };
    const imgAsset = {
      ...ASSET_FIXTURE,
      id: "10000000-0000-4000-8000-000000000001",
      storagePath: `projects/${PROJECT_ID}/assets/product-1.png`,
      hash: "img-hash-1",
      originalName: "商品白底图.png",
      mimeType: "image/png",
    };
    const portraitUuid = "33333333-3333-4333-8333-333333333333";

    const createRunPayloads: Array<Record<string, unknown>> = [];
    setupAdFlowWorkbench({
      query: "?mode=tvc",
      assets: [videoAsset, imgAsset],
    });
    server.use(
      http.get(`${BASE}/models`, () =>
        HttpResponse.json({
          items: [
            {
              ...MODEL_FIXTURE,
              selectedPortrait: { ...MODEL_FIXTURE.selectedPortrait, id: portraitUuid },
            },
          ],
          nextCursor: null,
        }),
      ),
      http.post(`${BASE}/projects/:projectId/creative-runs`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        createRunPayloads.push(body);
        const createdRun = {
          id: "20000000-0000-4000-8000-000000000102",
          projectId: PROJECT_ID,
          versionId: body.versionId,
          branchId: body.branchId,
          threadId: "t-102",
          snapshotRevision: 1,
          status: "QUEUED",
          pauseReason: null,
          pendingAction: null,
          snapshot: body.snapshot,
          state: {},
          steps: [],
          reviews: [],
          budget: { capCents: 2000, reservedCents: 0, settledCents: 0, remainingCents: 2000, currency: "CNY", pricingStatus: "UNKNOWN", entries: [] },
          contextAudits: [],
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
        };
        server.use(
          http.get(`${BASE}/creative-runs/${createdRun.id}`, () => HttpResponse.json(createdRun)),
        );
        return HttpResponse.json(createdRun);
      }),
    );

    await screen.findByLabelText("广告策划工作台");
    // 选中项目成图 #1 和绑定带图模特
    await user.click(screen.getByRole("button", { name: "选择商品参考图 成图 #1" }));
    await user.click(screen.getByRole("button", { name: "绑定出镜模特 林夏" }));

    // 打开自动编排并点击运行分支
    await user.click(screen.getByRole("button", { name: /启动 AI 自动编排/ }));
    await user.click(await screen.findByRole("button", { name: "运行分支" }));

    await waitFor(() => expect(createRunPayloads).toHaveLength(1));
    const snapshot = createRunPayloads[0]?.snapshot as {
      assets: Array<{ kind: string; id: string; role: string }>;
    };
    expect(snapshot.assets.some((a) => a.id === videoAsset.id)).toBe(false);
    expect(snapshot.assets.some((a) => a.kind === "output" && a.id === OUTPUT_FIXTURE.id)).toBe(true);
    expect(snapshot.assets.some((a) => a.kind === "portrait" && a.id === portraitUuid)).toBe(true);
  });

  it("Critical #3: 重生成视频成功后清除 staleVideo，主版与复用 Hook B 均恢复可投放状态", async () => {
    const user = userEvent.setup();
    const detail = projectDetailPayload({
      id: PROJECT_ID,
      name: "MetroPods M1",
      outputs: [OUTPUT_FIXTURE],
    }) as unknown as import("../../api/adapters/projectDetail").ProjectDetail;

    const planned = aiPlanAdCampaign({
      detail,
      state: createInitialTvcState(detail),
      models: [],
      archetypeId: "pain-reversal",
      platform: "抖音",
      aspectRatio: "9:16",
      targetDurationSec: 15,
      directorPrompt: "地铁播客",
      hookCount: 2,
      hookStyles: ["pain-question", "result-first"],
      selectedProductRefs: [{ kind: "output", id: OUTPUT_FIXTURE.id }],
      characters: [],
      mode: "overwrite_master",
    });

    const master = planned.versions[0]!;
    const hookB = planned.versions[1]!;
    // 模拟主版镜头 2 曾经出过视频但因修改画面被标为 staleVideo: true
    saveProjectTvcState(PROJECT_ID, {
      ...planned,
      versions: [
        {
          ...master,
          shots: master.shots.map((s, idx) =>
            idx === 1
              ? { ...s, videoUrl: "https://files.local/old-2.mp4", videoStatus: "READY" as const, staleVideo: true }
              : s,
          ),
        },
        {
          ...hookB,
          shots: hookB.shots.map((s, idx) =>
            idx === 1
              ? { ...s, videoUrl: "https://files.local/old-2.mp4", videoStatus: "READY" as const, staleVideo: true }
              : s,
          ),
        },
      ],
    });

    setupAdFlowWorkbench({ query: "?mode=tvc&view=synthesis" });

    // 重生成前：主版镜头 2 和 Hook B 镜头 2 均因 staleVideo 被禁用
    expect(await screen.findByRole("checkbox", { name: `勾选投放素材 ${master.name} 镜头 2` })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: `勾选投放素材 ${hookB.name} 镜头 2` })).toBeDisabled();

    // 在视频队列中点击镜头 2 的「重抽」重新生成视频
    const regenButtons = screen.getAllByRole("button", { name: "重抽" });
    await user.click(regenButtons[0]!);

    // 重生成完成后：staleVideo 必须清零，主版镜头 2 与锁定的 Hook B 镜头 2 同步恢复可勾选
    await waitFor(() =>
      expect(screen.getByRole("checkbox", { name: `勾选投放素材 ${master.name} 镜头 2` })).toBeEnabled(),
    );
    expect(screen.getByRole("checkbox", { name: `勾选投放素材 ${hookB.name} 镜头 2` })).toBeEnabled();
  });
});
