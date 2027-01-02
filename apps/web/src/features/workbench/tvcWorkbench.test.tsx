import { MODEL_SPEC_DEFAULTS } from "@ecomgen/contracts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router";
import { afterEach, describe, expect, it } from "vitest";

import {
  OUTPUT_B_FIXTURE,
  OUTPUT_FIXTURE,
  PROJECT_ID,
  PLAN_JOB_FIXTURE,
  STORYBOARD_FIXTURE,
  STORYBOARD_ITEM_B_FIXTURE,
  STORYBOARD_ITEM_FIXTURE,
  projectDetailPayload,
} from "../../test/msw/fixtures";
import { BASE, PROVIDER_FIXTURE } from "../../test/msw/handlers";
import { server } from "../../test/msw/server";
import { renderWithProviders } from "../../test/render";
import { WorkbenchPage } from "./WorkbenchPage";
import { aiPlanFullTvc, buildTvcSrt, createInitialTvcState } from "./tvcStore";

const MODEL_FIXTURE = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "阿岚",
  spec: { ...MODEL_SPEC_DEFAULTS, gender: "FEMALE" as const, heritage: "EAST_ASIAN" as const },
  notes: "",
  hasReferenceFace: true,
  referenceFaceUrl: "https://files.local/alan-face.png",
  selectedPortrait: {
    id: "portrait-1",
    url: "https://files.local/alan-portrait.png",
  },
  portraitCount: 1,
  createdAt: "2026-08-01T00:00:00.000Z",
  updatedAt: "2026-08-01T00:00:00.000Z",
};

afterEach(() => {
  localStorage.clear();
});

