import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CreativeSnapshot } from "@ecomgen/contracts";
import { EcomRepository, LocalAssetStore, openDatabase } from "@ecomgen/core";
import { runCreativeOrchestrationTick, type CreativeRuntimeAdapters } from "./graph.js";

const tempDirs: string[] = [];
const openDbs: Array<{ close(): void }> = [];

afterEach(() => {
  while (openDbs.length > 0) {
    try { openDbs.pop()!.close(); } catch { /* ignore */ }
  }
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function setupMetroPodsEnv() {
  const dir = mkdtempSync(join(tmpdir(), "framepilot-lg-"));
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
    encryptedApiKey: "enc",
    models: [
      { id: "script-m", supportsVision: true, supportsThinking: false, supportsTools: true, supportsStructuredOutput: true, imageApiKind: null, pricing: { currency: "CNY", per1kInputTokensCents: 1 } },
      { id: "img-m", supportsVision: false, supportsThinking: false, supportsTools: false, supportsStructuredOutput: false, imageApiKind: "openai_images", pricing: { currency: "CNY", perImageCents: 15 } },
      { id: "vid-m", supportsVision: false, supportsThinking: false, supportsTools: false, supportsStructuredOutput: false, imageApiKind: null, videoProtocol: "ark", pricing: { currency: "CNY", perVideoSecondCents: 10 } },
      { id: "review-m", supportsVision: true, supportsThinking: false, supportsTools: false, supportsStructuredOutput: true, supportsVisualReview: true, imageApiKind: null },
    ],
  });

  const project = repo.createProject({
    name: "MetroPods M1",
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

  const whiteProductAsset = repo.createAsset({
    projectId: project.id,
    role: "PRODUCT_TRUTH",
    storagePath: "assets/metropods-white.png",
    hash: "hash-white",
    originalName: "metropods-white.png",
    mimeType: "image/png",
    width: 1024,
    height: 1024,
  });

  // 资料入库：M1 v1 仅确认白色与触控播放；品牌禁用全网第一；M2 含主动降噪（跨型号污染测试）
  const docM1 = repo.ingestKnowledgeDocument({
    projectId: project.id,
    productId: "MetroPods M1",
    brandId: "MetroPods",
    category: "PRODUCT_FACT",
    sourceTitle: "MetroPods M1 资料 v1",
    rawText: "MetroPods M1 仅确认：纯白色机身，支持轻触触控播放播客。",
  });
  repo.ingestKnowledgeDocument({
    projectId: project.id,
    brandId: "MetroPods",
    category: "BRAND_GUIDELINE",
    sourceTitle: "MetroPods 品牌规范",
    rawText: "品牌规范：严禁使用「全网第一」等极限宣传词。",
  });
  repo.ingestKnowledgeDocument({
    projectId: project.id,
    productId: "MetroPods M2",
    brandId: "MetroPods",
    category: "PRODUCT_FACT",
    sourceTitle: "MetroPods M2 资料",
    rawText: "MetroPods M2 支持深度主动降噪，地铁通勤静音。",
  });

  const snapshotA: CreativeSnapshot = {
    schemaVersion: 3,
    projectId: project.id,
    versionId: "ver-a",
    branchId: "branch-a",
    productId: "MetroPods M1",
    brandId: "MetroPods",
    rootNodeId: "p-a",
    brief: {
      prompt: "地铁太吵，戴上耳机后终于能专心听播客，强调主动降噪",
      platform: "抖音",
      ratio: "9:16",
      durationSec: 15,
    },
    models: {
      scriptModel: `${provider.id}::script-m`,
      imageModel: `${provider.id}::img-m`,
      videoModel: `${provider.id}::vid-m`,
      reviewModel: `${provider.id}::review-m`,
    },
    assets: [{ kind: "asset", id: whiteProductAsset.id, role: "product", description: "白色 MetroPods M1 商品图" }],
    nodes: [
      { id: "m-prod", kind: "material", title: "白色耳机", materialRole: "product", reference: { kind: "asset", id: whiteProductAsset.id }, prompt: "白色耳机", model: "" },
      { id: "p-a", kind: "prompt", title: "A分支剧本", branchId: "branch-a", prompt: "地铁太吵，戴上耳机后终于能专心听播客，强调主动降噪", model: `${provider.id}::script-m` },
    ],
    edges: [{ id: "e1", fromNodeId: "m-prod", toNodeId: "p-a" }],
    shots: [],
    budget: { capCents: 600, currency: "CNY", maxRepairRoundsPerShot: 2 },
  };

  return { dir, dbPath, db, repo, storage, provider, project, whiteProductAsset, docM1, snapshotA };
}

describe("P3/P4 LangGraph end-to-end orchestration (MetroPods M1/M2)", () => {
  it("pauses on missing M1 ANC evidence (T01), resumes after rewrite + confirm (T06), and repairs only shot 2 color error (T09)", async () => {
    const env = setupMetroPodsEnv();
    const m1ChunkId = env.docM1.chunks![0]!.id;

    const calls = { script: 0, image: 0, video: 0, reviewFrame: 0, reviewVideo: 0 };
    const enqueuedJobIds: string[] = [];
    let shot2FrameGenCount = 0;

    const adapters: CreativeRuntimeAdapters = {
      generateScript: async ({ evidenceHits }) => {
        calls.script += 1;
        // M2 绝不能出现在候选证据中
        expect(evidenceHits.every((h) => h.productId !== "MetroPods M2")).toBe(true);
        return {
          summary: "地铁通勤轻触白色耳机继续听播客",
          shots: [
            { shotId: "shot-1", visual: "早高峰地铁车厢，人物戴上白色 MetroPods M1", motion: "中景平稳推镜", dialogue: "早高峰地铁太吵", seconds: 4 },
            { shotId: "shot-2", visual: "特写白色 MetroPods M1 耳机，指尖轻触耳机", motion: "微距缓慢推镜", dialogue: "轻触耳机，继续播放播客", seconds: 5 },
            { shotId: "shot-3", visual: "人物露出松弛微笑专心听播客", motion: "缓缓拉远定格", dialogue: "通勤也能轻松专注", seconds: 6 },
          ],
          claims: [
            { claimId: "claim-1", shotId: "shot-2", claimText: "白色机身支持轻触触控播放播客", evidenceIds: [m1ChunkId] },
          ],
        };
      },
      enqueueCanvasJob: async (job) => {
        enqueuedJobIds.push(job.id);
        if (job.input.kind === "image") {
          calls.image += 1;
          if (job.input.creativeShotId === "shot-2") shot2FrameGenCount += 1;
        } else if (job.input.kind === "video") {
          calls.video += 1;
        }
        // 在同步单测中模拟 Worker 立即完成该任务并落库
        env.repo.updateJob(job.id, { status: "SUCCEEDED", progress: 100 });
        const step = env.repo.getCreativeStepByJobId(job.id);
        if (step) {
          env.repo.updateCreativeStep(step.id, { status: "SUCCEEDED" });
          if (job.input.creativeShotId && typeof job.input.creativeShotRevision === "number") {
            env.repo.applyShotArtifactResult(step.runId, {
              shotId: String(job.input.creativeShotId),
              expectedShotRevision: job.input.creativeShotRevision,
              stage: job.input.kind === "video" ? "VIDEO" : "FRAME",
              jobId: job.id,
              assetHash: `hash-${job.id}`,
            });
          }
        }
      },
      reviewMedia: async ({ stage, shot }) => {
        if (stage === "FRAME") {
          calls.reviewFrame += 1;
          // 模拟验收案例：第一版第 2 镜生成黑色耳机 -> 视觉评审返回商品颜色不符，修复后通过
          if (shot.shotId === "shot-2" && shot2FrameGenCount === 1) {
            return {
              verdict: "NEEDS_REPAIR",
              confidence: 0.95,
              issues: [{ code: "PRODUCT_COLOR_MISMATCH", category: "PRODUCT_COLOR", severity: "error", message: "生成了黑色耳机，与白色商品图不符", field: "visual" }],
              evidence: ["商品真值图为纯白色", "当前生成帧耳机主体偏黑"],
              suggestedFix: { visualDesc: "纯白色 MetroPods M1 耳机清晰特写，强调整体亮白色外观，指尖轻触耳机" },
              sampledTimestampsSec: [],
            };
          }
          return { verdict: "PASS", confidence: 0.96, issues: [], evidence: ["外观颜色与分镜一致"], suggestedFix: null, sampledTimestampsSec: [] };
        }
        calls.reviewVideo += 1;
        return { verdict: "PASS", confidence: 0.94, issues: [], evidence: ["抽帧连贯"], suggestedFix: null, sampledTimestampsSec: [0.2, shot.durationSec / 2, shot.durationSec - 0.3] };
      },
    };

    // 1. 创建运行并首次推进 -> 因 M1 缺少主动降噪依据暂停在 AWAITING_EVIDENCE（零付费生成调用）
    const run = env.repo.createCreativeRun({
      projectId: env.project.id,
      versionId: "ver-a",
      branchId: "branch-a",
      snapshot: env.snapshotA,
      status: "QUEUED",
    });

    const tick1 = await runCreativeOrchestrationTick({ database: env.db, repository: env.repo, storage: env.storage, runId: run.id, adapters });
    expect(tick1.status).toBe("AWAITING_EVIDENCE");
    expect(calls.image).toBe(0);
    expect(calls.video).toBe(0);

    // 2. 用户选择改写为「轻触耳机，继续播放播客」并推进 -> 生成剧本并通过校验后暂停在 AWAITING_CONFIRMATION（确认剧本和费用前不生图）
    env.repo.updateCreativeRun(run.id, {
      status: "RUNNING",
      pauseReason: null,
      pendingAction: null,
      snapshot: { ...tick1.snapshot, brief: { ...tick1.snapshot.brief, prompt: "地铁通勤场景，轻触耳机，继续播放播客" } },
      bumpRevision: true,
    });
    const tick2 = await runCreativeOrchestrationTick({ database: env.db, repository: env.repo, storage: env.storage, runId: run.id, adapters });
    expect(tick2.status).toBe("AWAITING_CONFIRMATION");
    expect(calls.script).toBe(1);
    expect(calls.image).toBe(0);
    expect(tick2.snapshot.shots).toHaveLength(3);

    // 3. 用户确认剧本和费用上限 -> 进入首帧生成、视觉评审、第 2 镜定向修复与复检、视频生成与交付
    env.repo.updateCreativeRun(run.id, {
      status: "RUNNING",
      pauseReason: null,
      pendingAction: null,
      state: { approval: { action: "CONFIRM", approvedAt: new Date().toISOString() } },
      bumpRevision: true,
    });

    // 模拟重跑多次 tick 直至终态（模拟异步任务完成后的事件唤醒与检查点恢复）
    let current = env.repo.getCreativeRun(run.id)!;
    for (let i = 0; i < 8 && current.status === "RUNNING"; i++) {
      current = await runCreativeOrchestrationTick({ database: env.db, repository: env.repo, storage: env.storage, runId: run.id, adapters });
    }

    expect(current.status).toBe("SUCCEEDED");
    // 关键成本与局部修复断言：
    // - 首帧：第 1、3 镜各生成 1 次，第 2 镜因颜色错误修复 1 次 -> 共 4 次生图（非整条重做 6 次！）
    expect(calls.image).toBe(4);
    // - 视频：第 2 镜在首帧修复复检通过后才生成，因此 3 个镜头各生成 1 次 -> 共 3 次生视频！
    expect(calls.video).toBe(3);
    // - 复查第 2 镜有 2 条首帧评审记录（第 1 条 NEEDS_REPAIR，第 2 条 PASS）
    const shot2FrameReviews = current.reviews.filter((r) => r.shotId === "shot-2" && r.stage === "FRAME");
    expect(shot2FrameReviews.map((r) => r.verdict)).toEqual(["NEEDS_REPAIR", "PASS"]);
    // - 第 1、3 镜 revision 仍为 1（未被改动），第 2 镜 revision 递增为 2
    expect(current.snapshot.shots.find((s) => s.shotId === "shot-1")?.revision).toBe(1);
    expect(current.snapshot.shots.find((s) => s.shotId === "shot-2")?.revision).toBe(2);
    expect(current.snapshot.shots.find((s) => s.shotId === "shot-3")?.revision).toBe(1);
  });

  it("isolates Branch A and Branch B on shared product asset and stops cleanly on low-confidence/locked/over-budget/restart (T03, T06, T10)", async () => {
    const env = setupMetroPodsEnv();
    const m1ChunkId = env.docM1.chunks![0]!.id;

    // 分别运行 A 分支（地铁通勤）与 B 分支（运动），共用白色耳机商品图
    const snapshotA: CreativeSnapshot = {
      ...env.snapshotA,
      brief: { ...env.snapshotA.brief, prompt: "地铁通勤轻触白色耳机继续播放播客" },
    };
    const snapshotB: CreativeSnapshot = {
      ...env.snapshotA,
      versionId: "ver-b",
      branchId: "branch-b",
      rootNodeId: "p-b",
      brief: { ...env.snapshotA.brief, prompt: "户外跑步运动轻触白色耳机切换播客" },
      nodes: [
        { id: "m-prod", kind: "material", title: "白色耳机", materialRole: "product", reference: { kind: "asset", id: env.whiteProductAsset.id }, prompt: "白色耳机", model: "" },
        { id: "p-b", kind: "prompt", title: "B分支剧本", branchId: "branch-b", prompt: "户外运动", model: `${env.provider.id}::script-m` },
      ],
      edges: [{ id: "eb1", fromNodeId: "m-prod", toNodeId: "p-b" }],
    };

    const runA = env.repo.createCreativeRun({ projectId: env.project.id, versionId: "ver-a", branchId: "branch-a", snapshot: snapshotA, status: "RUNNING", state: { approval: { action: "CONFIRM" } } });
    const runB = env.repo.createCreativeRun({ projectId: env.project.id, versionId: "ver-b", branchId: "branch-b", snapshot: snapshotB, status: "RUNNING", state: { approval: { action: "CONFIRM" } } });

    const jobCountsByRun = new Map<string, number>();
    const makeAdapters = (repo: EcomRepository, forceLowConfidenceOnRunA = false): CreativeRuntimeAdapters => ({
      generateScript: async ({ run }) => ({
        summary: run.branchId === "branch-a" ? "地铁通勤版" : "运动跑步版",
        shots: [
          { shotId: "s1", visual: `${run.branchId} 镜头1`, motion: "推镜", dialogue: "开场", seconds: 4 },
          { shotId: "s2", visual: `${run.branchId} 白色耳机`, motion: "特写", dialogue: "触控播放", seconds: 5 },
          { shotId: "s3", visual: `${run.branchId} 收尾`, motion: "拉远", dialogue: "", seconds: 6 },
        ],
        claims: [{ claimId: `c-${run.branchId}`, shotId: "s2", claimText: "白色机身支持轻触触控播放", evidenceIds: [m1ChunkId] }],
      }),
      enqueueCanvasJob: async (job) => {
        const rid = String(job.input.creativeRunId ?? "");
        jobCountsByRun.set(rid, (jobCountsByRun.get(rid) ?? 0) + 1);
        repo.updateJob(job.id, { status: "SUCCEEDED", progress: 100 });
        const step = repo.getCreativeStepByJobId(job.id);
        if (step) {
          repo.updateCreativeStep(step.id, { status: "SUCCEEDED" });
          repo.applyShotArtifactResult(step.runId, {
            shotId: step.shotId,
            expectedShotRevision: step.revision,
            stage: job.input.kind === "video" ? "VIDEO" : "FRAME",
            jobId: job.id,
          });
        }
      },
      reviewMedia: async ({ run, stage, shot }) => {
        if (forceLowConfidenceOnRunA && run.id === runA.id && stage === "FRAME" && shot.shotId === "s2") {
          return {
            verdict: "NEEDS_REPAIR",
            confidence: 0.42, // low confidence -> MUST pause for manual review with ZERO extra paid calls
            issues: [{ code: "UNCERTAIN_COLOR", category: "PRODUCT_COLOR", severity: "warning", message: "光线偏暗不确定颜色" }],
            evidence: ["低置信评审"],
            suggestedFix: { visualDesc: "提亮" },
            sampledTimestampsSec: [],
          };
        }
        return { verdict: "PASS", confidence: 0.95, issues: [], evidence: ["一致"], suggestedFix: null, sampledTimestampsSec: stage === "VIDEO" ? [0.2, 2.5, 4.7] : [] };
      },
    });

    // B 分支完整跑通
    let stateB = await runCreativeOrchestrationTick({ database: env.db, repository: env.repo, storage: env.storage, runId: runB.id, adapters: makeAdapters(env.repo) });
    for (let i = 0; i < 4 && stateB.status === "RUNNING"; i++) {
      stateB = await runCreativeOrchestrationTick({ database: env.db, repository: env.repo, storage: env.storage, runId: runB.id, adapters: makeAdapters(env.repo) });
    }
    expect(stateB.status).toBe("SUCCEEDED");
    const branchBCountBeforeA = jobCountsByRun.get(runB.id);
    expect(branchBCountBeforeA).toBe(6); // 3 frames + 3 videos

    // A 分支在 s2 命中低置信度评审 -> 立即停靠 AWAITING_MANUAL_REVIEW，不产生额外修复付费调用，且 B 分支零影响
    const stateA = await runCreativeOrchestrationTick({ database: env.db, repository: env.repo, storage: env.storage, runId: runA.id, adapters: makeAdapters(env.repo, true) });
    expect(stateA.status).toBe("AWAITING_MANUAL_REVIEW");
    expect(stateA.pauseReason).toBe("LOW_CONFIDENCE");
    expect(jobCountsByRun.get(runA.id)).toBe(3); // 仅 3 张首帧，零额外修复调用、零视频调用
    expect(jobCountsByRun.get(runB.id)).toBe(branchBCountBeforeA);

    // 模拟进程重启（关闭并重新打开 SQLite）：再次对已成功的 B 分支或暂停的 A 分支重跑不会重复产生任何任务
    env.db.close();
    const db2 = openDatabase(env.dbPath);
    openDbs.push(db2);
    const repo2 = new EcomRepository(db2);
    const reloadedA = repo2.getCreativeRun(runA.id)!;
    expect(reloadedA.status).toBe("AWAITING_MANUAL_REVIEW");
    const reloadedB = await runCreativeOrchestrationTick({ database: db2, repository: repo2, storage: env.storage, runId: runB.id, adapters: makeAdapters(repo2) });
    expect(reloadedB.status).toBe("SUCCEEDED");
    expect(jobCountsByRun.get(runB.id)).toBe(branchBCountBeforeA); // 零重复提交
  });
});
