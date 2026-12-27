import { createReadStream } from "node:fs";
import type { FastifyInstance } from "fastify";
import { CanvasJobInput } from "@ecomgen/contracts";
import { CanvasSubmitError, submitCanvasJob } from "@ecomgen/core";
import type { ApiContext } from "../context.js";
import { ApiError } from "../errors.js";
import { missing, sendStored } from "../helpers.js";
import { parseBody } from "../http-input.js";
import { parameter } from "../input-normalizers.js";

export function registerCanvasRoutes(app: FastifyInstance, ctx: ApiContext) {
  const { repository, storage, database, enqueueOrMarkFailed } = ctx;
  app.post("/api/v1/projects/:projectId/canvas-jobs", async (request, reply) => {
    const projectId = parameter(request, "projectId");
    const input = parseBody(CanvasJobInput, request.body);
    let result;
    try {
      result = submitCanvasJob({ database, repository, storage, projectId, input });
    } catch (error) {
      if (error instanceof CanvasSubmitError) {
        const code = error.code === "BUDGET_EXCEEDED" ? "CONFLICT" : error.code as ConstructorParameters<typeof ApiError>[1];
        throw new ApiError(error.statusCode, code, error.message);
      }
      throw error;
    }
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

  app.get("/api/v1/canvas-jobs/:jobId/text", async (request) => {
    const id = parameter(request, "jobId");
    const job = completed(id);
    if (job.kind !== "text") missing("text", id);
    return JSON.parse((await storage.read(storage.canvasPath(job.projectId, id, "text"))).toString("utf8"));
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
