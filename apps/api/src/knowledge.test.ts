import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

vi.mock("@ecomgen/jobs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ecomgen/jobs")>();
  const connection = { duplicate: () => connection, quit: async () => { } };
  return {
    ...actual,
    QUEUE_NAME: "ecomgen-test",
    createRedisConnection: () => connection,
    createJobQueue: () => ({ close: async () => { }, getJob: async () => undefined }),
    enqueue: vi.fn(async () => { }),
    RedisProjectEventBus: class {
      public async publish(projectId: string, type: string, data: unknown) {
        return { id: randomUUID(), projectId, type, occurredAt: new Date().toISOString(), data };
      }
      public async subscribe(_projectId: string, listener: (event: unknown) => void) {
        return async () => void listener;
      }
      public async close() { }
    },
  };
});

import type { FastifyInstance } from "fastify";
import { EcomRepository, openDatabase } from "@ecomgen/core";
import { buildApi } from "./app.js";

let dataDir = "";
let database: ReturnType<typeof openDatabase>;
let repository: EcomRepository;
let app: FastifyInstance;

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "framepilot-api-p1-"));
  app = await buildApi({ dataDir, redisUrl: "redis://127.0.0.1:6399", masterKey: Buffer.alloc(32, 8).toString("base64") });
  database = openDatabase(join(dataDir, "ecomgen.sqlite"));
  repository = new EcomRepository(database);
});

afterEach(async () => {
  await app.close();
  database.close();
  rmSync(dataDir, { recursive: true, force: true });
});

function createProject(name: string) {
  const provider = repository.saveProvider({
    name: "Mock",
    baseUrl: "https://mock.local/v1",
    encryptedApiKey: "enc",
    reasoningProtocol: "openai",
    models: [
      { id: "r1", supportsVision: true, supportsThinking: false, supportsTools: true, supportsStructuredOutput: true, imageApiKind: null },
      { id: "i1", supportsVision: false, supportsThinking: false, supportsTools: false, supportsStructuredOutput: false, imageApiKind: "openai_images" },
    ],
  });
  return repository.createProject({
    name,
    category: "audio",
    productDescription: "耳机",
    verifiedFacts: ["白色"],
    prohibitedClaims: ["全网第一"],
    brandGuidelines: {},
    platformTargets: ["DOUYIN"],
    targetMarket: "CHINA_MAINLAND",
    copyLanguage: "zh-CN",
    reasoningProviderId: provider.id,
    reasoningModelId: "r1",
    imageProviderId: provider.id,
    imageModelId: "i1",
    defaultMode: "CREATIVE",
    imageResolution: "1K",
    imageAspectRatio: "9:16",
    candidatesPerType: 1,
  });
}

describe("P1 knowledge base API routes", () => {
  it("ingests manual and markdown docs, isolates M1 from M2, versions updates, and returns degraded reason without embedding model", async () => {
    const project = createProject("MetroPods");

    const m1Res = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/knowledge-documents`,
      payload: {
        sourceTitle: "MetroPods M1 资料 v1",
        category: "PRODUCT_FACT",
        productId: "MetroPods M1",
        rawText: "# 规格\nMetroPods M1 仅确认纯白色机身与触控播放。",
      },
    });
    expect(m1Res.statusCode).toBe(201);
    const m1Doc = m1Res.json();
    expect(m1Doc.version).toBe(1);
    expect(m1Doc.chunks.length).toBeGreaterThan(0);

    const m2Res = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/knowledge-documents`,
      payload: {
        sourceTitle: "MetroPods M2 资料",
        category: "PRODUCT_FACT",
        productId: "MetroPods M2",
        rawText: "# 旗舰降噪\nMetroPods M2 支持主动降噪。",
      },
    });
    expect(m2Res.statusCode).toBe(201);

    // Query M1 for 主动降噪 -> must NOT return M2!
    const searchRes = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/knowledge-search`,
      payload: { query: "主动降噪", productId: "MetroPods M1", topK: 5 },
    });
    expect(searchRes.statusCode).toBe(200);
    const search = searchRes.json();
    expect(search.degraded).toBe(true);
    expect(search.hits.every((h: { productId: string | null }) => h.productId !== "MetroPods M2")).toBe(true);

    // Update M1 to v2 and verify v1 becomes INACTIVE
    const patchRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/knowledge-documents/${m1Doc.id}`,
      payload: { rawText: "# 规格 v2\nMetroPods M1 白色机身，触控播放播客，续航 6小时。" },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().version).toBe(2);

    const oldDocRes = await app.inject({ method: "GET", url: `/api/v1/knowledge-documents/${m1Doc.id}` });
    expect(oldDocRes.json().status).toBe("INACTIVE");
  });
});
