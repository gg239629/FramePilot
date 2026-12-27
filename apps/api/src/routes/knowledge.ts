import type { FastifyInstance } from "fastify";
import {
  CreateKnowledgeDocumentInput,
  KnowledgeSearchInput,
  UpdateKnowledgeDocumentInput,
  type KnowledgeCategory,
  type KnowledgeDocument,
} from "@ecomgen/contracts";
import { OpenAiCompatibleEmbeddingProvider, ProviderError } from "@ecomgen/providers";
import type { ApiContext } from "../context.js";
import { ApiError } from "../errors.js";
import { ensureProject, missing } from "../helpers.js";
import { parseBody } from "../http-input.js";
import { enumValue, parameter } from "../input-normalizers.js";

const ALLOWED_TEXT_EXT = /\.(?:txt|md|markdown)$/i;

function resolveEmbeddingClient(
  ctx: ApiContext,
  ref?: { providerId: string; modelId: string } | null,
): { client: OpenAiCompatibleEmbeddingProvider; modelId: string; dimensions?: number } | null {
  if (!ref) return null;
  const provider = ctx.repository.getProvider(ref.providerId);
  if (!provider) throw new ApiError(404, "NOT_FOUND", `provider not found: ${ref.providerId}`);
  const model = provider.models.find((m) => m.id === ref.modelId);
  if (!model || model.embeddingProtocol !== "openai_embeddings") {
    throw new ApiError(422, "CAPABILITY_UNSUPPORTED", "所选模型未配置 Embedding 能力");
  }
  return {
    client: new OpenAiCompatibleEmbeddingProvider({
      baseUrl: provider.baseUrl,
      apiKey: ctx.secrets.decrypt(provider.encryptedApiKey),
    }),
    modelId: model.id,
    dimensions: model.embeddingDimensions,
  };
}

async function indexDocumentEmbeddings(
  ctx: ApiContext,
  doc: KnowledgeDocument,
  embeddingRef?: { providerId: string; modelId: string } | null,
): Promise<KnowledgeDocument> {
  const chunks = doc.chunks ?? [];
  if (!embeddingRef || chunks.length === 0) return doc;
  const resolved = resolveEmbeddingClient(ctx, embeddingRef);
  if (!resolved) return doc;
  try {
    const result = await resolved.client.embed({
      model: resolved.modelId,
      texts: chunks.map((chunk) => chunk.text),
      dimensions: resolved.dimensions,
    });
    if (doc.projectId) {
      ctx.repository.purgeEmbeddingsForProjectExcept(doc.projectId, resolved.modelId, result.dimensions);
    }
    ctx.repository.saveKnowledgeEmbeddings(
      chunks.map((chunk, index) => ({
        chunkId: chunk.id,
        embeddingModelId: resolved.modelId,
        dimensions: result.dimensions,
        indexVersion: `${resolved.modelId}:${result.dimensions}`,
        vector: result.vectors[index]!,
      })),
    );
    ctx.repository.setKnowledgeDocumentIndexStatus(doc.id, "INDEXED", null);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.repository.setKnowledgeDocumentIndexStatus(doc.id, "DEGRADED", `向量索引失败，已降级为 BM25 检索：${message}`);
  }
  return ctx.repository.getKnowledgeDocument(doc.id) ?? doc;
}

