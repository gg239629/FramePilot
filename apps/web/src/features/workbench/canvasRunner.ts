import { App } from "antd";
import { useEffect, useRef, useState } from "react";
import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { api, unwrap } from "../../api/client";
import type { components } from "../../api/schema";
import { API_BASE_URL } from "../../config/env";
import { errorText } from "../../lib/errorText";
import { modelOptions, parseModelKey, videoModelOptions, type ModelOptionSource } from "../../lib/modelOptions";
import { expandScript, inputsFor, imageReference, nodeInputs, videoFramesFor } from "./canvasGraph";
import { syncMasterBodyToLockedVariants } from "./adFlowEngine";
import {
  versionSpecs,
  type MaterialReference,
  type ProjectTvcState, type TvcAspectRatio, type TvcGraphNode,
  type TvcShot, type TvcVersion,
} from "./tvcStore";

type Input = components["schemas"]["CanvasJobInput"];
type Choice = { value: string; label: string };

export function canvasModels(providers: ModelOptionSource[], detail: ProjectDetail) {
  const script = modelOptions(providers, "reasoning");
  const vision = script.filter((option) => option.vision);
  const image = modelOptions(providers, "image").filter((item) =>
    providers.some((p) => p.models.some((m) => p.id + "::" + m.id === item.value && m.imageApiKind !== "custom")));
  const video = videoModelOptions(providers);
  function pick(options: Choice[], key: string, fallback?: string) {
    // 已选模型被移除后要求重新选择，避免意外换用其他付费服务。
    if (key?.includes("::")) return options.find((item) => item.value === key)?.value;
    return options.find((item) => item.value === fallback)?.value ?? options[0]?.value;
  }
  return {
    script, vision, image, video,
    scriptKey: (key: string) => pick(script, key, detail.reasoningProviderId + "::" + detail.reasoningModelId),
    visionKey: (key: string) => pick(vision, key, detail.reasoningProviderId + "::" + detail.reasoningModelId),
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

function videoSources(state: ProjectTvcState, detail: ProjectDetail, node: TvcGraphNode, shot?: TvcShot) {
  const frames = videoFramesFor(state, node.id);
  if (!frames.length) return { source: !node.free && shot ? frameSource(shot) : undefined };
  const [source, lastFrame] = frames.map((image, index) => {
    const reference = imageReference(state, detail, image);
    if (!reference || reference.kind === "face" || reference.kind === "portrait") {
      throw new Error("请先生成或选择" + (index ? "尾帧" : "首帧") + "图片");
    }
    return { kind: reference.kind, id: reference.id };
  });
  return { source, lastFrame };
}

export function findShotOwnerVersion(state: ProjectTvcState, shotId?: string): TvcVersion | undefined {
  if (!shotId) return state.versions.find((v) => v.id === state.activeVersionId) ?? state.versions[0];
  return state.versions.find((v) => v.shots.some((s) => s.id === shotId)) ?? state.versions.find((v) => v.id === state.activeVersionId);
}

export function updateCanvasShot(state: ProjectTvcState, shotId: string, patch: Partial<TvcShot>) {
  const owner = findShotOwnerVersion(state, shotId);
  if (!owner) return state;
  const versions = state.versions.map((version) =>
    version.id === owner.id
      ? {
          ...version,
          updatedAt: new Date().toISOString(),
          shots: version.shots.map((shot) => (shot.id === shotId ? { ...shot, ...patch } : shot)),
        }
      : version,
  );
  return syncMasterBodyToLockedVariants({ ...state, versions });
}

export async function submitBriefScriptJob(params: {
  projectId: string;
  modelKey: string;
  prompt: string;
  platform: string;
  ratio: TvcAspectRatio;
  duration: number;
  references?: MaterialReference[];
  signal?: AbortSignal;
}): Promise<{ jobId: string; script: components["schemas"]["CanvasScript"] }> {
  const { providerId, modelId } = parseModelKey(params.modelKey);
  const input: Input = {
    kind: "script",
    providerId,
    modelId,
    prompt: params.prompt,
    references: params.references?.length ? params.references.slice(0, 6) : undefined,
    runId: crypto.randomUUID(),
    platform: params.platform,
    ratio: params.ratio,
    duration: params.duration,
  };
  let job = await unwrap(
    api.POST("/projects/{projectId}/canvas-jobs", {
      params: { path: { projectId: params.projectId } },
      body: input,
      signal: params.signal,
    }),
  );
  const jobId = job.id;
  while (job.status === "RUNNING" || job.status === "QUEUED") {
    await new Promise((resolve) => window.setTimeout(resolve, 1500));
    job = await unwrap(api.GET("/jobs/{jobId}", { params: { path: { jobId } }, signal: params.signal }));
  }
  if (job.status !== "SUCCEEDED") {
    throw new Error(String(job.error?.message ?? "剧本生成任务未完成"));
  }
  const script = await unwrap(
    api.GET("/canvas-jobs/{jobId}/script", { params: { path: { jobId } }, signal: params.signal }),
  );
  return { jobId, script };
}

async function submitJob(projectId: string, body: Input, signal: AbortSignal, update?: (id: string, progress: number) => void) {
  let job = await unwrap(api.POST("/projects/{projectId}/canvas-jobs", {
    params: { path: { projectId } }, body, signal,
  }));
  const jobId = job.id;
  update?.(jobId, job.progress);
  while (job.status === "RUNNING" || job.status === "QUEUED") {
    await new Promise((resolve) => window.setTimeout(resolve, 1500));
    job = await unwrap(api.GET("/jobs/{jobId}", { params: { path: { jobId } }, signal }));
    update?.(jobId, job.progress);
  }
  if (job.status !== "SUCCEEDED") throw new Error(String(job.error?.message ?? "任务已取消"));
  return jobId;
}

function readText(jobId: string, signal: AbortSignal) {
  return unwrap(api.GET("/canvas-jobs/{jobId}/text", { params: { path: { jobId } }, signal }));
}

async function requestText(projectId: string, input: Input, signal: AbortSignal) {
  return readText(await submitJob(projectId, input, signal), signal);
}

export type RunCanvas = (kind: Input["kind"], node: TvcGraphNode, model: string | undefined,
  shot?: TvcShot, expand?: boolean) => Promise<boolean>;

export function useCanvasRunner(detail: ProjectDetail, state: ProjectTvcState, onChange: (value: ProjectTvcState) => void, videoModels: ReturnType<typeof videoModelOptions>) {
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
  const plan = async (prompt: string, model: string | undefined) => {
    if (request.current || !model || !prompt.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    setRunning("agent");
    const { signal } = controller;
    try {
      const input: Input = {
        ...parseModelKey(model), kind: "text", plan: true, prompt, runId: crypto.randomUUID(),
        platform: state.brief.platform, ratio: state.brief.aspectRatio, duration: state.brief.targetDurationSec,
      };
      const result = await requestText(detail.id, input, signal);
      return signal.aborted ? undefined : result;
    } catch (error) {
      if (!signal.aborted) notification.error({ title: "编排失败", description: errorText(error) });
    } finally {
      if (request.current === controller) {
        request.current = null;
        setRunning(undefined);
      }
    }
  };
  const run: RunCanvas = async (kind, node, model, shot, expand = false) => {
    if (request.current) return false;
    if (!model) {
      notification.warning({ title: "请先在设置中添加并选择对应模型" });
      return false;
    }
    let inputs;
    let frames;
    try {
      inputs = nodeInputs(current.current, detail, node, shot);
      frames = kind === "video" ? videoSources(current.current, detail, node, shot) : undefined;
    } catch (error) {
      notification.warning({ title: errorText(error) });
      return false;
    }
    const prompt = inputs.prompt.trim()
      || (frames?.lastFrame ? "从首帧自然过渡到尾帧，保持主体一致，动作连贯" : "")
      || (kind === "image" && inputs.references ? "保留参考图主体，优化画面细节" : "");
    if (kind === "text" && !inputs.references && !inputsFor(current.current, node.id).some((item) => item.kind === "prompt" && item.prompt.trim())) {
      notification.warning({ title: "请先填写上游文字" });
      return false;
    }
    if (!prompt || prompt.length > 16000) {
      notification.warning({ title: "请填写 1 至 16000 字的提示词（含引用）" });
      return false;
    }
    const controller = new AbortController();
    request.current = controller;
    setRunning(node.id);
    const { signal } = controller;
    const ownerVersion = findShotOwnerVersion(current.current, shot?.id);
    const ownerVersionId = ownerVersion?.id ?? current.current.activeVersionId;
    const specs = versionSpecs(current.current, ownerVersion);
    const { providerId, modelId } = parseModelKey(model);
    const input: Input = {
      kind, providerId, modelId, prompt, ...frames,
      references: kind === "video" ? undefined : inputs.references, runId: crypto.randomUUID(),
      platform: specs.platform, ratio: node.aspectRatio ?? specs.aspectRatio,
      imageResolution: kind === "image" ? node.imageResolution : undefined,
      videoResolution: kind === "video" && videoModels.find((item) => item.value === model)?.protocol === "ark"
        ? node.videoResolution ?? "720p" : undefined,
      duration: shot?.durationSec ?? specs.targetDurationSec,
    };
    const patch = (fields: Partial<TvcGraphNode>, shotPatch?: Partial<TvcShot>) => {
      const latest = current.current;
      if (signal.aborted) return;
      if (shot && !latest.versions.some((v) => v.id === ownerVersionId)) return;
      const next = shot && shotPatch ? updateCanvasShot(latest, shot.id, shotPatch) : latest;
      commit({ ...next, graphNodes: next.graphNodes.map((item) => item.id === node.id ? { ...item, ...fields } : item) });
    };
    try {
      patch({ status: "RENDERING", progress: 0, error: undefined, model }, kind === "video" ? { videoStatus: "RENDERING" } : undefined);
      const count = kind === "image" ? Math.max(1, Math.min(4, node.count ?? 1)) : 1;
      const imageJobs: string[] = [];
      for (let index = 0; index < count; index++) {
        const jobId = await submitJob(detail.id, { ...input, runId: index ? crypto.randomUUID() : input.runId }, signal,
          (id, progress) => patch({ jobId: id, progress: Math.round((index * 100 + progress) / count) },
            kind === "video" ? { videoProgress: progress } : undefined));
        if (signal.aborted) return false;
        if (kind === "text") {
          const result = await readText(jobId, signal);
          patch({ status: "READY", prompt: result.text, progress: 100 });
        } else if (kind === "script") {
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
          if (kind === "image") imageJobs.push(jobId);
          const fields = {
            status: index + 1 === count ? "READY" as const : "RENDERING" as const,
            progress: Math.round((index + 1) * 100 / count),
            previewUrl: url, imageJobs: kind === "image" ? [...imageJobs] : undefined,
          };
          if (kind === "image" && node.kind === "material") {
            patch({ ...fields, reference: { kind: "canvas", id: jobId } });
          } else if (kind === "image" && shot && index === 0) {
            patch(fields, {
              frame: { ...shot.frame, imageModel: model, sourceKind: "CANVAS", sourceId: jobId,
                localUrl: url, label: "画布生成", status: "READY" },
              videoUrl: undefined, videoStatus: "IDLE", videoProgress: 0, staleVideo: false,
            });
          } else if (kind === "video") {
            patch(fields, { videoStatus: "READY", videoUrl: url, videoModel: model, videoProgress: 100, staleVideo: false });
          } else {
            patch({ imageJobs: [...imageJobs], status: fields.status, progress: fields.progress });
          }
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
  return { run, running, commit, plan };
}

export function getShotNode(state: ProjectTvcState, version: TvcVersion, shot: TvcShot, kind: "text2img" | "img2vid"): TvcGraphNode {
  return state.graphNodes.find((node) => node.shotId === shot.id && node.kind === kind) ?? {
    id: version.id + "-" + shot.id + "-" + kind, kind, x: 0, y: 0, title: shot.sceneName, shotId: shot.id,
    prompt: kind === "text2img" ? shot.frame.prompt : shot.motionPrompt || shot.visualDesc,
    model: kind === "text2img" ? shot.frame.imageModel ?? "" : shot.videoModel, status: "IDLE",
  };
}
