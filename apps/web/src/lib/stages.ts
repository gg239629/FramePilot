import type { ProjectDetail } from "../api/adapters/projectDetail";

export const VIEWS = ["setup", "storyboard", "results"] as const;

export type WorkbenchView = (typeof VIEWS)[number];

export const TVC_FLOW_VIEWS = ["brief", "shots", "synthesis"] as const;

export type TvcFlowView = (typeof TVC_FLOW_VIEWS)[number];

export const TVC_VIEWS = ["brief", "shots", "synthesis", "canvas"] as const;

export type TvcWorkbenchView = (typeof TVC_VIEWS)[number];

export type WorkbenchMode = "kv" | "tvc";

export const VIEW_META: Record<WorkbenchView, { label: string; index: number }> = {
  setup: { label: "配置", index: 0 },
  storyboard: { label: "分镜", index: 1 },
  results: { label: "结果", index: 2 },
};

export const TVC_VIEW_META: Record<TvcWorkbenchView, { label: string; index: number }> = {
  brief: { label: "广告策划", index: 0 },
  shots: { label: "分镜与变体", index: 1 },
  synthesis: { label: "成片与投放", index: 2 },
  canvas: { label: "专业画布", index: 3 },
};

export interface TvcStageProgress {
  briefReady?: boolean;
  canvasReady?: boolean;
  shotsReady?: boolean;
  synthesisReady?: boolean;
}

export function isView(value: string | null | undefined): value is WorkbenchView {
  return typeof value === "string" && (VIEWS as readonly string[]).includes(value);
}

export function isTvcView(value: string | null | undefined): value is TvcWorkbenchView {
  return typeof value === "string" && (TVC_VIEWS as readonly string[]).includes(value);
}

export function parseView(value: string | null | undefined, fallback: WorkbenchView): WorkbenchView {
  if (isView(value)) return value;
  if (value === "assets" || value === "plan") return "setup";
  if (value === "generate" || value === "review" || value === "export") return "results";
  return fallback;
}

export function parseTvcView(
  value: string | null | undefined,
  fallback: TvcWorkbenchView = "brief",
): TvcWorkbenchView {
  if (isTvcView(value)) return value;
  if (value === "shotlist") return "brief";
  if (value === "script" || value === "keyframes") return "shots";
  if (value === "video") return "synthesis";
  return fallback;
}

export function deriveView(detail: ProjectDetail): WorkbenchView {
  const generating = detail.jobs.some(
    (job) => job.type === "GENERATE" && (job.status === "QUEUED" || job.status === "RUNNING"),
  );
  if (detail.outputs.length > 0 || generating) return "results";
  if (detail.storyboard !== null || detail.items.length > 0) return "storyboard";
  return "setup";
}

export function completedViews(detail: ProjectDetail): ReadonlySet<WorkbenchView> {
  const done = new Set<WorkbenchView>();
  if (detail.assets.length > 0) done.add("setup");
  if (detail.storyboard !== null || detail.items.length > 0) done.add("storyboard");
  if (detail.outputs.length > 0) done.add("results");
  return done;
}

export function completedTvcViews(progress?: TvcStageProgress): ReadonlySet<TvcWorkbenchView> {
  const done = new Set<TvcWorkbenchView>();
  if (progress?.briefReady) done.add("brief");
  if (progress?.canvasReady) done.add("canvas");
  if (progress?.shotsReady) done.add("shots");
  if (progress?.synthesisReady) done.add("synthesis");
  return done;
}
