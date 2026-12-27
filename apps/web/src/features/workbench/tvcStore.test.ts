import { afterEach, describe, expect, it } from "vitest";
import { projectDetailPayload } from "../../test/msw/fixtures";
import { ensureCanvasBranchIds, loadProjectTvcState, type ProjectTvcState } from "./tvcStore";
import { canConnect } from "./canvasGraph";

afterEach(() => {
  localStorage.clear();
});

describe("P0 TVC canvas legacy compatibility and branchId backfill", () => {
  it("loads legacy v3 localStorage state without branchId/revision and preserves all nodes and edges", () => {
    const detail = projectDetailPayload() as never;
    const projectId = (detail as { id: string }).id;
    const legacy: ProjectTvcState = {
      schemaVersion: 3,
      brief: {
        directorPrompt: "旧项目测试",
        platform: "抖音",
        targetDurationSec: 15,
        aspectRatio: "9:16",
        style: "都市剧情",
        storySummary: "旧摘要",
        visualStyleLock: "自然光",
        brandSlogan: "测试口号",
      },
      characters: [{ id: "char-1", name: "主角", wardrobe: "通勤", voiceProfile: "女声" }],
      activeVersionId: "cut-legacy",
      versions: [
        {
          id: "cut-legacy",
          name: "旧版本",
          showSafeZone: true,
          updatedAt: "2026-01-01T00:00:00.000Z",
          shots: [
            {
              id: "shot-legacy-1",
              durationSec: 5,
              sceneName: "场景1",
              cameraStyle: "中景 · 平稳推进",
              characterIds: ["char-1"],
              productFeatured: true,
              visualDesc: "旧画面",
              speaker: "主角",
              dialogue: "旧台词",
              subtitleOverlay: "",
              audioCue: "环境音",
              frame: { sourceKind: "NONE", label: "待生成", prompt: "旧画面", status: "EMPTY" },
              videoModel: "",
              videoStatus: "IDLE",
            },
          ],
        },
      ],
      graphNodes: [
        { id: "n-prod", kind: "material", materialRole: "product", title: "商品", x: 0, y: 0, prompt: "白色耳机", model: "", status: "READY" },
        { id: "n-prompt", kind: "prompt", title: "旧剧本", x: 100, y: 0, prompt: "通勤故事", model: "", status: "IDLE" },
        { id: "n-frame", kind: "text2img", title: "镜头1", x: 200, y: 0, shotId: "shot-legacy-1", prompt: "旧画面", model: "", status: "IDLE" },
      ],
      graphEdges: [
        { id: "e1", fromNodeId: "n-prod", toNodeId: "n-prompt" },
        { id: "e2", fromNodeId: "n-prompt", toNodeId: "n-frame" },
      ],
    };
    localStorage.setItem(`yingce:tvc-workbench:v3:${projectId}`, JSON.stringify(legacy));

    const loaded = loadProjectTvcState(detail);
    expect(loaded.graphNodes).toHaveLength(3);
    expect(loaded.graphEdges).toHaveLength(2);
    // 共享素材不强行绑定分支；剧本和下游镜头继承同一 branchId
    expect(loaded.graphNodes.find((n) => n.id === "n-prod")?.branchId).toBeUndefined();
    const promptBranch = loaded.graphNodes.find((n) => n.id === "n-prompt")?.branchId;
    expect(promptBranch).toBeTruthy();
    expect(loaded.graphNodes.find((n) => n.id === "n-frame")?.branchId).toBe(promptBranch);
    expect(loaded.versions[0]?.shots[0]?.revision).toBe(1);

    // 确认共享图校验拒绝环路
    const frameNode = loaded.graphNodes.find((n) => n.id === "n-frame")!;
    const promptNode = loaded.graphNodes.find((n) => n.id === "n-prompt")!;
    expect(canConnect(loaded, frameNode, promptNode)).toBe(false);
    expect(ensureCanvasBranchIds(loaded).graphNodes.find((n) => n.id === "n-frame")?.branchId).toBe(promptBranch);
  });
});
