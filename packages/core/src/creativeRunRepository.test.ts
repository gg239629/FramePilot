import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CreativeSnapshot } from "@ecomgen/contracts";
import {
  EcomRepository,
  EXTERNAL_REQUEST_STARTED,
  LocalAssetStore,
  openDatabase,
  submitCanvasJob,
} from "./index.js";

const tempDirs: string[] = [];
const openDbs: Array<{ close(): void }> = [];

function createTestEnv() {
  const dir = mkdtempSync(join(tmpdir(), "framepilot-p0-"));
  tempDirs.push(dir);
  const dbPath = join(dir, "ecomgen.sqlite");
  const db = openDatabase(dbPath);
  openDbs.push(db);
  const repo = new EcomRepository(db);
  const storage = new LocalAssetStore(dir);
  const provider = repo.saveProvider({
    name: "Mock Provider",
    baseUrl: "https://mock.local/v1",
    reasoningProtocol: "openai",
    encryptedApiKey: "enc-key",
    models: [
      { id: "script-m", supportsVision: true, supportsThinking: false, supportsTools: true, supportsStructuredOutput: true, imageApiKind: null },
      { id: "img-m", supportsVision: false, supportsThinking: false, supportsTools: false, supportsStructuredOutput: false, imageApiKind: "openai_images", pricing: { currency: "CNY", perImageCents: 15 } },
      { id: "vid-m", supportsVision: false, supportsThinking: false, supportsTools: false, supportsStructuredOutput: false, imageApiKind: null, videoProtocol: "ark", pricing: { currency: "CNY", perVideoSecondCents: 20 } },
    ],
  });
  const project = repo.createProject({
    name: "MetroPods M1",
    category: "audio",
    productDescription: "白色真无线耳机",
    verifiedFacts: ["白色机身", "触控播放"],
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
  const asset = repo.createAsset({
    projectId: project.id,
    role: "PRODUCT_TRUTH",
    storagePath: "assets/white-earbuds.png",
    hash: "hash-white-earbuds",
    originalName: "white-earbuds.png",
    mimeType: "image/png",
    width: null,
    height: null,
  });
  const snapshot: CreativeSnapshot = {
    schemaVersion: 3,
    projectId: project.id,
    versionId: "ver-a",
    branchId: "branch-a",
    productId: "MetroPods M1",
    brandId: "MetroPods",
    rootNodeId: "node-prompt-a",
    brief: {
      prompt: "地铁太吵，戴上耳机后终于能专心听播客",
      platform: "抖音",
      ratio: "9:16",
      durationSec: 15,
    },
    models: {
      scriptModel: `${provider.id}::script-m`,
      imageModel: `${provider.id}::img-m`,
      videoModel: `${provider.id}::vid-m`,
    },
    assets: [{ kind: "asset", id: asset.id, role: "product", description: "白色耳机商品图" }],
    nodes: [
      { id: "node-prod", kind: "material", title: "商品素材", materialRole: "product", reference: { kind: "asset", id: asset.id }, prompt: "白色耳机", model: "" },
      { id: "node-prompt-a", kind: "prompt", title: "A分支剧本", branchId: "branch-a", prompt: "地铁通勤", model: `${provider.id}::script-m` },
      { id: "node-frame-2", kind: "text2img", title: "镜头 2", branchId: "branch-a", shotId: "shot-2", prompt: "白色耳机特写", model: `${provider.id}::img-m` },
      { id: "node-vid-2", kind: "img2vid", title: "镜头 2 视频", branchId: "branch-a", shotId: "shot-2", prompt: "缓推镜头", model: `${provider.id}::vid-m`, durationSec: 5 },
    ],
    edges: [
      { id: "e1", fromNodeId: "node-prod", toNodeId: "node-prompt-a" },
      { id: "e2", fromNodeId: "node-prompt-a", toNodeId: "node-frame-2" },
      { id: "e3", fromNodeId: "node-frame-2", toNodeId: "node-vid-2" },
    ],
    shots: [
      { shotId: "shot-1", revision: 1, durationSec: 4, visualDesc: "地铁车厢", motionPrompt: "平稳推镜", dialogue: "地铁太吵" },
      { shotId: "shot-2", revision: 1, durationSec: 5, visualDesc: "白色耳机特写", motionPrompt: "缓推镜头", dialogue: "轻触耳机" },
      { shotId: "shot-3", revision: 1, durationSec: 6, visualDesc: "专注听播客", motionPrompt: "环绕慢推", dialogue: "继续播放播客" },
    ],
    budget: { capCents: 500, currency: "CNY", maxRepairRoundsPerShot: 2 },
  };
  return { dir, dbPath, db, repo, storage, provider, project, asset, snapshot };
}

afterEach(() => {
  while (openDbs.length > 0) {
    try { openDbs.pop()!.close(); } catch { /* already closed */ }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("P0 creative run persistence and recovery", () => {
  it("creates immutable run snapshots and recovers cleanly after database reopen", () => {
    const env = createTestEnv();
    const run = env.repo.createCreativeRun({
      projectId: env.project.id,
      versionId: "ver-a",
      branchId: "branch-a",
      snapshot: env.snapshot,
      status: "AWAITING_CONFIRMATION",
      pauseReason: "CONFIRM_SCRIPT_AND_BUDGET",
    });

    expect(run.snapshotRevision).toBe(1);
    expect(run.branchId).toBe("branch-a");
    expect(env.repo.listCreativeRunSnapshots(run.id)).toHaveLength(1);
    env.db.close();

    // Reopen database (simulates server restart / browser refresh)
    const reopenedDb = openDatabase(env.dbPath);
    const reopenedRepo = new EcomRepository(reopenedDb);
    const loaded = reopenedRepo.getCreativeRun(run.id);
    expect(loaded).toBeDefined();
    expect(loaded?.status).toBe("AWAITING_CONFIRMATION");
    expect(loaded?.snapshot.shots[1]?.shotId).toBe("shot-2");
    expect(loaded?.budget.capCents).toBe(500);
    reopenedDb.close();
  });

  it("enforces unique logical step mapping, atomic job+budget+outbox write, and recovery without duplicate jobs", () => {
    const env = createTestEnv();
    const run = env.repo.createCreativeRun({
      projectId: env.project.id,
      versionId: "ver-a",
      branchId: "branch-a",
      snapshot: env.snapshot,
      status: "RUNNING",
    });

    const first = submitCanvasJob({
      database: env.db,
      repository: env.repo,
      storage: env.storage,
      projectId: env.project.id,
      input: {
        kind: "image",
        providerId: env.provider.id,
        modelId: "img-m",
        prompt: "白色耳机特写",
        ratio: "9:16",
        duration: 5,
        platform: "抖音",
        references: [{ kind: "asset", id: env.asset.id, role: "product", description: "白色耳机" }],
        runId: run.id,
      },
      creativeStep: {
        runId: run.id,
        nodeId: "node-frame-2",
        shotId: "shot-2",
        revision: 1,
        step: "GENERATE_FRAME",
        attempt: 1,
        estimatedAmountCents: 15,
        currency: "CNY",
      },
    });

    // Re-submitting the same logical step reuses the exact same job & step (no second job, no double reserve)
    const second = submitCanvasJob({
      database: env.db,
      repository: env.repo,
      storage: env.storage,
      projectId: env.project.id,
      input: {
        kind: "image",
        providerId: env.provider.id,
        modelId: "img-m",
        prompt: "白色耳机特写",
        ratio: "9:16",
        duration: 5,
        platform: "抖音",
        references: [{ kind: "asset", id: env.asset.id, role: "product", description: "白色耳机" }],
        runId: run.id,
      },
      creativeStep: {
        runId: run.id,
        nodeId: "node-frame-2",
        shotId: "shot-2",
        revision: 1,
        step: "GENERATE_FRAME",
        attempt: 1,
        estimatedAmountCents: 15,
        currency: "CNY",
      },
    });

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
    expect(second.step?.id).toBe(first.step?.id);

    // Outbox recovery finds the un-enqueued step and marks it enqueued
    const pending = env.repo.listPendingCreativeStepEnqueues();
    expect(pending.map((item) => item.jobId)).toEqual([first.job.id]);
    env.repo.markCreativeStepEnqueued(first.step!.id);
    expect(env.repo.listPendingCreativeStepEnqueues()).toHaveLength(0);

    // Budget ledger reserved exactly once
    const updatedRun = env.repo.getCreativeRun(run.id)!;
    expect(updatedRun.budget.reservedCents).toBe(15);
    expect(updatedRun.budget.entries).toHaveLength(1);
    env.db.close();
  });

  it("handles idempotent confirmation with optimistic revision concurrency", () => {
    const env = createTestEnv();
    const run = env.repo.createCreativeRun({
      projectId: env.project.id,
      versionId: "ver-a",
      branchId: "branch-a",
      snapshot: env.snapshot,
      status: "AWAITING_CONFIRMATION",
    });

    const first = env.repo.recordIdempotentAction({
      runId: run.id,
      operation: "CONFIRM",
      idempotencyKey: "confirm-k1",
      expectedRevision: 1,
      apply: (current) => ({
        run: env.repo.updateCreativeRun(current.id, { status: "RUNNING", pauseReason: null, bumpRevision: true })!,
        result: { confirmed: true },
      }),
    });
    expect(first.kind).toBe("applied");

    // Duplicate confirm with same key returns cached response without bumping revision again
    const replay = env.repo.recordIdempotentAction({
      runId: run.id,
      operation: "CONFIRM",
      idempotencyKey: "confirm-k1",
      expectedRevision: 1,
      apply: () => {
        throw new Error("must not re-execute");
      },
    });
    expect(replay.kind).toBe("replayed");
    expect(env.repo.getCreativeRun(run.id)?.snapshotRevision).toBe(2);

    // Second browser with different key and stale expectedRevision=1 gets conflict
    const conflict = env.repo.recordIdempotentAction({
      runId: run.id,
      operation: "CONFIRM",
      idempotencyKey: "confirm-k2",
      expectedRevision: 1,
      apply: () => {
        throw new Error("must not apply on stale revision");
      },
    });
    expect(conflict.kind).toBe("conflict");
    env.db.close();
  });

  it("prevents stale async callbacks from overwriting a newer shot revision while keeping them inspectable", () => {
    const env = createTestEnv();
    const run = env.repo.createCreativeRun({
      projectId: env.project.id,
      versionId: "ver-a",
      branchId: "branch-a",
      snapshot: env.snapshot,
      status: "RUNNING",
    });

    // User edits shot-2 while revision 1 frame job is still running -> shot-2 advances to revision 2
    const edited = env.repo.patchCreativeRunShot(run.id, "shot-2", {
      expectedRevision: 1,
      visualDesc: "升级版白色耳机微距特写",
    });
    expect(edited.kind).toBe("updated");
    expect(edited.kind === "updated" && edited.shot.revision).toBe(2);

    // Late callback from revision=1 must NOT overwrite revision=2 frameJobId
    const staleResult = env.repo.applyShotArtifactResult(run.id, {
      shotId: "shot-2",
      expectedShotRevision: 1,
      stage: "FRAME",
      jobId: "11111111-1111-4111-8111-111111111111",
    });
    expect(staleResult.applied).toBe(false);
    expect(staleResult.stale).toBe(true);

    const loaded = env.repo.getCreativeRun(run.id)!;
    const shot2 = loaded.snapshot.shots.find((s) => s.shotId === "shot-2")!;
    expect(shot2.revision).toBe(2);
    expect(shot2.frameJobId ?? null).toBeNull();
    expect(Array.isArray((loaded.state as { staleArtifacts?: unknown[] }).staleArtifacts)).toBe(true);
    expect((loaded.state as { staleArtifacts: Array<{ jobId: string }> }).staleArtifacts[0]?.jobId).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
    env.db.close();
  });

  it("recovers running video jobs with providerTaskId while pausing EXTERNAL_REQUEST_STARTED runs for manual review", () => {
    const env = createTestEnv();
    const runA = env.repo.createCreativeRun({
      projectId: env.project.id,
      versionId: "ver-a",
      branchId: "branch-a",
      snapshot: env.snapshot,
      status: "RUNNING",
    });
    const runB = env.repo.createCreativeRun({
      projectId: env.project.id,
      versionId: "ver-b",
      branchId: "branch-b",
      snapshot: { ...env.snapshot, versionId: "ver-b", branchId: "branch-b" },
      status: "RUNNING",
    });

    // Job A: already got remote providerTaskId before crash -> recover to QUEUED preserving providerTaskId
    const subA = submitCanvasJob({
      database: env.db,
      repository: env.repo,
      storage: env.storage,
      projectId: env.project.id,
      input: {
        kind: "video",
        providerId: env.provider.id,
        modelId: "vid-m",
        prompt: "缓推镜头",
        ratio: "9:16",
        duration: 5,
        platform: "抖音",
        source: { kind: "asset", id: env.asset.id },
        runId: runA.id,
      },
      creativeStep: { runId: runA.id, nodeId: "node-vid-2", shotId: "shot-2", revision: 1, step: "GENERATE_VIDEO", attempt: 1 },
    });
    env.repo.updateJob(subA.job.id, { status: "RUNNING", providerTaskId: "ark-task-777" });

    // Job B: crashed after EXTERNAL_REQUEST_STARTED before getting providerTaskId -> pause for manual review
    const subB = submitCanvasJob({
      database: env.db,
      repository: env.repo,
      storage: env.storage,
      projectId: env.project.id,
      input: {
        kind: "video",
        providerId: env.provider.id,
        modelId: "vid-m",
        prompt: "运动跟拍",
        ratio: "9:16",
        duration: 5,
        platform: "抖音",
        source: { kind: "asset", id: env.asset.id },
        runId: runB.id,
      },
      creativeStep: { runId: runB.id, nodeId: "node-vid-2", shotId: "shot-2", revision: 1, step: "GENERATE_VIDEO", attempt: 1 },
    });
    env.repo.updateJob(subB.job.id, { status: "RUNNING", providerTaskId: EXTERNAL_REQUEST_STARTED });

    const recovered = env.repo.recoverInterruptedJobs();
    expect(recovered.map((j) => j.id)).toEqual([subA.job.id]);
    expect(env.repo.getJob(subA.job.id)?.providerTaskId).toBe("ark-task-777");
    expect(env.repo.getJob(subB.job.id)?.status).toBe("FAILED");
    expect(env.repo.getJob(subB.job.id)?.retryable).toBe(false);
    expect(env.repo.getCreativeRun(runB.id)?.status).toBe("AWAITING_MANUAL_REVIEW");
    expect(env.repo.getCreativeRun(runB.id)?.pauseReason).toBe("EXTERNAL_SUBMIT_UNCERTAIN");
    env.db.close();
  });
});
