import { describe, expect, it } from "vitest";

import {
  TVC_FLOW_VIEWS,
  TVC_VIEWS,
  TVC_VIEW_META,
  completedTvcViews,
  isTvcView,
  parseTvcView,
} from "./stages";

describe("stages TVC 3-step ad flow routing", () => {
  it("exposes brief -> shots -> synthesis as the 3-step flow and keeps canvas in TVC_VIEWS", () => {
    expect(TVC_FLOW_VIEWS).toEqual(["brief", "shots", "synthesis"]);
    expect(TVC_VIEWS).toEqual(["brief", "shots", "synthesis", "canvas"]);
    expect(TVC_VIEW_META.brief).toEqual({ label: "广告策划", index: 0 });
    expect(TVC_VIEW_META.shots).toEqual({ label: "分镜与变体", index: 1 });
    expect(TVC_VIEW_META.synthesis).toEqual({ label: "成片与投放", index: 2 });
    expect(TVC_VIEW_META.canvas.label).toBe("专业画布");
  });

  it("defaults parseTvcView to brief while preserving canvas deep links and legacy aliases", () => {
    expect(parseTvcView(undefined)).toBe("brief");
    expect(parseTvcView(null)).toBe("brief");
    expect(parseTvcView("unknown")).toBe("brief");
    expect(parseTvcView("canvas")).toBe("canvas");
    expect(parseTvcView("brief")).toBe("brief");
    expect(parseTvcView("shotlist")).toBe("brief");
    expect(parseTvcView("script")).toBe("shots");
    expect(parseTvcView("keyframes")).toBe("shots");
    expect(parseTvcView("video")).toBe("synthesis");
    expect(isTvcView("brief")).toBe(true);
    expect(isTvcView("canvas")).toBe(true);
  });

  it("marks brief/shots/synthesis/canvas completion independently", () => {
    const done = completedTvcViews({
      briefReady: true,
      shotsReady: true,
      synthesisReady: false,
      canvasReady: true,
    });
    expect(done.has("brief")).toBe(true);
    expect(done.has("shots")).toBe(true);
    expect(done.has("synthesis")).toBe(false);
    expect(done.has("canvas")).toBe(true);
  });
});