export function registerKnowledgeRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { repository, events } = ctx;

  app.get("/api/v1/projects/:projectId/knowledge-documents", async (request) => {
    const projectId = parameter(request, "projectId");
    ensureProject(repository, projectId);
    return { items: repository.listKnowledgeDocuments(projectId, true) };
  });

  app.get("/api/v1/knowledge-documents/:documentId", async (request) => {
    const documentId = parameter(request, "documentId");
    const doc = repository.getKnowledgeDocument(documentId);
    if (!doc) missing("knowledge document", documentId);
    return doc;
  });

  app.post("/api/v1/projects/:projectId/knowledge-documents", async (request, reply) => {
    const projectId = parameter(request, "projectId");
    ensureProject(repository, projectId);

    let input: CreateKnowledgeDocumentInput;
    if (request.isMultipart()) {
      const fields: Record<string, string> = {};
      let uploadedText = "";
      let uploadedFilename = "";
      for await (const part of request.parts()) {
        if (part.type === "file") {
          const filename = part.filename || "document.txt";
          const mime = (part.mimetype || "").toLowerCase();
          if (!ALLOWED_TEXT_EXT.test(filename) && !mime.startsWith("text/")) {
            throw new ApiError(400, "VALIDATION_ERROR", "首版仅支持导入 TXT 或 Markdown（.txt / .md）文本资料");
          }
          const buf = await part.toBuffer();
          uploadedText = buf.toString("utf8");
          uploadedFilename = filename;
        } else {
          fields[part.fieldname] = typeof part.value === "string" ? part.value : String(part.value ?? "");
        }
      }
      if (!uploadedText.trim()) throw new ApiError(400, "VALIDATION_ERROR", "导入文件内容为空");
      const category = enumValue<KnowledgeCategory>(fields.category || "PRODUCT_FACT", ["PRODUCT_FACT", "BRAND_GUIDELINE", "PLATFORM_RULE", "HISTORICAL_CREATIVE"], "category");
      input = parseBody(CreateKnowledgeDocumentInput, {
        sourceTitle: (fields.sourceTitle || uploadedFilename.replace(ALLOWED_TEXT_EXT, "") || "未命名资料").trim(),
        category,
        rawText: uploadedText,
        productId: fields.productId?.trim() || null,
        brandId: fields.brandId?.trim() || null,
        platform: fields.platform?.trim() || null,
        sharedPlatformRule: fields.sharedPlatformRule === "true",
      });
    } else {
      input = parseBody(CreateKnowledgeDocumentInput, request.body);
    }

    const effectiveProjectId = input.sharedPlatformRule && input.category === "PLATFORM_RULE" ? null : projectId;
    const created = repository.ingestKnowledgeDocument({
      projectId: effectiveProjectId,
      productId: input.productId ?? null,
      brandId: input.brandId ?? null,
      platform: input.platform ?? null,
      category: input.category,
      sourceTitle: input.sourceTitle,
      rawText: input.rawText,
      effectiveAt: input.effectiveAt,
      priority: input.priority,
    });
    const indexed = await indexDocumentEmbeddings(ctx, created, input.embeddingModel);
    await events.publish(projectId, "knowledge.updated", { id: indexed.id, status: indexed.status });
    return reply.code(201).send(indexed);
  });

  app.patch("/api/v1/knowledge-documents/:documentId", async (request) => {
    const documentId = parameter(request, "documentId");
    const existing = repository.getKnowledgeDocument(documentId);
    if (!existing) missing("knowledge document", documentId);
    const body = parseBody(UpdateKnowledgeDocumentInput, request.body);
    const updated = repository.updateKnowledgeDocument(documentId, {
      sourceTitle: body.sourceTitle,
      rawText: body.rawText,
      productId: body.productId,
      brandId: body.brandId,
      platform: body.platform,
      status: body.status,
      effectiveAt: body.effectiveAt,
    });
    if (!updated) missing("knowledge document", documentId);
    const indexed = updated.status === "ACTIVE" ? await indexDocumentEmbeddings(ctx, updated, body.embeddingModel) : updated;
    if (existing.projectId) {
      await events.publish(existing.projectId, "knowledge.updated", { id: indexed.id, status: indexed.status });
    }
    return indexed;
  });

  app.post("/api/v1/projects/:projectId/knowledge-search", async (request) => {
    const projectId = parameter(request, "projectId");
    ensureProject(repository, projectId);
    const body = parseBody(KnowledgeSearchInput, request.body);

    let vectorSearch: { embeddingModelId: string; dimensions: number; queryVector: number[] } | undefined;
    let degradedReasonHint: string | null = null;
    if (body.embeddingModel) {
      const resolved = resolveEmbeddingClient(ctx, body.embeddingModel);
      if (resolved) {
        try {
          const embedded = await resolved.client.embed({
            model: resolved.modelId,
            texts: [body.query],
            dimensions: resolved.dimensions,
          });
          vectorSearch = {
            embeddingModelId: resolved.modelId,
            dimensions: embedded.dimensions,
            queryVector: embedded.vectors[0]!,
          };
        } catch (error) {
          degradedReasonHint = `Embedding 请求失败，已降级为 BM25 检索：${error instanceof Error ? error.message : String(error)}`;
        }
      }
    }

    return repository.searchKnowledge({
      projectId,
      query: body.query,
      productId: body.productId ?? null,
      brandId: body.brandId ?? null,
      platform: body.platform ?? null,
      categories: body.categories,
      topK: body.topK,
      vectorSearch,
      degradedReasonHint,
    });
  });

  app.post("/api/v1/projects/:projectId/knowledge-reindex", async (request) => {
    const projectId = parameter(request, "projectId");
    ensureProject(repository, projectId);
    const body = (request.body ?? {}) as { providerId?: string; modelId?: string };
    if (!body.providerId || !body.modelId) {
      throw new ApiError(400, "VALIDATION_ERROR", "需要提供 embedding 模型的 providerId 与 modelId");
    }
    const resolved = resolveEmbeddingClient(ctx, { providerId: body.providerId, modelId: body.modelId });
    if (!resolved) throw new ApiError(422, "CAPABILITY_UNSUPPORTED", "Embedding 模型不可用");
    const chunks = repository.listActiveChunksForProject(projectId);
    if (chunks.length === 0) return { reindexedChunks: 0, modelId: resolved.modelId, dimensions: resolved.dimensions ?? 0 };
    try {
      const result = await resolved.client.embed({
        model: resolved.modelId,
        texts: chunks.map((c) => c.text),
        dimensions: resolved.dimensions,
      });
      repository.purgeEmbeddingsForProjectExcept(projectId, resolved.modelId, result.dimensions);
      repository.saveKnowledgeEmbeddings(
        chunks.map((chunk, index) => ({
          chunkId: chunk.id,
          embeddingModelId: resolved.modelId,
          dimensions: result.dimensions,
          indexVersion: `${resolved.modelId}:${result.dimensions}`,
          vector: result.vectors[index]!,
        })),
      );
      return { reindexedChunks: chunks.length, modelId: resolved.modelId, dimensions: result.dimensions };
    } catch (error) {
      if (error instanceof ProviderError) throw new ApiError(502, "PROVIDER_ERROR", error.message);
      throw error;
    }
  });
}
