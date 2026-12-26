import { App } from "antd";
import { useEffect, useRef, useState } from "react";
import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { api, unwrap } from "../../api/client";
import type { components } from "../../api/schema";
import { API_BASE_URL } from "../../config/env";
import { errorText } from "../../lib/errorText";
import { modelOptions, parseModelKey, videoModelOptions, type ModelOptionSource } from "../../lib/modelOptions";
import { expandScript, inputsFor, isImageNode, imageReference, nodeInputs } from "./canvasGraph";
import {
  type ProjectTvcState, type TvcGraphNode,
  type TvcShot, type TvcVersion,
} from "./tvcStore";

type Input = components["schemas"]["CanvasJobInput"];
type Choice = { value: string; label: string };

export function canvasModels(providers: ModelOptionSource[], detail: ProjectDetail) {
  const script = modelOptions(providers, "reasoning");
  const image = modelOptions(providers, "image").filter((item) =>
    providers.some((p) => p.models.some((m) => p.id + "::" + m.id === item.value && m.imageApiKind !== "custom")));
  const video = videoModelOptions(providers);
  function pick(options: Choice[], key: string, fallback?: string) {
    // 已选模型被移除后要求重新选择，避免意外换用其他付费服务。
    if (key?.includes("::")) return options.find((item) => item.value === key)?.value;
    return options.find((item) => item.value === fallback)?.value ?? options[0]?.value;
  }
  return {
    script, image, video,
    scriptKey: (key: string) => pick(script, key, detail.reasoningProviderId + "::" + detail.reasoningModelId),
    imageKey: (key: string) => pick(image, key, detail.imageProviderId + "::" + detail.imageModelId),
    videoKey: (key: string) => pick(video, key),
  };
}

export function frameSource(shot: TvcShot): Input["source"] {
  const { sourceKind, sourceId } = shot.frame;
  if (!sourceId) return;
  if (sourceKind === "CANVAS") return { kind: "canvas", id: sourceId };
  if (sourceKind === "OUTPUT") return { kind: "output", id: sourceId };
  if (sourceKind === "ASSET") return { kind: "asset", id: sourceId };
}

export function videoSource(state: ProjectTvcState, detail: ProjectDetail, shot: TvcShot): Input["source"] {
  const node = state.graphNodes.find((item) => item.shotId === shot.id && item.kind === "img2vid");
  const image = node && inputsFor(state, node.id).find(isImageNode);
  if (!image) return frameSource(shot);
  const reference = imageReference(state, detail, image);
  if (!reference || reference.kind === "face" || reference.kind === "portrait") return;
  return { kind: reference.kind, id: reference.id };
}

export function updateCanvasShot(state: ProjectTvcState, shotId: string, patch: Partial<TvcShot>) {
  const versions = state.versions.map((version) => version.id === state.activeVersionId
    ? { ...version, shots: version.shots.map((shot) => shot.id === shotId ? { ...shot, ...patch } : shot) }
    : version);
  return { ...state, versions };
}

export type RunCanvas = (kind: Input["kind"], node: TvcGraphNode, model: string | undefined,
  shot?: TvcShot, source?: Input["source"], expand?: boolean) => Promise<boolean>;

