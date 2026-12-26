import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation, useParams } from "react-router";
import { afterEach, expect, it } from "vitest";
import { renderWithProviders } from "../../test/render";
import { PROJECT_FIXTURE } from "../../test/msw/fixtures";
import { AdsPage } from "./AdsPage";

afterEach(() => localStorage.removeItem("yingce:models:v1"));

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

it("顶栏不再显示独立视频制作，分析与推荐切换时保留商品项目与平台", async () => {
  const user = userEvent.setup();
  const project = "?project=" + PROJECT_FIXTURE.id;
  openAds("/ads/analysis" + project);
  expect(screen.queryByRole("link", { name: "视频制作" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "小红书" }));
  const recLink = screen.getByRole("link", { name: "投放推荐" });
  expect(recLink).toHaveAttribute("href", "/ads/recommendation" + project);
  await user.click(recLink);
  expect(screen.getByRole("button", { name: "小红书" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("heading", { name: "小红书 · 笔记收藏" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /回工作台生成下一版视频/ })).toHaveAttribute(
    "href",
    `/projects/${PROJECT_FIXTURE.id}?mode=tvc&view=shots`,
  );
});

it("访问旧 /ads/video 路由时自动重定向到项目 TVC 工作台", () => {
  openAds("/ads/video?project=" + PROJECT_FIXTURE.id);
  expect(screen.getByText(`项目工作台 ${PROJECT_FIXTURE.id}?mode=tvc`)).toBeInTheDocument();
});

it("自定义视觉分析模型在重新打开页面时仍可选择和删除", async () => {
  const user = userEvent.setup();
  const view = openAds("/ads/analysis");
  await user.click(screen.getByRole("button", { name: "添加视觉理解模型" }));
  await user.type(screen.getByPlaceholderText("输入服务商名称"), "测试平台");
  await user.type(screen.getByPlaceholderText("输入模型 ID"), "demo-vision");
  await user.click(screen.getByRole("button", { name: "保存并选择" }));
  expect(await screen.findByText("测试平台 / demo-vision")).toBeInTheDocument();
  view.unmount();
  openAds("/ads/analysis");
  expect(await screen.findByText("测试平台 / demo-vision")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "移除视觉理解自定义模型" }));
  expect(screen.queryByText("测试平台 / demo-vision")).not.toBeInTheDocument();
});
