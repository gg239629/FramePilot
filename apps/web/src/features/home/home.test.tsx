import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes, useLocation, useParams } from "react-router";
import { describe, expect, it } from "vitest";

import { ASSET_ID, OUTPUT_ID, OUTPUT_ID_B, PROJECT_FIXTURE } from "../../test/msw/fixtures";
import { BASE } from "../../test/msw/handlers";
import { server } from "../../test/msw/server";
import { renderWithProviders } from "../../test/render";
import { HomePage } from "./HomePage";

describe("首页 · 项目画廊", () => {
  it("切换外观时保留搜索条件与列表视图，并记住主题选择", async () => {
    const user = userEvent.setup();
    server.use(http.get(`${BASE}/projects`, () => HttpResponse.json({
      items: [PROJECT_FIXTURE, { ...PROJECT_FIXTURE, id: "second", name: "通勤杯", category: "家居" }],
      nextCursor: null,
    })));
    const previous = document.documentElement.dataset.theme;
    try {
      document.documentElement.dataset.theme = "light";
      renderWithProviders(<HomePage />);
      const search = await screen.findByRole("textbox", { name: "搜索项目或类目" });
      await user.type(search, "家居");
      await user.click(screen.getByRole("button", { name: "列表视图" }));
      await user.click(screen.getByRole("button", { name: "夜间模式" }));
      expect(document.documentElement).toHaveAttribute("data-theme", "dark");
      expect(localStorage.getItem("framepilot.theme")).toBe("dark");
      expect(screen.getByRole("button", { name: "列表视图" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByText("通勤杯")).toBeInTheDocument();
      expect(screen.queryByText(PROJECT_FIXTURE.name)).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "日间模式" }));
      expect(document.documentElement).toHaveAttribute("data-theme", "light");
      expect(localStorage.getItem("framepilot.theme")).toBe("light");
      await user.clear(search);
      expect(screen.getByText(PROJECT_FIXTURE.name)).toBeInTheDocument();
    } finally {
      localStorage.removeItem("framepilot.theme");
      if (previous) document.documentElement.dataset.theme = previous;
      else delete document.documentElement.dataset.theme;
    }
  });

  it("渲染品牌区、健康指示与设置入口", async () => {
    const user = userEvent.setup();
    renderWithProviders(<HomePage />);

    expect(screen.getByRole("heading", { name: "广告创意工作台" })).toBeInTheDocument();
    expect(screen.getByText(/上传一张商品图/)).toBeInTheDocument();
    const navigation = screen.getByRole("navigation", { name: "全局导航" });
    expect(Array.from(navigation.querySelectorAll("a"), link => link.getAttribute("href"))).toEqual([
      "/", "/ads/recommendation", "/library", "/suite-forge", "/patterns", "/models",
    ]);
    expect(await screen.findByText("项目画廊 · 暂无项目")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "已归档" })).toBeInTheDocument();
    expect(await screen.findByText("API 已连接")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "设置" }));
    expect(await screen.findByText("设置 · Provider")).toBeInTheDocument();
  });

  it("有项目时渲染画廊卡片与原图角标、套图数量", async () => {
    server.use(
      http.get(`${BASE}/projects`, () =>
        HttpResponse.json({
          items: [
            {
              ...PROJECT_FIXTURE,
              cover: {
                productAssetId: ASSET_ID,
                coverOutputId: OUTPUT_ID,
                previewOutputIds: [OUTPUT_ID_B],
                outputCount: 3,
              },
            },
          ],
          nextCursor: null,
        }),
      ),
    );
    renderWithProviders(<HomePage />);
    expect(await screen.findByRole("link", { name: /无线耳机 SPU/ })).toHaveAttribute("href", `/projects/${PROJECT_FIXTURE.id}`);
    expect(screen.queryByText("项目画廊 · 暂无项目")).not.toBeInTheDocument();
    // 卡片不展示平台与模式标签
    expect(screen.queryByText("国内平台")).not.toBeInTheDocument();
    expect(screen.queryByText("创意")).not.toBeInTheDocument();
    expect(screen.getByText("原图")).toBeInTheDocument();
    expect(screen.getByText("生成 3 张套图")).toBeInTheDocument();
  });

  it("可从卡片菜单归档项目", async () => {
    const user = userEvent.setup();
    let archived = false;
    server.use(
      http.get(`${BASE}/projects`, () => HttpResponse.json({ items: [{ ...PROJECT_FIXTURE, archivedAt: null }], nextCursor: null })),
      http.patch(`${BASE}/projects/:projectId`, async ({ request }) => {
        const body = (await request.json()) as { archived?: boolean };
        archived = body.archived === true;
        return HttpResponse.json({ ...PROJECT_FIXTURE, archivedAt: archived ? "2026-08-01T01:00:00.000Z" : null });
      }),
    );
    renderWithProviders(<HomePage />);
    await user.click(await screen.findByRole("button", { name: /项目操作：归档/ }));
    await user.click(await screen.findByText("归档项目"));
    await waitFor(() => expect(archived).toBe(true));
  });

  it("归档项目经用户确认后才永久删除", async () => {
    const user = userEvent.setup();
    let deleted = false;
    const archivedProject = { ...PROJECT_FIXTURE, archivedAt: "2026-08-01T01:00:00.000Z" };
    server.use(
      http.get(`${BASE}/projects`, ({ request }) => {
        const archived = new URL(request.url).searchParams.get("archived") === "true";
        return HttpResponse.json({ items: archived && !deleted ? [archivedProject] : [], nextCursor: null });
      }),
      http.delete(`${BASE}/projects/:projectId`, () => {
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderWithProviders(<HomePage />);

    await user.click(await screen.findByRole("button", { name: /已归档/ }));
    await user.click(await screen.findByRole("button", { name: "项目操作：恢复或删除" }));
    await user.click(await screen.findByText("删除项目"));
    expect((await screen.findAllByText("永久删除项目？")).length).toBeGreaterThan(0);
    expect(deleted).toBe(false);

    await user.click(screen.getByRole("button", { name: "永久删除" }));
    await waitFor(() => expect(deleted).toBe(true));
    await waitFor(() => expect(screen.queryByRole("link", { name: PROJECT_FIXTURE.name })).not.toBeInTheDocument());
  });
});

function ProjectRouteProbe() {
  const { projectId } = useParams();
  const { search } = useLocation();
  return <div>工作台占位 {projectId}{search}</div>;
}

describe("首页 · 一键创建", () => {
  it.each(["新建项目", "视频生成"])("点击%s后先命名，再创建项目", async (entry) => {
    const user = userEvent.setup();
    let captured: unknown;
    server.use(
      http.post(`${BASE}/projects`, async ({ request }) => {
        captured = await request.json();
        return HttpResponse.json({ ...PROJECT_FIXTURE, name: "未命名项目" }, { status: 201 });
      }),
    );

    renderWithProviders(
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/projects/:projectId" element={<ProjectRouteProbe />} />
      </Routes>,
    );

    await user.click(await screen.findByRole("button", { name: entry }));
    expect(captured).toBeUndefined();
    expect(screen.getByRole("button", { name: "创建项目" })).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "项目名称" }), "  通勤杯  ");
    await user.click(screen.getByRole("button", { name: "创建项目" }));

    await waitFor(() => {
      expect(captured).toMatchObject({
        name: "通勤杯",
        platformTargets: [],
        targetMarket: null,
        copyLanguage: null,
        defaultMode: "CREATIVE",
        reasoningModelId: "gpt-4o",
        imageModelId: "gpt-image-1",
      });
    });
    const target = entry === "视频生成" ? "?mode=tvc&view=canvas" : "?mode=kv&view=setup";
    expect(await screen.findByText(/工作台占位/)).toHaveTextContent(`${PROJECT_FIXTURE.id}${target}`);
  });

  it("无可用模型对时打开设置且不创建项目", async () => {
    const user = userEvent.setup();
    server.use(
      http.get(`${BASE}/providers`, () => HttpResponse.json({ items: [], nextCursor: null })),
    );
    let posted = false;
    server.use(
      http.post(`${BASE}/projects`, () => {
        posted = true;
        return HttpResponse.json(PROJECT_FIXTURE, { status: 201 });
      }),
    );

    renderWithProviders(<HomePage />);

    await user.click(await screen.findByRole("button", { name: /新建项目/ }));
    await user.type(screen.getByRole("textbox", { name: "项目名称" }), "通勤杯");
    await user.click(screen.getByRole("button", { name: "创建项目" }));

    expect(await screen.findByText("设置 · Provider")).toBeInTheDocument();
    expect(posted).toBe(false);
  });
});
