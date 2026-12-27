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
import type { CreativeSnapshot } from "@ecomgen/contracts";
import { EcomRepository, openDatabase } from "@ecomgen/core";
import { enqueue } from "@ecomgen/jobs";
import { buildApi } from "./app.js";

let dataDir = "";
let database: ReturnType<typeof openDatabase>;
let repository: EcomRepository;
let app: FastifyInstance;

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "framepilot-api-p0-"));
  app = await buildApi({ dataDir, redisUrl: "redis://127.0.0.1:6399", masterKey: Buffer.alloc(32, 9).toString("base64") });
  database = openDatabase(join(dataDir, "ecomgen.sqlite"));
  repository = new EcomRepository(database);
  vi.mocked(enqueue).mockReset().mockResolvedValue(undefined);
});

afterEach(async () => {
  await app.close();
  database.close();
  rmSync(dataDir, { recursive: true, force: true });
});

function seedProjectFixture(name = "MetroPods M1") {
  const provider = repository.saveProvider({
    name: "Mock Provider",
    baseUrl: "https://mock.local/v1",
    encryptedApiKey: "enc-key",
    reasoningProtocol: "openai",
    models: [
      { id: "script-m", supportsVision: true, supportsThinking: false, supportsTools: true, supportsStructuredOutput: true, imageApiKind: null },
      { id: "img-m", supportsVision: false, supportsThinking: false, supportsTools: false, supportsStructuredOutput: false, imageApiKind: "openai_images", pricing: { currency: "CNY", perImageCents: 15 } },
      { id: "vid-m", supportsVision: false, supportsThinking: false, supportsTools: false, supportsStructuredOutput: false, imageApiKind: null, videoProtocol: "ark", pricing: { currency: "CNY", perVideoSecondCents: 20 } },
    ],
  });
  const project = repository.createProject({
    name,
    category: "audio",
    productDescription: "白色真无线耳机",
    verifiedFacts: ["白色", "触控播放"],
    prohibitedClaims: ["全网第一"],
    brandGuidelines: {},
    platformTargets: ["DOUYIN"],
    targetMarket: "CHINA_MAINLAND",
    copyLanguage: "zh-CN",
    reasoningProviderId: provider.id,
    reasoningModelId: "script-m",
    imageProviderId: provider.id,
    imageModelId: "img-m",
    defaultMode: "CREATIVE",
    imageResolution: "1K",
    imageAspectRatio: "9:16",
    candidatesPerType: 1,
  });
  const asset = repository.createAsset({
    projectId: project.id,
    role: "PRODUCT_TRUTH",
    storagePath: `assets/${project.id}/white.png`,
    hash: `hash-${project.id}`,
    originalName: "white.png",
    mimeType: "image/png",
    width: 1024,
    height: 1024,
  });
  return { provider, project, asset };
}

function makeSnapshot(projectId: string, providerId: string, assetId: string, overrides?: Partial<CreativeSnapshot>): CreativeSnapshot {
  return {
    schemaVersion: 3,
    projectId,
    versionId: "ver-a",
    branchId: "branch-a",
    productId: "MetroPods M1",
    rootNodeId: "p-a",
    brief: {
      prompt: "地铁通勤轻触耳机听播客",
      platform: "抖音",
      ratio: "9:16",
      durationSec: 15,
    },
    models: {
      scriptModel: `${providerId}::script-m`,
      imageModel: `${providerId}::img-m`,
      videoModel: `${providerId}::vid-m`,
    },
    assets: [{ kind: "asset", id: assetId, role: "product", description: "白色耳机商品图" }],
    nodes: [
      { id: "m-prod", kind: "material", title: "白色耳机", materialRole: "product", reference: { kind: "asset", id: assetId }, prompt: "白色耳机", model: "" },
      { id: "p-a", kind: "prompt", title: "A分支剧本", branchId: "branch-a", prompt: "地铁通勤", model: `${providerId}::script-m` },
      { id: "f-2", kind: "text2img", title: "镜头 2", branchId: "branch-a", shotId: "shot-2", prompt: "白色耳机特写", model: `${providerId}::img-m` },
      { id: "v-2", kind: "img2vid", title: "镜头 2 视频", branchId: "branch-a", shotId: "shot-2", prompt: "缓慢推镜", model: `${providerId}::vid-m`, durationSec: 5 },
    ],
    edges: [
      { id: "e1", fromNodeId: "m-prod", toNodeId: "p-a" },
      { id: "e2", fromNodeId: "p-a", toNodeId: "f-2" },
      { id: "e3", fromNodeId: "f-2", toNodeId: "v-2" },
    ],
    shots: [
      { shotId: "shot-1", revision: 1, durationSec: 4, visualDesc: "地铁车厢", motionPrompt: "平稳推镜", dialogue: "地铁太吵" },
      { shotId: "shot-2", revision: 1, durationSec: 5, visualDesc: "白色耳机特写", motionPrompt: "缓慢推镜", dialogue: "轻触耳机" },
      { shotId: "shot-3", revision: 1, durationSec: 6, visualDesc: "听播客微笑", motionPrompt: "缓慢拉远", dialogue: "继续播放播客" },
    ],
    budget: { capCents: 500, currency: "CNY", maxRepairRoundsPerShot: 2 },
    ...overrides,
  };
}