function renderTvcWorkbench(query = "?mode=kv&view=setup") {
  const requests: unknown[] = [];
  server.use(
    http.get(`${BASE}/providers`, () => HttpResponse.json({
      items: [{ ...PROVIDER_FIXTURE, models: [
        ...PROVIDER_FIXTURE.models,
        { ...PROVIDER_FIXTURE.models[0], id: "script-test" },
        { ...PROVIDER_FIXTURE.models[1], id: "image-test" },
        { ...PROVIDER_FIXTURE.models[0], id: "video-test", videoProtocol: "ark" },
      ] }], nextCursor: null,
    })),
    http.post(`${BASE}/projects/:projectId/canvas-jobs`, async ({ request }) => {
      const body = await request.json() as { kind: string };
      requests.push(body);
      return HttpResponse.json({ ...PLAN_JOB_FIXTURE, type: "CANVAS", id: body.kind + "-job", status: "SUCCEEDED" });
    }),
    http.get(`${BASE}/canvas-jobs/:jobId/script`, () => HttpResponse.json({
      summary: "雨后通勤", shots: [
        { visual: "雨后街道", motion: "缓慢推镜", dialogue: "出发", seconds: 15 },
        { visual: "窗边", motion: "向左摇镜", dialogue: "", seconds: 15 },
      ],
    })),
    http.get(`${BASE}/models`, () =>
      HttpResponse.json({ items: [MODEL_FIXTURE], nextCursor: null }),
    ),
    http.get(`${BASE}/projects/:projectId`, () =>
      HttpResponse.json(
        projectDetailPayload({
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
    { initialEntries: [`/projects/${PROJECT_ID}${query}`] },
  );
  return requests;
}

describe("工作台 · 视频画布与自由节点流", () => {
  it("在当前项目内进入广告投放并返回画布，保留项目素材", async () => {
    const user = userEvent.setup();
    renderTvcWorkbench("?mode=tvc&view=canvas");
    await user.click(await screen.findByRole("link", { name: "当前项目广告投放" }));
    await user.click(await screen.findByRole("button", { name: "新建计划" }));
    await user.click(await screen.findByRole("button", { name: "投放计划" }));
    expect(await screen.findByRole("checkbox", { name: "成图 1" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "关闭" }));
    await user.click(screen.getByRole("button", { name: /专业画布/ }));
    expect(await screen.findByLabelText("视频生成节点画布")).toBeInTheDocument();
  });

  it("切入 TVC 模式默认打开广告策划并支持一键切入专业画布，在空白画布用模板生成节点流并传递分镜", async () => {
    const user = userEvent.setup();
    const requests = renderTvcWorkbench("?mode=kv&view=setup");

    expect(await screen.findByRole("button", { name: "电商套图" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "收起配置面板" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "视频生成" }));

    // 默认进入第 1 步「广告策划」且隐藏电商套图左侧配置栏
    expect(await screen.findByLabelText("广告策划工作台")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "收起配置面板" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("项目名称")).not.toBeInTheDocument();

    // 从顶栏一键切入「专业画布」
    await user.click(screen.getByRole("button", { name: /专业画布/ }));
    const canvas = await screen.findByLabelText("视频生成节点画布");
    expect(canvas).toBeInTheDocument();

    // 新建项目默认是完全空白的节点画布
    expect(screen.getByRole("heading", { name: "空白创作画布" })).toBeInTheDocument();
    expect(screen.getByText("0 节点 · 0 连线")).toBeInTheDocument();
    expect(canvas.querySelectorAll("[data-node='true']")).toHaveLength(0);

    // 点击模板一键搭建整条 TVC 节点流
    await user.click(screen.getByLabelText("导演模型"));
    await user.click(await screen.findByTitle("OpenAI 官方 / script-test"));
    await user.click(screen.getByRole("button", { name: "模板" }));
    await user.click(screen.getByRole("button", { name: /轻喜剧反转 · 30s/ }));
    expect(await screen.findByText("镜头 1 · 文生图")).toBeInTheDocument();
    expect(screen.getByText("镜头 1 · 图生视频")).toBeInTheDocument();
    expect(screen.getAllByText(/雨后通勤/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/开场勾子/)).not.toBeInTheDocument();
    expect(screen.queryByText(/首尾帧/)).not.toBeInTheDocument();
    await user.click(screen.getByLabelText("镜头 1 · 文生图 文生图模型"));
    await user.click(await screen.findByTitle("OpenAI 官方 / image-test"));
    await user.click(screen.getByLabelText("运行镜头 1 · 文生图"));
    await screen.findByRole("img", { name: "镜头 1 · 文生图" });
    await user.click(screen.getByLabelText("运行镜头 1 · 图生视频"));
    await waitFor(() => expect(requests).toMatchObject([
      { kind: "script", modelId: "script-test" },
      { kind: "image", modelId: "image-test", prompt: "雨后街道" },
      { kind: "video", modelId: "video-test", prompt: "缓慢推镜", source: { kind: "canvas", id: "image-job" } },
    ]));
  });

  it("文字改写、图片批量选片与视频首帧使用最新直接引用，断线后支持文生视频", async () => {
    const user = userEvent.setup();
    const requests = renderTvcWorkbench("?mode=tvc&view=canvas");
    server.use(
      http.get(`${BASE}/canvas-jobs/:jobId/text`, () => HttpResponse.json({ text: "雨后街道" })),
      http.post(`${BASE}/projects/:projectId/canvas-jobs`, async ({ request }) => {
        const body = await request.json() as { kind: string };
        requests.push(body);
        return HttpResponse.json({ ...PLAN_JOB_FIXTURE, type: "CANVAS", id: body.kind + "-" + requests.length, status: "SUCCEEDED" });
      }),
    );
    await user.click(await screen.findByRole("button", { name: "文字" }));
    await user.type(screen.getByLabelText("文字 1内容"), "雨天");
    await user.click(screen.getByLabelText("从文字 1拖出连线"));
    await user.click(screen.getByRole("menuitem", { name: "文字生成" }));
    await user.type(screen.getByLabelText("改写要求"), "改成场景描述");
    await user.click(screen.getByLabelText("运行文字 2"));
    await screen.findByDisplayValue("雨后街道");
    await user.click(screen.getByLabelText("从文字 2拖出连线"));
    await user.click(screen.getByRole("menuitem", { name: "图片生成" }));
    await user.selectOptions(screen.getByLabelText("生成张数"), "2");
    await user.click(screen.getByLabelText("运行镜头 1 · 文生图"));
    await user.click(await screen.findByLabelText("选择第2张"));
    await user.click(screen.getByLabelText("从镜头 1 · 文生图拖出连线"));
    await user.click(screen.getByRole("menuitem", { name: "视频生成" }));
    await user.type(screen.getByLabelText("镜头 1 · 图生视频内容"), "推镜");
    await user.selectOptions(screen.getByLabelText("视频时长"), "8");
    await user.click(screen.getByLabelText("运行镜头 1 · 图生视频"));
    await screen.findByText("编辑提示词", { selector: "video + button" });
    await user.click(screen.getByText("编辑提示词", { selector: "video + button" }));
    await user.click(screen.getByLabelText("移除首帧"));
    await user.click(screen.getByLabelText("运行镜头 1 · 图生视频"));
    await waitFor(() => expect(requests).toHaveLength(5));
    expect(requests).toMatchObject([
      { kind: "text", prompt: "雨天\n改写要求：改成场景描述" },
      { kind: "image", prompt: "雨后街道" },
      { kind: "image", prompt: "雨后街道" },
      { kind: "video", duration: 8, prompt: "推镜", source: { kind: "canvas", id: "image-3" } },
      { kind: "video", prompt: "推镜" },
    ]);
    expect(requests[4]).not.toHaveProperty("source");
  }, 20000);

  it("图片接文字时按看图提问提交原问题和图片引用", async () => {
    const user = userEvent.setup();
    const requests = renderTvcWorkbench("?mode=tvc&view=canvas");
    server.use(http.get(`${BASE}/canvas-jobs/:jobId/text`, () => HttpResponse.json({ text: "白色背心" })));
    await user.click(await screen.findByRole("button", { name: "素材" }));
    await user.click(screen.getByText("项目成图 1"));
    await user.click(screen.getByLabelText("从项目成图 1拖出连线"));
    await user.click(screen.getByRole("menuitem", { name: "文字生成" }));
    await user.type(screen.getByLabelText("看图提问"), "图片里的人穿了什么？");
    await user.click(screen.getByLabelText("运行文字 1"));
    await screen.findByDisplayValue("白色背心");
    expect(requests).toMatchObject([{
      kind: "text", prompt: "图片里的人穿了什么？",
      references: [{ kind: "output", id: OUTPUT_FIXTURE.id }],
    }]);
  });

  it("视频按连接顺序发送两张图片，交换首尾帧后重新生成", async () => {
    const user = userEvent.setup();
    const requests = renderTvcWorkbench("?mode=tvc&view=canvas");
    await user.click(await screen.findByRole("button", { name: "视频" }));
    await user.click(screen.getByTitle("选择首帧"));
    await user.click(screen.getByText("项目成图 1"));
    await user.click(screen.getByTitle("选择尾帧"));
    await user.click(screen.getByText("项目成图 2"));
    await user.click(screen.getByLabelText("运行镜头 1 · 图生视频"));
    await user.click(await screen.findByText("编辑提示词", { selector: "video + button" }));
    await user.click(screen.getByTitle("交换首尾帧"));
    await user.click(screen.getByLabelText("运行镜头 1 · 图生视频"));
    await waitFor(() => expect(requests).toHaveLength(2));
    const first = { kind: "output", id: OUTPUT_FIXTURE.id };
    const last = { kind: "output", id: OUTPUT_B_FIXTURE.id };
    expect(requests).toMatchObject([
      { kind: "video", source: first, lastFrame: last },
      { kind: "video", source: last, lastFrame: first },
    ]);
  });

  it("Agent 仅追加节点和连线，保留画布原文", async () => {
    const user = userEvent.setup();
    const requests = renderTvcWorkbench("?mode=tvc&view=canvas");
    server.use(http.get(`${BASE}/canvas-jobs/:jobId/text`, () => HttpResponse.json({
      text: "短片", nodes: [
        { kind: "prompt", prompt: "山谷", inputs: [] },
        { kind: "text2img", prompt: "清晨", inputs: [0] },
        { kind: "img2vid", prompt: "升起", inputs: [1], durationSec: 6 },
        { kind: "audio", prompt: "", inputs: [0] },
      ],
    })));
    await user.click(await screen.findByRole("button", { name: "文字" }));
    await user.type(screen.getByLabelText("文字 1内容"), "原文");
    await user.type(screen.getByLabelText("Agent 需求"), "做一条山谷短片");
    await user.click(screen.getByLabelText("Agent 编排"));
    await screen.findByText("5 节点 · 3 连线");
    expect(screen.getByDisplayValue("原文")).toBeInTheDocument();
    expect(screen.getByLabelText("视频时长")).toHaveValue("6");
    expect(requests).toMatchObject([{ kind: "text", plan: true }]);
  });

  it("在空白画布上可自由新增文生图/图生视频节点、拖拽移动、切换模型并快捷接链", async () => {
    const user = userEvent.setup();
    renderTvcWorkbench("?mode=tvc&view=canvas");

    const canvas = await screen.findByLabelText("视频生成节点画布");
    expect(screen.getByText("0 节点 · 0 连线")).toBeInTheDocument();

    // 1. 从左侧新增节点菜单添加「文生图节点」
    await user.click(screen.getByRole("button", { name: "新增节点" }));
    await user.click(screen.getByRole("menuitem", { name: "图片" }));
    expect(await screen.findByRole("heading", { name: "镜头 1 · 文生图" })).toBeInTheDocument();

    // 2. 自由拖拽该节点改变画布坐标
    const t2iNode = canvas.querySelector<HTMLElement>("[data-category='text2img']")!;
    expect(t2iNode).toBeTruthy();
    const initialLeft = parseInt(t2iNode.style.left, 10);
    const initialTop = parseInt(t2iNode.style.top, 10);

    fireEvent(t2iNode, new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 120, clientY: 120 }));
    fireEvent(window, new MouseEvent("pointermove", { bubbles: true, clientX: 280, clientY: 220 }));
    fireEvent(window, new MouseEvent("pointerup", { bubbles: true, clientX: 280, clientY: 220 }));

    await waitFor(() => {
      expect(parseInt(t2iNode.style.left, 10)).toBeGreaterThan(initialLeft);
      expect(parseInt(t2iNode.style.top, 10)).toBeGreaterThan(initialTop);
    });

    // 3. 切换该节点的文生图模型
    await user.click(screen.getByLabelText("镜头 1 · 文生图 文生图模型"));
    const seedreamOpts = await screen.findAllByTitle("OpenAI 官方 / image-test");
    await user.click(seedreamOpts[seedreamOpts.length - 1]!);

    // 4. 点击节点底部「+ 接图生视频」派生并自动连线图生视频节点，并切换其模型
    await user.click(screen.getByLabelText("从镜头 1 · 文生图拖出连线"));
    await user.click(screen.getByRole("menuitem", { name: "视频生成" }));
    expect(await screen.findByRole("heading", { name: "镜头 1 · 图生视频" })).toBeInTheDocument();
    expect(screen.getByText("2 节点 · 1 连线")).toBeInTheDocument();

    await user.click(screen.getByLabelText("镜头 1 · 图生视频 图生视频模型"));
    const wanOpts = await screen.findAllByTitle("OpenAI 官方 / video-test");
    await user.click(wanOpts[wanOpts.length - 1]!);

    // 5. 清空画布可一键回到纯空白状态
    await user.click(screen.getByRole("button", { name: "清空画布" }));
    await user.click(screen.getByRole("button", { name: "确认清空" }));
    expect(await screen.findByRole("heading", { name: "空白创作画布" })).toBeInTheDocument();
    expect(screen.getByText("0 节点 · 0 连线")).toBeInTheDocument();
  });

  it("镜头与画面页支持空白态一键生成、台词违规拦截与 AI 合规改写，并流转至三轨成片", async () => {
    const user = userEvent.setup();
    renderTvcWorkbench("?mode=tvc&view=shots");

    expect(await screen.findByRole("heading", { name: "当前画布还没有镜头" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /套用四镜头模板/ }));

    const dialogueInput = await screen.findByLabelText("镜头 1 台词");
    await user.clear(dialogueInput);
    await user.type(dialogueInput, "这款耳机达到医用级标准");

    expect(await screen.findByText(/1 项违规拦截/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /AI 一键合规改写/ }));
    await waitFor(() => expect(screen.queryByText(/1 项违规拦截/)).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: /下一步：成片与导出/ }));
    expect(await screen.findByRole("heading", { name: /成片预览与三轨时间轴/ })).toBeInTheDocument();
    expect(screen.getByText("画面轨")).toBeInTheDocument();
    expect(screen.getByText("配音字幕")).toBeInTheDocument();
    expect(screen.getByText("音效配乐")).toBeInTheDocument();
  });

  it("SRT 字幕导出带说话人标识并连续累计时间戳", () => {
    const payload = projectDetailPayload({
      items: [STORYBOARD_ITEM_FIXTURE],
      outputs: [OUTPUT_FIXTURE],
    });
    const initial = createInitialTvcState(payload as never);
    expect(initial.graphNodes).toHaveLength(0);
    expect(initial.versions[0]!.shots).toHaveLength(0);

    const planned = aiPlanFullTvc(payload as never, initial, "30秒都市通勤剧情", []);
    const srt = buildTvcSrt(planned.versions[0]!);
    expect(srt).toContain("00:00:00,000 -->");
    expect(srt).toContain("[主角]");
  });
});
