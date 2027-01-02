import { setTimeout as wait } from "node:timers/promises";
import sharp from "sharp";
import { writeCanvasScript, writeCanvasText } from "@ecomgen/agent";
import { extractVideoSampleFrames } from "@ecomgen/creative-workflow";
import type { CanvasJobInput } from "@ecomgen/contracts";
import { EXTERNAL_REQUEST_STARTED, readDelivery, type JobRecord } from "@ecomgen/core";
import { buildReasoningModel } from "@ecomgen/providers";
import type { WorkerContext } from "./context.js";
import { openAiImageRequestParams } from "./image-params.js";

export async function executeCanvas(ctx: WorkerContext, job: JobRecord, signal: AbortSignal) {
  const input = job.input as unknown as CanvasJobInput;
  const project = ctx.projectFor(job);
  const provider = ctx.providerFor(job.providerId);
  const model = provider.models.find((item) => item.id === job.modelId);
  if (!model || provider.baseUrl !== job.input.baseUrl) throw new Error("模型或服务地址已变更，请重新选择");
  const { storage } = ctx;
  const save = async (data: Buffer) => {
    ctx.throwIfCancelled(job);
    await storage.putCanvasResult(project.id, job.id, input.kind, data);
  };
  const begin = async () => {
    ctx.throwIfCancelled(job);
    await ctx.updateJob(job, { providerTaskId: EXTERNAL_REQUEST_STARTED, retryable: false, progress: 15 });
  };

  const references = input.references ?? [];
  const sources = input.source ? [input.source, ...(input.lastFrame ? [input.lastFrame] : [])] : references;
  const paths = sources.map((ref) => {
    const path = ctx.repository.canvasReferencePath(project.id, ref, storage);
    if (!path) throw new Error("参考图片已失效，请重新选择");
    return path;
  });
  const materials = references.map(({ role, description }) => ({ role, description }));
  if (input.kind === "script" || input.kind === "text") {
    if (model.imageApiKind || model.segmentationProtocol || model.videoProtocol) throw new Error("请选用推理模型");
    const reasoning = buildReasoningModel({
      providerId: provider.id, modelId: model.id, baseUrl: provider.baseUrl, protocol: provider.reasoningProtocol,
      supportsVision: model.supportsVision, supportsThinking: model.supportsThinking,
      supportsStructuredOutput: model.supportsStructuredOutput,
    });
    if (input.kind === "text" && paths.length && !model.supportsVision) {
      throw new Error("图片转文字需要视觉模型，请检查模型设置中的「视觉」能力");
    }
    let images = model.supportsVision && paths.length ? await Promise.all(paths.map((path) => ctx.visionSourceImage(path))) : undefined;
    let prompt = input.prompt;
    if (input.materialReview) {
      if (!model.supportsVision) throw Error("已选模型不再支持视觉输入");
      const { hash, seconds } = input.materialReview;
      const path = storage.deliveryVideoPath(project.id, hash);
      const sample = await extractVideoSampleFrames(storage.absolute(path), seconds, { materialReview: true });
      if (!sample.ok) throw Error("视频抽帧失败，请核对 MP4 时长、编码和 FFmpeg 配置");
      const plan = readDelivery(ctx.database, project.id).plans.find(p => p.id === input.materialReview!.planId);
      if (plan?.material?.videoHash !== hash) throw Error("素材已更换，请重新提交复盘");
      ctx.throwIfCancelled(job);
      images = sample.frames.map(frame => ({ type: "image" as const, mimeType: "image/png", data: frame.png.toString("base64") }));
      prompt += "\n按顺序提供的画面采样秒数为 " + sample.frames.map(frame => frame.timestampSec).join("、");
    }
    if (!images && materials.some((item) => !item.description.trim())) {
      throw new Error("当前剧本模型仅支持文字，请为每份素材补充描述或切换视觉模型");
    }
    await begin();
    if (input.kind === "text") {
      const result = await writeCanvasText(reasoning, ctx.secrets.decrypt(provider.encryptedApiKey), {
        prompt, plan: input.plan, materials, prohibited: project.prohibitedClaims,
        product: project.name, facts: project.verifiedFacts,
      }, images);
      return save(Buffer.from(JSON.stringify(result)));
    }
    const script = await writeCanvasScript(reasoning, ctx.secrets.decrypt(provider.encryptedApiKey), {
      prompt: input.prompt, platform: input.platform, ratio: input.ratio, duration: input.duration,
      product: project.name, description: project.productDescription, facts: project.verifiedFacts,
      prohibited: project.prohibitedClaims, materials,
    }, images);
    return save(Buffer.from(JSON.stringify(script)));
  }

  const images = await Promise.all(paths.map(async (path, index) => {
    const data = await sharp(await storage.read(path)).rotate()
      .resize(1920, 1920, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
    return { data, filename: "reference-" + (index + 1) + ".png", mimeType: "image/png" };
  }));
  if (input.kind === "image") {
    const labels = { actor: "演员", product: "商品", scene: "场景" };
    const guides = materials.map((item, index) => "参考图 " + (index + 1) + "（" + labels[item.role] + "）：" + item.description);
    const prompt = guides.length ? input.prompt + "\n依据以下参考图保持角色、商品和场景一致，只绘制本镜头需要的内容。\n" + guides.join("\n") : input.prompt;
    const generator = ctx.imageGeneratorFor(provider, model);
    const common = {
      model: model.id, prompt, signal, idempotencyKey: job.id,
      images: images.length ? images : undefined,
    };
    await begin();
    const result = await generator.generate(model.imageApiKind === "gemini"
      ? { ...common, imageAspectRatio: input.ratio, imageResolution: input.imageResolution ?? "1K" }
      : { ...common, ...openAiImageRequestParams(model.id, input.imageResolution ?? "1K", input.ratio, "1024x1024") });
    return save(await sharp(result.image).png().toBuffer());
  }

  if (!model.videoProtocol) throw new Error("请配置视频模型");
  const muse = model.videoProtocol === "muse";
  const endpoint = new URL(provider.baseUrl);
  const allowLocalHttp = (muse || process.env.ECOMGEN_ALLOW_LOCAL_VIDEO_MOCK === "1")
    && endpoint.protocol === "http:"
    && (endpoint.hostname === "127.0.0.1" || endpoint.hostname === "localhost");
  if ((!allowLocalHttp && endpoint.protocol !== "https:") || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error("视频服务需要 HTTPS Base URL");
  }
  const url = endpoint.href.replace(/\/$/, "") + (muse ? "/videos" : "/contents/generations/tasks");
  const headers = { Authorization: "Bearer " + ctx.secrets.decrypt(provider.encryptedApiKey), "Content-Type": "application/json" };
  const request = async (path: string, body?: object) => {
    const response = await fetch(path, {
      headers, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error("视频服务返回 HTTP " + response.status);
    return await response.json() as { id?: string; task_id?: string; status?: string; content?: { video_url?: string } };
  };
  // 有远端任务号时，重启只恢复查询。提交状态未知时由原有恢复机制阻断重复计费。
  let taskId = job.providerTaskId;
  if (!taskId) {
    await begin();
    const frames = images.map((image) => "data:image/png;base64," + image.data.toString("base64"));
    const prompt = frames.length === 2
      ? "以 @Image1 作为起始画面，@Image2 作为结束画面。\n" + input.prompt
      : frames.length ? "以 @Image1 作为起始画面。\n" + input.prompt : input.prompt;
    const task = await request(url, muse ? {
      model: model.id, prompt, duration: input.duration, aspect_ratio: input.ratio,
      ...(frames.length ? { images: frames } : {}),
    } : {
      model: model.id, duration: input.duration, ratio: input.ratio, generate_audio: false,
      resolution: input.videoResolution,
      content: [
        { type: "text", text: input.prompt },
        ...frames.map((frame, index) => ({
          type: "image_url", role: index === 0 ? "first_frame" : "last_frame",
          image_url: { url: frame },
        })),
      ],
    });
    taskId = task.id ?? task.task_id ?? null;
    if (!taskId) throw new Error("视频服务未返回任务编号，请核对供应商记录");
    await ctx.updateJob(job, { providerTaskId: taskId, progress: 25 });
  }
  const pollIntervalMs = Math.max(50, Number(process.env.ECOMGEN_VIDEO_POLL_INTERVAL_MS ?? 5000));
  for (let attempt = 0; attempt < (muse ? 360 : 180); attempt++) {
    await wait(pollIntervalMs, undefined, { signal });
    ctx.throwIfCancelled(job);
    const taskUrl = url + "/" + encodeURIComponent(taskId);
    const result = await request(taskUrl);
    if (result.status === "queued" || result.status === "running" || (muse && result.status === "processing")) continue;
    const mediaUrl = muse && result.status === "completed" ? taskUrl + "/content"
      : result.status === "succeeded" ? result.content?.video_url : undefined;
    if (!mediaUrl) throw new Error("视频生成失败，请核对模型、时长和首尾帧要求");
    const media = new URL(mediaUrl);
    const allowedMediaProtocol = media.protocol === "https:" || (allowLocalHttp && media.origin === endpoint.origin);
    if (!allowedMediaProtocol || media.username || media.password ||
      !(media.origin === endpoint.origin || /\.(volces\.com|volcengine\.com|byteimg\.com|volccdn\.com)$/.test(media.hostname))) {
      throw new Error("视频下载地址不属于受支持的服务域名");
    }
    const response = await fetch(media, {
      headers: muse ? { Authorization: headers.Authorization } : undefined,
      redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
    });
    if (!response.ok || !response.body) throw new Error("视频下载失败");
    const chunks: Buffer[] = [];
    let size = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 128 * 1024 * 1024) {
        await reader.cancel();
        throw new Error("视频文件超过 128 MB");
      }
      chunks.push(Buffer.from(value));
    }
    const data = Buffer.concat(chunks);
    if (data.toString("ascii", 4, 8) !== "ftyp") throw new Error("视频服务未返回有效 MP4");
    return save(data);
  }
  throw new Error("视频仍在处理中，请在服务商后台核对任务 " + taskId);
}