export function useCanvasRunner(detail: ProjectDetail, state: ProjectTvcState, onChange: (value: ProjectTvcState) => void) {
  const { notification } = App.useApp();
  const [running, setRunning] = useState<string>();
  const current = useRef(state);
  current.current = state;
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => {
    request.current?.abort();
    request.current = null;
  }, [detail.id]);

  const commit = (next: ProjectTvcState) => {
    current.current = next;
    onChange(next);
  };
  const run: RunCanvas = async (kind, node, model, shot, source, expand = false) => {
    if (request.current) return false;
    if (!model) {
      notification.warning({ title: "请先在设置中添加并选择对应模型" });
      return false;
    }
    if (kind === "video" && !source) {
      notification.warning({ title: "请先连接已生成的图片，或选择项目原图及成图" });
      return false;
    }
    let inputs;
    try {
      inputs = nodeInputs(current.current, detail, node, shot);
    } catch (error) {
      notification.warning({ title: errorText(error) });
      return false;
    }
    const prompt = inputs.prompt.trim();
    if (!prompt) {
      notification.warning({ title: "请先填写创意描述或提示词" });
      return false;
    }
    const controller = new AbortController();
    request.current = controller;
    setRunning(node.id);
    const { signal } = controller;
    const versionId = current.current.activeVersionId;
    const { providerId, modelId } = parseModelKey(model);
    const input: Input = {
      kind, providerId, modelId, prompt, source,
      references: kind === "video" || source ? undefined : inputs.references, runId: crypto.randomUUID(),
      platform: current.current.brief.platform, ratio: current.current.brief.aspectRatio,
      duration: shot?.durationSec ?? current.current.brief.targetDurationSec,
    };
    const patch = (fields: Partial<TvcGraphNode>, shotPatch?: Partial<TvcShot>) => {
      const latest = current.current;
      if (latest.activeVersionId !== versionId || signal.aborted) return;
      const next = shot && shotPatch ? updateCanvasShot(latest, shot.id, shotPatch) : latest;
      commit({ ...next, graphNodes: next.graphNodes.map((item) => item.id === node.id ? { ...item, ...fields } : item) });
    };
    try {
      patch({ status: "RENDERING", progress: 0, error: undefined, model }, kind === "video" ? { videoStatus: "RENDERING" } : undefined);
      let job = await unwrap(api.POST("/projects/{projectId}/canvas-jobs", {
        params: { path: { projectId: detail.id } }, body: input, signal,
      }));
      const jobId = job.id;
      patch({ jobId });
      while (job.status === "RUNNING" || job.status === "QUEUED") {
        await new Promise((resolve) => window.setTimeout(resolve, 1500));
        job = await unwrap(api.GET("/jobs/{jobId}", { params: { path: { jobId } }, signal }));
        patch({ progress: job.progress }, kind === "video" ? { videoProgress: job.progress } : undefined);
      }
      if (job.status !== "SUCCEEDED") throw new Error(String(job.error?.message ?? "任务已取消"));
      if (signal.aborted || current.current.activeVersionId !== versionId) return false;
      if (kind === "script") {
        const script = await unwrap(api.GET("/canvas-jobs/{jobId}/script", { params: { path: { jobId } }, signal }));
        if (signal.aborted) return false;
        const completed = { ...node, jobId, model, script, status: "READY" as const, progress: 100, error: undefined };
        const next = {
          ...current.current,
          brief: { ...current.current.brief, directorPrompt: node.prompt, storySummary: script.summary },
          graphNodes: current.current.graphNodes.map((item) => item.id === node.id ? completed : item),
        };
        commit(expand ? expandScript(next, detail, completed) : next);
      } else {
        const url = API_BASE_URL + "/files/canvas/" + jobId;
        const fields = { status: "READY" as const, progress: 100, previewUrl: url };
        if (kind === "image" && node.kind === "material") {
          patch({ ...fields, reference: { kind: "canvas", id: jobId } });
        } else if (kind === "image" && shot) {
          patch(fields, {
            frame: { ...shot.frame, imageModel: model, sourceKind: "CANVAS", sourceId: jobId,
              localUrl: url, label: "画布生成", status: "READY" },
            videoUrl: undefined, videoStatus: "IDLE", videoProgress: 0,
          });
        } else {
          patch(fields, { videoStatus: "READY", videoUrl: url, videoModel: model, videoProgress: 100 });
        }
      }
      notification.success({ title: kind === "script" ? "剧本已生成，可展开分镜或连接下游节点" : "生成完成" });
      return true;
    } catch (error) {
      if (!signal.aborted) {
        const message = errorText(error);
        patch({ status: "IDLE", error: message }, kind === "video" ? { videoStatus: "FAILED" } : undefined);
        notification.error({ title: "节点生成失败", description: message });
      }
      return false;
    } finally {
      if (request.current === controller) {
        request.current = null;
        setRunning(undefined);
      }
    }
  };
  return { run, running, commit };
}

export function getShotNode(state: ProjectTvcState, version: TvcVersion, shot: TvcShot, kind: "text2img" | "img2vid"): TvcGraphNode {
  return state.graphNodes.find((node) => node.shotId === shot.id && node.kind === kind) ?? {
    id: version.id + "-" + shot.id + "-" + kind, kind, x: 0, y: 0, title: shot.sceneName, shotId: shot.id,
    prompt: kind === "text2img" ? shot.frame.prompt : shot.motionPrompt || shot.visualDesc,
    model: kind === "text2img" ? shot.frame.imageModel ?? "" : shot.videoModel, status: "IDLE",
  };
}
