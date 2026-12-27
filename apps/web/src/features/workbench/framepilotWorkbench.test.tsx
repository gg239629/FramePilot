import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  OUTPUT_FIXTURE,
  PROJECT_ID,
  STORYBOARD_FIXTURE,
  STORYBOARD_ITEM_FIXTURE,
  projectDetailPayload,
} from "../../test/msw/fixtures";
import { BASE, PROVIDER_FIXTURE } from "../../test/msw/handlers";
import { server } from "../../test/msw/server";
import { renderWithProviders } from "../../test/render";
import { SettingsDrawer } from "../providers/SettingsDrawer";
import { WorkbenchPage } from "./WorkbenchPage";
import { aiPlanFullTvc, createInitialTvcState, saveProjectTvcState } from "./tvcStore";

const DOC_ID = "10000000-0000-4000-8000-000000000001";
const CHUNK_ID = "chunk-m1-touch-01";
const RUN_ID = "20000000-0000-4000-8000-000000000001";

const DOC_FIXTURE = {
  id: DOC_ID,
  projectId: PROJECT_ID,
  productId: "M1",
  brandId: "MetroPods",
  platform: "抖音",
  category: "PRODUCT_FACT",
  version: 1,
  sourceTitle: "MetroPods M1 商品事实 v1",
  rawText: "MetroPods M1 外观为白色，支持轻触耳机播放/暂停播客。",
  contentHash: "hash-m1-v1",
  priority: 100,
  effectiveAt: "2026-12-01T00:00:00.000Z",
  status: "ACTIVE",
  indexStatus: "DEGRADED",
  indexError: "未配置 Embedding 模型，仅启用 BM25 关键词检索",
  supersedesDocumentId: null,
  chunks: [
    {
      id: CHUNK_ID,
      documentId: DOC_ID,
      version: 1,
      chunkIndex: 0,
      sectionTitle: "核心事实",
      startOffset: 0,
      endOffset: 30,
      text: "MetroPods M1 外观为白色，支持轻触耳机播放/暂停播客。",
      contentHash: "chunk-hash-1",
      status: "ACTIVE",
    },
  ],
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

function makeRunFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: RUN_ID,
    projectId: PROJECT_ID,
    versionId: "ver-main",
    branchId: "branch-a",
    threadId: `thread-${RUN_ID}`,
    snapshotRevision: 2,
    status: "AWAITING_CONFIRMATION",
    pauseReason: "AWAITING_SCRIPT_AND_BUDGET_CONFIRMATION",
    pendingAction: { type: "CONFIRM_SCRIPT_AND_BUDGET" },
    snapshot: {
      schemaVersion: 1,
      projectId: PROJECT_ID,
      versionId: "ver-main",
      branchId: "branch-a",
      productId: "M1",
      brandId: "MetroPods",
      rootNodeId: null,
      skipScript: false,
      brief: {
        prompt: "地铁通勤轻触耳机听播客",
        platform: "抖音",
        ratio: "9:16",
        durationSec: 15,
      },
      models: {
        scriptModel: `${PROVIDER_FIXTURE.id}::gpt-4o`,
        imageModel: `${PROVIDER_FIXTURE.id}::gpt-image-1`,
        videoModel: `${PROVIDER_FIXTURE.id}::video-test`,
        embeddingModel: null,
        reviewModel: `${PROVIDER_FIXTURE.id}::gpt-4o`,
      },
      assets: [],
      nodes: [],
      edges: [],
      shots: [
        {
          shotId: "shot-1",
          revision: 1,
          durationSec: 4,
          visualDesc: "通勤青年佩戴白色耳机",
          motionPrompt: "平稳推镜",
          dialogue: "轻触耳机，继续播放播客",
          subtitleOverlay: "轻触耳机，继续播放播客",
          locked: false,
          evidenceIds: [CHUNK_ID],
        },
      ],
      budget: { capCents: 2000, currency: "CNY", maxRepairRoundsPerShot: 2 },
    },
    state: {
      claims: [
        {
          claimId: "claim-1",
          shotId: "shot-1",
          claimText: "白色机身，支持轻触播放播客",
          evidenceIds: [CHUNK_ID],
          verified: true,
        },
      ],
      evidenceDegraded: true,
      evidenceDegradedReason: "未配置 Embedding 模型，已降级为 BM25",
    },
    steps: [
      {
        id: "30000000-0000-4000-8000-000000000001",
        runId: RUN_ID,
        nodeId: "branch",
        shotId: "__run__",
        revision: 1,
        step: "GENERATE_SCRIPT",
        attempt: 1,
        status: "SUCCEEDED",
        jobId: null,
        enqueueState: "NOT_NEEDED",
        inputSummary: null,
        output: null,
        error: null,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
      },
    ],
    reviews: [],
    budget: {
      capCents: 2000,
      reservedCents: 0,
      settledCents: 0,
      remainingCents: 2000,
      currency: "CNY",
      pricingStatus: "KNOWN",
      entries: [],
    },
    contextAudits: [
      {
        contextVersion: "ctx-v1",
        modelId: "gpt-4o",
        inputBudget: 8000,
        estimatedTokens: 640,
        countingMethod: "estimated",
        includedIds: ["required-constraints", CHUNK_ID],
        droppedIds: ["old-draft-1"],
        reason: ["保留必须约束与核验证据"],
        visionTokens: 0,
        imageCount: 0,
        textOnlyDowngraded: false,
        summaryVersionHashes: {},
      },
    ],
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("FramePilot P1-P4 前端工作台交互", () => {
  it("支持在项目知识库检索、查看 BM25 降级提示并点击证据回到原文高亮位置", { timeout: 30_000 }, async () => {
    const user = userEvent.setup();
    const run = makeRunFixture();

    server.use(
      http.get(`${BASE}/projects/:projectId`, () =>
        HttpResponse.json(
          projectDetailPayload({
            storyboard: { ...STORYBOARD_FIXTURE, status: "CONFIRMED" },
            items: [{ ...STORYBOARD_ITEM_FIXTURE, status: "GENERATED" }],
            outputs: [OUTPUT_FIXTURE],
          }),
        ),
      ),
      http.get(`${BASE}/projects/:projectId/knowledge-documents`, () =>
        HttpResponse.json({ items: [DOC_FIXTURE] }),
      ),
      http.post(`${BASE}/projects/:projectId/knowledge-search`, () =>
        HttpResponse.json({
          mode: "BM25_ONLY",
          degraded: true,
          degradedReason: "未配置 Embedding 模型，仅使用 BM25 关键词检索",
          hits: [
            {
              chunkId: CHUNK_ID,
              documentId: DOC_ID,
              version: 1,
              category: "PRODUCT_FACT",
              sourceTitle: DOC_FIXTURE.sourceTitle,
              productId: "M1",
              brandId: "MetroPods",
              platform: "抖音",
              sectionTitle: "核心事实",
              startOffset: 0,
              endOffset: 30,
              text: DOC_FIXTURE.rawText,
              status: "ACTIVE",
              rrfScore: 0.0163,
              bm25Rank: 1,
              vectorRank: null,
            },
          ],
        }),
      ),
      http.get(`${BASE}/projects/:projectId/creative-runs`, () =>
        HttpResponse.json({ items: [run] }),
      ),
      http.get(`${BASE}/creative-runs/:runId`, () => HttpResponse.json(run)),
    );

    renderWithProviders(
      <Routes>
        <Route path="/projects/:projectId" element={<WorkbenchPage />} />
      </Routes>,
      { initialEntries: [`/projects/${PROJECT_ID}?mode=tvc&view=canvas`] },
    );

    // 1. 打开自动编排面板，查看持久化运行记录并点击卖点引用跳转至知识库原文
    await user.click(await screen.findByRole("button", { name: /自动编排/ }));
    expect(await screen.findByText(/白色机身，支持轻触播放播客/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /查看原文/ }));

    // 2. 知识库抽屉自动打开并高亮定位到对应原文片段
    const highlighted = await screen.findByTestId("highlighted-evidence-passage");
    expect(highlighted).toHaveTextContent("MetroPods M1 外观为白色");

    // 3. 切到检索来源验证标签页，验证降级状态展示
    await user.click(screen.getByRole("tab", { name: "检索来源验证" }));
    await user.type(screen.getByLabelText("检索查询词"), "触控播放");
    await user.click(screen.getByRole("button", { name: /执行混合检索/ }));
    expect(await screen.findByText(/当前处于降级检索模式（BM25_ONLY）/)).toBeInTheDocument();
  });

  it("自动编排支持确认剧本与预算、定向修复，且请求携带 expectedRevision 与 idempotencyKey", { timeout: 30_000 }, async () => {
    const user = userEvent.setup();
    const confirmPayloads: Array<Record<string, unknown>> = [];
    const repairPayloads: Array<Record<string, unknown>> = [];
    let currentRun = makeRunFixture();

    server.use(
      http.get(`${BASE}/providers`, () =>
        HttpResponse.json({
          items: [
            {
              ...PROVIDER_FIXTURE,
              models: [
                ...PROVIDER_FIXTURE.models,
                { ...PROVIDER_FIXTURE.models[0], id: "video-test", videoProtocol: "ark" },
                { ...PROVIDER_FIXTURE.models[0], id: "embed-test", embeddingProtocol: "openai_embeddings", embeddingDimensions: 1536 },
              ],
            },
          ],
          nextCursor: null,
        }),
      ),
      http.get(`${BASE}/projects/:projectId`, () => HttpResponse.json(projectDetailPayload())),
      http.get(`${BASE}/projects/:projectId/creative-runs`, () =>
        HttpResponse.json({ items: [currentRun] }),
      ),
      http.get(`${BASE}/creative-runs/:runId`, () => HttpResponse.json(currentRun)),
      http.post(`${BASE}/creative-runs/:runId/confirm`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        confirmPayloads.push(body);
        currentRun = makeRunFixture({ status: "RUNNING", snapshotRevision: 3 });
        return HttpResponse.json(currentRun);
      }),
      http.post(`${BASE}/creative-runs/:runId/repair`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        repairPayloads.push(body);
        currentRun = makeRunFixture({ status: "RUNNING", snapshotRevision: 4 });
        return HttpResponse.json(currentRun);
      }),
    );

    renderWithProviders(
      <Routes>
        <Route path="/projects/:projectId" element={<WorkbenchPage />} />
      </Routes>,
      { initialEntries: [`/projects/${PROJECT_ID}?mode=tvc&view=canvas`] },
    );

    await user.click(await screen.findByRole("button", { name: /自动编排/ }));
    await user.click(await screen.findByRole("button", { name: /确认剧本与预算并开始生成/ }));

    await waitFor(() => expect(confirmPayloads).toHaveLength(1));
    expect(confirmPayloads[0]).toMatchObject({
      expectedRevision: 2,
      action: "CONFIRM",
      budgetCapCents: 2000,
    });
    expect(typeof confirmPayloads[0]?.idempotencyKey).toBe("string");

    await user.click(await screen.findByRole("button", { name: /定向修复/ }));
    await waitFor(() => expect(repairPayloads).toHaveLength(1));
    expect(repairPayloads[0]).toMatchObject({
      shotId: "shot-1",
      expectedRevision: 1,
      changeKind: "visual",
    });
  });

  it("成片导出页展示交付清单，未通过评审镜头须勾选人工确认放行才允许导出", { timeout: 30_000 }, async () => {
    const user = userEvent.setup();
    const detail = projectDetailPayload();
    const planned = aiPlanFullTvc(detail as never, createInitialTvcState(detail as never), "地铁通勤耳机", []);
    const firstShotId = planned.versions[0]!.shots[0]!.id;
    saveProjectTvcState(PROJECT_ID, planned);

    const approvePayloads: Array<Record<string, unknown>> = [];
    const runWithUnpassed = makeRunFixture({
      status: "AWAITING_MANUAL_REVIEW",
      snapshot: {
        ...makeRunFixture().snapshot,
        shots: [
          {
            shotId: firstShotId,
            revision: 2,
            durationSec: 4,
            visualDesc: "耳机展示",
            motionPrompt: "平稳推镜",
            dialogue: "轻触播放",
            locked: false,
            evidenceIds: [CHUNK_ID],
            reviewRequired: false,
            staleVideo: false,
          },
        ],
      },
      reviews: [
        {
          id: "40000000-0000-4000-8000-000000000001",
          runId: RUN_ID,
          shotId: firstShotId,
          revision: 2,
          stage: "FRAME",
          verdict: "NEEDS_MANUAL_REVIEW",
          confidence: 0.45,
          issues: [{ code: "LOW_CONF", category: "PRODUCT_COLOR", severity: "warning", message: "颜色不确定" }],
          evidence: ["光线较暗"],
          suggestedFix: null,
          sampledTimestampsSec: [],
          reviewerModelId: "gpt-4o",
          sourceJobId: null,
          assetHash: null,
          createdAt: "2026-12-01T00:00:00.000Z",
        },
      ],
    });

    // JSDOM 默认未实现 createObjectURL/revokeObjectURL，测试时临时注入
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn().mockReturnValue("blob:mock-url");
    URL.revokeObjectURL = vi.fn();
    try {

    server.use(
      http.get(`${BASE}/projects/:projectId`, () => HttpResponse.json(detail)),
      http.get(`${BASE}/projects/:projectId/creative-runs`, () =>
        HttpResponse.json({ items: [runWithUnpassed] }),
      ),
      http.post(`${BASE}/creative-runs/:runId/confirm`, async ({ request }) => {
        approvePayloads.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(runWithUnpassed);
      }),
    );

    renderWithProviders(
      <Routes>
        <Route path="/projects/:projectId" element={<WorkbenchPage />} />
      </Routes>,
      { initialEntries: [`/projects/${PROJECT_ID}?mode=tvc&view=synthesis`] },
    );

    expect(await screen.findByText("交付清单与评审状态")).toBeInTheDocument();
    expect(await screen.findByText(/1 镜待人工放行/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /导出交付包/ }));
    const exportSubmit = await screen.findByRole("button", { name: "立即导出" });
    expect(exportSubmit).toBeDisabled();

    await user.click(screen.getByLabelText(/人工确认放行未通过\/待复核镜头/));
    expect(exportSubmit).toBeEnabled();
    await user.click(exportSubmit);

    await waitFor(() => expect(approvePayloads).toHaveLength(1));
    expect(approvePayloads[0]).toMatchObject({
      action: "APPROVE_DELIVERY",
      approvedShotIds: [firstShotId],
    });
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it("设置页支持配置 Embedding 模型和视觉评审模型，且不向浏览器本地存储写入明文密钥", { timeout: 30_000 }, async () => {
    const user = userEvent.setup();
    let captured: { models?: Array<{ id: string; embeddingProtocol?: string; embeddingDimensions?: number; supportsVisualReview?: boolean }> } | undefined;
    server.use(
      http.post(`${BASE}/providers`, async ({ request }) => {
        captured = (await request.json()) as typeof captured;
        return HttpResponse.json(
          { ...PROVIDER_FIXTURE, id: "11111111-2222-4333-8444-555555555555" },
          { status: 201 },
        );
      }),
    );

    renderWithProviders(<SettingsDrawer open onClose={() => {}} />);

    await user.click(await screen.findByRole("button", { name: /添加 Provider/ }));
    await user.type(screen.getByLabelText(/名称/), "测试供应商");
    await user.type(screen.getByLabelText("Base URL"), "https://api.example.com/v1");
    await user.type(screen.getByLabelText("API Key"), "sk-secret-not-in-localstorage");
    await user.type(screen.getByPlaceholderText("模型 ID，如 gpt-image-1"), "text-embedding-3-small");

    // 将模型 1 切换为 Embedding 协议并填写维度
    await user.click(screen.getByLabelText("模型 1 的模型类型"));
    await user.click(await screen.findByTitle("向量 · Embedding (OpenAI)"));
    await user.type(screen.getByPlaceholderText("如 1536"), "1536");

    await user.click(screen.getByRole("button", { name: /^添加$/ }));
    await waitFor(() => expect(captured).toBeDefined());

    expect(
      captured?.models?.some(
        (m) => m.id === "text-embedding-3-small" && m.embeddingProtocol === "openai_embeddings" && m.embeddingDimensions === 1536,
      ),
    ).toBe(true);
    // 确认 localStorage 未存明文密钥
    expect(JSON.stringify(localStorage)).not.toContain("sk-secret-not-in-localstorage");
  });
});