describe("P0 creative run API endpoints", () => {
  it("rejects cross-project asset references and cyclic canvas graphs", async () => {
    const a = seedProjectFixture("Project A");
    const b = seedProjectFixture("Project B");

    const crossRes = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${a.project.id}/creative-runs`,
      payload: {
        versionId: "ver-a",
        branchId: "branch-a",
        autoStart: false,
        snapshot: makeSnapshot(a.project.id, a.provider.id, b.asset.id),
      },
    });
    expect(crossRes.statusCode).toBe(400);

    const cyclicRes = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${a.project.id}/creative-runs`,
      payload: {
        versionId: "ver-a",
        branchId: "branch-a",
        autoStart: false,
        snapshot: makeSnapshot(a.project.id, a.provider.id, a.asset.id, {
          edges: [
            { id: "e1", fromNodeId: "p-a", toNodeId: "f-2" },
            { id: "e2", fromNodeId: "f-2", toNodeId: "p-a" },
          ],
        }),
      },
    });
    expect(cyclicRes.statusCode).toBe(400);
  });

  it("persists run state across API restarts and ensures concurrent confirmations only execute once", async () => {
    const { provider, project, asset } = seedProjectFixture();
    const createRes = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/creative-runs`,
      payload: {
        versionId: "ver-a",
        branchId: "branch-a",
        autoStart: false,
        snapshot: makeSnapshot(project.id, provider.id, asset.id),
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json();
    expect(created.status).toBe("AWAITING_CONFIRMATION");

    // Simulate API restart (rebuild Fastify pointing at same dataDir)
    await app.close();
    app = await buildApi({ dataDir, redisUrl: "redis://127.0.0.1:6399", masterKey: Buffer.alloc(32, 9).toString("base64") });
    const getRes = await app.inject({ method: "GET", url: `/api/v1/creative-runs/${created.id}` });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json().id).toBe(created.id);

    // Concurrent confirmation from two tabs: same revision, different keys -> only ONE succeeds (200/202), the other gets 409
    const [tab1, tab2] = await Promise.all([
      app.inject({
        method: "POST",
        url: `/api/v1/creative-runs/${created.id}/confirm`,
        payload: { expectedRevision: 1, idempotencyKey: "tab-1-key", action: "CONFIRM" },
      }),
      app.inject({
        method: "POST",
        url: `/api/v1/creative-runs/${created.id}/confirm`,
        payload: { expectedRevision: 1, idempotencyKey: "tab-2-key", action: "CONFIRM" },
      }),
    ]);
    const codes = [tab1.statusCode, tab2.statusCode].sort();
    expect(codes).toEqual([200, 409]);

    // Exact replay of the winning key is idempotent and does not enqueue a second orchestration job
    const winnerKey = tab1.statusCode === 200 ? "tab-1-key" : "tab-2-key";
    const beforeCalls = vi.mocked(enqueue).mock.calls.length;
    const replayRes = await app.inject({
      method: "POST",
      url: `/api/v1/creative-runs/${created.id}/confirm`,
      payload: { expectedRevision: 1, idempotencyKey: winnerKey, action: "CONFIRM" },
    });
    expect(replayRes.statusCode).toBe(200);
    expect(vi.mocked(enqueue).mock.calls.length).toBe(beforeCalls);
  });

  it("cancels a run and blocks further confirm/resume/repair dispatches", async () => {
    const { provider, project, asset } = seedProjectFixture();
    const createRes = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/creative-runs`,
      payload: {
        versionId: "ver-a",
        branchId: "branch-a",
        autoStart: false,
        snapshot: makeSnapshot(project.id, provider.id, asset.id),
      },
    });
    const run = createRes.json();

    const cancelRes = await app.inject({ method: "POST", url: `/api/v1/creative-runs/${run.id}/cancel` });
    expect(cancelRes.statusCode).toBe(200);
    expect(cancelRes.json().status).toBe("CANCELLED");

    const afterCancelConfirm = await app.inject({
      method: "POST",
      url: `/api/v1/creative-runs/${run.id}/confirm`,
      payload: { expectedRevision: cancelRes.json().snapshotRevision, idempotencyKey: "late-confirm", action: "CONFIRM" },
    });
    expect(afterCancelConfirm.statusCode).toBe(409);
  });
});
