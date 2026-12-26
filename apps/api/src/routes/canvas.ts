import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import type { FastifyInstance } from "fastify";
import { CanvasJobInput } from "@ecomgen/contracts";
import { requestFingerprint } from "@ecomgen/core";
import type { ApiContext } from "../context.js";
import { ApiError } from "../errors.js";
import { missing, sendStored } from "../helpers.js";
import { parseBody } from "../http-input.js";
import { parameter } from "../input-normalizers.js";

export function registerCanvasRoutes(app: FastifyInstance, ctx: ApiContext) {
  const { repository, storage, database, enqueueOrMarkFailed } = ctx;
  app.post("/api/v1/projects/:projectId/canvas-jobs", async (request, reply) => {
    const projectId = parameter(request, "projectId");
    const project = repository.getProject(projectId);
    if (!project) missing("project", projectId);
    const input = parseBody(CanvasJobInput, request.body);
    const provider = repository.getProvider(input.providerId);
    const model = provider?.models.find((item) => item.id === input.modelId);
    const supported = model && (input.kind === "video" ? model.videoProtocol === "ark"
      : input.kind === "image" ? model.imageApiKind === "gemini" || model.imageApiKind === "openai_images"
      : !model.videoProtocol && !model.imageApiKind && !model.segmentationProtocol);
    if (!supported || !provider) throw new ApiError(422, "CAPABILITY_UNSUPPORTED", "请在设置中选择与节点类型匹配的模型");
    if (input.kind === "video" && !input.source) throw new ApiError(400, "VALIDATION_ERROR", "请先连接首帧图片");
    if ((input.source && (input.references || input.kind === "script")) || (input.kind === "video" && input.references)) {
      throw new ApiError(400, "VALIDATION_ERROR", "请为视频选择一张首帧，为剧本或画面选择参考素材");
    }
    for (const reference of input.references ?? (input.source ? [input.source] : [])) {
      if (!repository.canvasReferencePath(projectId, reference, storage)) {
        throw new ApiError(400, "VALIDATION_ERROR", "参考图片已失效或不属于当前项目，请重新选择");
      }
    }
    const fingerprint = requestFingerprint({ type: "CANVAS", projectId, input });
    const result = database.transaction(() => {
      const existing = repository.findJobByFingerprint(projectId, fingerprint);
      if (existing) return { job: existing, created: false };
      const job = repository.createJob({
        id: randomUUID(), projectId, storyboardItemId: null, type: "CANVAS",
        input: { ...input, baseUrl: provider.baseUrl }, providerId: provider.id, modelId: input.modelId,
        requestFingerprint: fingerprint, estimatedCost: { status: "UNKNOWN", unit: "provider-defined" },
      });
      return { job, created: true };
    })();
    if (result.created) await enqueueOrMarkFailed(result.job, "canvas");
    return reply.code(202).send(result.job);
  });

  function completed(id: string) {
    const job = repository.getJob(id);
    if (!job?.projectId || job.type !== "CANVAS" || job.status !== "SUCCEEDED") missing("canvas job", id);
    return { projectId: job.projectId, kind: job.input.kind };
  }

  app.get("/api/v1/canvas-jobs/:jobId/script", async (request) => {
    const id = parameter(request, "jobId");
    const job = completed(id);
    if (job.kind !== "script") missing("script", id);
    return JSON.parse((await storage.read(storage.canvasPath(job.projectId, id, "script"))).toString("utf8"));
  });

  app.get("/api/v1/files/canvas/:jobId", async (request, reply) => {
    const id = parameter(request, "jobId");
    const job = completed(id);
    if (job.kind !== "image" && job.kind !== "video") missing("media", id);
    const storagePath = storage.canvasPath(job.projectId, id, job.kind);
    const mimeType = job.kind === "video" ? "video/mp4" : "image/png";
    if (!request.headers.range || job.kind === "image") {
      return sendStored(request, reply, storage, { storagePath, mimeType }, "canvas media", id);
    }
    const size = await storage.size(storagePath);
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range);
    const start = Number(range?.[1]);
    const end = Math.min(size - 1, Number(range?.[2] || size - 1));
    if (!range || start > end) return reply.code(416).header("Content-Range", "bytes */" + size).send();
    return reply.code(206).type(mimeType).header("Accept-Ranges", "bytes")
      .header("Content-Range", "bytes " + start + "-" + end + "/" + size)
      .header("Content-Length", end - start + 1)
      .send(createReadStream(storage.absolute(storagePath), { start, end }));
  });
}
