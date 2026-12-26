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
  it("切入 TVC 模式默认打开空白画布且隐藏左侧配置栏，支持一键用模板生成节点流并传递生成的分镜", async () => {
    const user = userEvent.setup();
    const requests = renderTvcWorkbench("?mode=kv&view=setup");

    expect(await screen.findByRole("button", { name: "电商套图" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "收起配置面板" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "视频生成" }));

    const canvas = await screen.findByLabelText("视频生成节点画布");
    expect(canvas).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "收起配置面板" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("项目名称")).not.toBeInTheDocument();

    // 新建项目默认是完全空白的节点画布
    expect(screen.getByRole("heading", { name: "空白创作画布" })).toBeInTheDocument();
    expect(screen.getByText("0 节点 · 0 连线")).toBeInTheDocument();
    expect(canvas.querySelectorAll("[data-node='true']")).toHaveLength(0);

    // 点击模板一键搭建整条 TVC 节点流
    await user.click(screen.getByLabelText("导演模型"));
    await user.click(await screen.findByTitle("OpenAI 官方 / script-test"));
    await user.click(screen.getByRole("button", { name: /轻喜剧反转 · 30s/ }));
    expect(await screen.findByText("镜头 1 · 文生图")).toBeInTheDocument();
    expect(screen.getByText("镜头 1 · 图生视频")).toBeInTheDocument();
    expect(screen.getAllByText(/雨后通勤/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/开场勾子/)).not.toBeInTheDocument();
    expect(screen.queryByText(/首尾帧/)).not.toBeInTheDocument();
    await user.click(screen.getByLabelText("镜头 1 · 文生图 文生图模型"));
    await user.click(await screen.findByTitle("OpenAI 官方 / image-test"));
    await user.click(screen.getByLabelText("运行镜头 1 · 文生图"));
    await waitFor(() => expect(screen.getByLabelText("运行镜头 1 · 文生图")).toBeEnabled());
    await user.click(screen.getByLabelText("运行镜头 1 · 图生视频"));
    await waitFor(() => expect(requests).toMatchObject([
      { kind: "script", modelId: "script-test" },
      { kind: "image", modelId: "image-test", prompt: "雨后街道" },
      { kind: "video", modelId: "video-test", prompt: "缓慢推镜", source: { kind: "canvas", id: "image-job" } },
    ]));
  });

  it("素材可连接多个分支，生成剧本不覆盖画布，展开分镜后生图继承上游素材", async () => {
    const user = userEvent.setup();
    const requests = renderTvcWorkbench("?mode=tvc&view=canvas");
    await user.click(await screen.findByRole("button", { name: /人物形象/ }));
    await user.click(screen.getByLabelText("运行人物形象"));
    await waitFor(() => expect(screen.getByLabelText("运行人物形象")).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "+ 接剧本" }));
    await user.click(screen.getByLabelText("快捷添加提示词"));
    await user.click(screen.getByLabelText("从人物形象拖出连线"));
    await user.click(screen.getByLabelText("连接到提示词 #2"));
    expect(screen.getByText("3 节点 · 2 连线")).toBeInTheDocument();
    await user.click(screen.getByLabelText("运行剧本 / 提示词"));
    await screen.findByRole("button", { name: "展开分镜" });
    expect(screen.getByText("3 节点 · 2 连线")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "展开分镜" }));
    await user.click(screen.getByLabelText("运行镜头 1 · 文生图"));
    await waitFor(() => expect(screen.getByLabelText("运行镜头 1 · 文生图")).toBeEnabled());
    const reference = { kind: "canvas", id: "image-job", role: "actor" };
    expect(requests).toMatchObject([
      { kind: "image" },
      { kind: "script", references: [reference] },
      { kind: "image", prompt: "雨后街道", references: [reference] },
    ]);
    await user.click(screen.getByText("提示词 #2"));
    await user.click(screen.getByLabelText("断开连线"));
    await user.click(screen.getByLabelText("运行提示词 #2"));
    await waitFor(() => expect(requests).toHaveLength(4));
    expect(requests[3]).not.toHaveProperty("references");
    expect(screen.getByLabelText("运行镜头 1 · 文生图")).toBeInTheDocument();
  });

  it("在空白画布上可自由新增文生图/图生视频节点、拖拽移动、切换模型并快捷接链", async () => {
    const user = userEvent.setup();
    renderTvcWorkbench("?mode=tvc&view=canvas");

    const canvas = await screen.findByLabelText("视频生成节点画布");
    expect(screen.getByText("0 节点 · 0 连线")).toBeInTheDocument();

    // 1. 从左侧新增节点菜单添加「文生图节点」
    await user.click(screen.getByRole("button", { name: "新增节点" }));
    await user.click(screen.getByRole("menuitem", { name: /文生图节点/ }));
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
    await user.click(screen.getByLabelText("检视器文生图模型"));
    const seedreamOpts = await screen.findAllByTitle("OpenAI 官方 / image-test");
    await user.click(seedreamOpts[seedreamOpts.length - 1]!);

    // 4. 点击节点底部「+ 接图生视频」派生并自动连线图生视频节点，并切换其模型
    await user.click(screen.getByRole("button", { name: "+ 接图生视频" }));
    expect(await screen.findByRole("heading", { name: "镜头 1 · 图生视频" })).toBeInTheDocument();
    expect(screen.getByText("2 节点 · 1 连线")).toBeInTheDocument();

    await user.click(screen.getByLabelText("检视器图生视频模型"));
    const wanOpts = await screen.findAllByTitle("OpenAI 官方 / video-test");
    await user.click(wanOpts[wanOpts.length - 1]!);

    // 5. 清空画布可一键回到纯空白状态
    await user.click(screen.getByRole("button", { name: "清空画布" }));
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
