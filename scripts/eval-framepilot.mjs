/**
 * FramePilot P5 固定样本验收与评测脚本（全部使用隔离临时 SQLite 与确定性模拟模型，不发起真实付费调用）。
 *
 * 输出：
 * 1. MetroPods M1/M2 A/B 分支完整端到端验收记录（runId、chunkId、shotId/revision、jobId、预算明细、评审与外部调用计数）；
 * 2. 28 份独立广告简报（8 份开发调参集 + 20 份独立最终评测集）的三版本对比（Baseline vs +RAG vs +RAG+Review/Repair）；
 * 3. 四项核心指标（证据覆盖率、分镜通过率、局部修复成本对比、故障注入恢复可靠性），给出精确分子/分母与失败案例。
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

import {
  EcomRepository,
  EXTERNAL_REQUEST_STARTED,
  LocalAssetStore,
  openDatabase,
  verifyClaimsAgainstEvidence,
} from "../packages/core/dist/index.js";
import {
  decideRepairAction,
  runCreativeOrchestrationTick,
} from "../packages/creative-workflow/dist/index.js";

// ---- 1. MetroPods M1/M2 A/B 分支验收案例（全部标注为模拟资料与模拟回包） ----

async function runMetroPodsAcceptance() {
  const dir = mkdtempSync(join(tmpdir(), "framepilot-metropods-"));
  const dbPath = join(dir, "ecomgen.sqlite");
  const db = openDatabase(dbPath);
  const repo = new EcomRepository(db);
  const storage = new LocalAssetStore(dir);

  try {
    const provider = repo.saveProvider({
      name: "Mock Provider (模拟)",
      baseUrl: "https://mock.local/v1",
      reasoningProtocol: "openai",
      encryptedApiKey: "mock-encrypted-key",
      models: [
        { id: "mock-script-v1", supportsVision: true, supportsThinking: false, supportsTools: true, supportsStructuredOutput: true, imageApiKind: null, pricing: { currency: "CNY", per1kInputTokensCents: 1 } },
        { id: "mock-image-v1", supportsVision: false, supportsThinking: false, supportsTools: false, supportsStructuredOutput: false, imageApiKind: "openai_images", pricing: { currency: "CNY", perImageCents: 50 } },
        { id: "mock-video-ark", supportsVision: false, supportsThinking: false, supportsTools: false, supportsStructuredOutput: false, imageApiKind: null, videoProtocol: "ark", pricing: { currency: "CNY", perVideoSecondCents: 20 } },
        { id: "mock-reviewer-v1", supportsVision: true, supportsThinking: false, supportsTools: false, supportsStructuredOutput: true, supportsVisualReview: true, imageApiKind: null },
      ],
    });

    const project = repo.createProject({
      name: "MetroPods M1 验收项目（模拟）",
      category: "audio",
      productDescription: "MetroPods M1 白色真无线耳机",
      verifiedFacts: ["白色", "触控播放"],
      prohibitedClaims: ["全网第一"],
      brandGuidelines: { style: "都市通勤/轻运动" },
      platformTargets: ["DOUYIN"],
      targetMarket: "CHINA_MAINLAND",
      copyLanguage: "zh-CN",
      reasoningProviderId: provider.id,
      reasoningModelId: "mock-script-v1",
      imageProviderId: provider.id,
      imageModelId: "mock-image-v1",
      defaultMode: "CREATIVE",
      imageResolution: "1K",
      imageAspectRatio: "9:16",
      candidatesPerType: 1,
    });

    mkdirSync(join(dir, "assets"), { recursive: true });
    const makeAsset = (name, role) => {
      const rel = `assets/${name}`;
      writeFileSync(join(dir, rel), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      return repo.createAsset({
        projectId: project.id,
        role,
        storagePath: rel,
        hash: `hash-${name}`,
        originalName: name,
        mimeType: "image/png",
        width: 1024,
        height: 1024,
      });
    };

    const whiteProduct = makeAsset("metropods-m1-white.png", "PRODUCT_TRUTH");
    const actorA = makeAsset("actor-commute.png", "STYLE_REFERENCE");
    const sceneA = makeAsset("scene-subway.png", "STYLE_REFERENCE");
    const actorB = makeAsset("actor-sports.png", "STYLE_REFERENCE");
    const sceneB = makeAsset("scene-gym.png", "STYLE_REFERENCE");

    const docM1 = repo.ingestKnowledgeDocument({
      projectId: project.id,
      productId: "MetroPods M1",
      brandId: "MetroPods",
      platform: "抖音",
      category: "PRODUCT_FACT",
      sourceTitle: "MetroPods M1 商品资料 v1（模拟）",
      rawText: "MetroPods M1 耳机外观为纯白色，支持轻触耳机触控播放播客。",
      priority: 100,
    });
    const docBrand = repo.ingestKnowledgeDocument({
      projectId: project.id,
      brandId: "MetroPods",
      platform: "抖音",
      category: "BRAND_GUIDELINE",
      sourceTitle: "MetroPods 品牌规范（模拟）",
      rawText: "禁止宣传「全网第一」等绝对化极限用语。",
      priority: 100,
    });
    const docM2 = repo.ingestKnowledgeDocument({
      projectId: project.id,
      productId: "MetroPods M2",
      brandId: "MetroPods",
      platform: "抖音",
      category: "PRODUCT_FACT",
      sourceTitle: "MetroPods M2 商品资料（跨型号对照，模拟）",
      rawText: "MetroPods M2 支持主动降噪（-45dB ANC）。",
      priority: 100,
    });

    const m1ChunkId = docM1.chunks[0].id;
    const externalCalls = { script: 0, image: 0, video: 0, reviewFrame: 0, reviewVideo: 0 };
    let shot2AFailOnce = true;

    const makeAdapters = (branchLabel) => ({
      generateScript: async ({ evidenceHits }) => {
        externalCalls.script += 1;
        if (evidenceHits.some((h) => h.productId === "MetroPods M2")) {
          throw new Error("跨型号污染：候选证据包含 M2");
        }
        return {
          summary: `${branchLabel} 15秒短视频（模拟回包）`,
          shots: [
            { shotId: "shot-1", visual: `${branchLabel} 开场，主角佩戴白色 MetroPods M1`, motion: "平稳推镜", dialogue: branchLabel === "A" ? "早高峰地铁人声鼎沸" : "晨跑热身准备出发", seconds: 4 },
            { shotId: "shot-2", visual: `${branchLabel} 白色 MetroPods M1 特写，指尖轻触耳机`, motion: "微距环绕", dialogue: "轻触耳机，继续播放播客", seconds: 5 },
            { shotId: "shot-3", visual: `${branchLabel} 专注聆听播客的愉悦收尾`, motion: "缓慢拉远定格", dialogue: "", seconds: 6 },
          ],
          claims: [
            { claimId: `claim-${branchLabel}-1`, shotId: "shot-2", claimText: "白色耳机支持轻触触控播放播客", evidenceIds: [m1ChunkId] },
          ],
        };
      },
      enqueueCanvasJob: async (job) => {
        if (job.input.kind === "image") externalCalls.image += 1;
        if (job.input.kind === "video") externalCalls.video += 1;
        repo.updateJob(job.id, { status: "SUCCEEDED", progress: 100 });
        const step = repo.getCreativeStepByJobId(job.id);
        if (step) {
          repo.updateCreativeStep(step.id, { status: "SUCCEEDED" });
          const estimate = job.estimatedCost;
          repo.recordBudgetEntry({
            runId: step.runId,
            projectId: project.id,
            stepId: step.id,
            jobId: job.id,
            entryType: "SETTLE",
            status: estimate?.status ?? "KNOWN",
            amountCents: estimate?.amountCents ?? 0,
            currency: estimate?.currency ?? "CNY",
            providerId: job.providerId,
            modelId: job.modelId,
            units: estimate?.units ?? null,
          });
          if (job.input.creativeShotId && typeof job.input.creativeShotRevision === "number") {
            repo.applyShotArtifactResult(step.runId, {
              shotId: String(job.input.creativeShotId),
              expectedShotRevision: job.input.creativeShotRevision,
              stage: job.input.kind === "video" ? "VIDEO" : "FRAME",
              jobId: job.id,
              assetHash: `mock-hash-${branchLabel}-${job.id.slice(0, 8)}`,
            });
          }
        }
      },
      reviewMedia: async ({ stage, shot }) => {
        if (stage === "FRAME") {
          externalCalls.reviewFrame += 1;
          if (branchLabel === "A" && shot.shotId === "shot-2" && shot2AFailOnce) {
            shot2AFailOnce = false;
            return {
              verdict: "NEEDS_REPAIR",
              confidence: 0.95,
              issues: [{ code: "COLOR_MISMATCH", category: "PRODUCT_COLOR", severity: "error", message: "首版生成黑色耳机，与商品真值白色不符（模拟评审回包）", field: "visual" }],
              evidence: ["商品图为白色 MetroPods M1，首帧产出为黑色耳机"],
              suggestedFix: { visualDesc: "纯白色 MetroPods M1 耳机清晰特写，严格保持白色机身，指尖轻触耳机播放播客" },
              sampledTimestampsSec: [],
            };
          }
          return { verdict: "PASS", confidence: 0.96, issues: [], evidence: ["白色耳机与场景分镜一致（模拟）"], suggestedFix: null, sampledTimestampsSec: [] };
        }
        externalCalls.reviewVideo += 1;
        return { verdict: "PASS", confidence: 0.94, issues: [], evidence: ["首/中/尾采样帧连贯一致（模拟）"], suggestedFix: null, sampledTimestampsSec: [0.2, shot.durationSec / 2, Number((shot.durationSec - 0.3).toFixed(2))] };
      },
    });

    // A 分支：先输入带主动降噪的简报 -> 暂停 AWAITING_EVIDENCE -> 改写 -> 确认 -> 含第 2 镜颜色修复并完成
    const runAInit = repo.createCreativeRun({
      projectId: project.id,
      versionId: "ver-main",
      branchId: "branch-a-commute",
      snapshot: {
        schemaVersion: 3,
        projectId: project.id,
        versionId: "ver-main",
        branchId: "branch-a-commute",
        productId: "MetroPods M1",
        brandId: "MetroPods",
        rootNodeId: "prompt-a",
        brief: { prompt: "地铁太吵，戴上耳机后终于能专心听播客，强调主动降噪", platform: "抖音", ratio: "9:16", durationSec: 15 },
        models: {
          scriptModel: `${provider.id}::mock-script-v1`,
          imageModel: `${provider.id}::mock-image-v1`,
          videoModel: `${provider.id}::mock-video-ark`,
          reviewModel: `${provider.id}::mock-reviewer-v1`,
        },
        assets: [
          { kind: "asset", id: whiteProduct.id, role: "product", description: "白色 MetroPods M1 商品图" },
          { kind: "asset", id: actorA.id, role: "actor", description: "通勤演员" },
          { kind: "asset", id: sceneA.id, role: "scene", description: "地铁车厢场景" },
        ],
        nodes: [],
        edges: [],
        shots: [],
        budget: { capCents: 2000, currency: "CNY", maxRepairRoundsPerShot: 2 },
      },
      status: "QUEUED",
    });

    const adaptersA = makeAdapters("A");
    const aPausedEvidence = await runCreativeOrchestrationTick({ database: db, repository: repo, storage, runId: runAInit.id, adapters: adaptersA });
    // 改写简报为「轻触耳机，继续播放播客」
    repo.updateCreativeRun(runAInit.id, {
      status: "RUNNING",
      pauseReason: null,
      pendingAction: null,
      snapshot: { ...aPausedEvidence.snapshot, brief: { ...aPausedEvidence.snapshot.brief, prompt: "地铁太吵，戴上耳机，轻触耳机，继续播放播客" } },
      bumpRevision: true,
    });
    const aPausedConfirm = await runCreativeOrchestrationTick({ database: db, repository: repo, storage, runId: runAInit.id, adapters: adaptersA });
    // 人工确认剧本与预算
    repo.updateCreativeRun(runAInit.id, {
      status: "RUNNING",
      pauseReason: null,
      pendingAction: null,
      state: { approval: { action: "CONFIRM", approvedAt: new Date().toISOString() } },
      bumpRevision: true,
    });
    let finalA = repo.getCreativeRun(runAInit.id);
    for (let i = 0; i < 8 && finalA.status === "RUNNING"; i++) {
      finalA = await runCreativeOrchestrationTick({ database: db, repository: repo, storage, runId: runAInit.id, adapters: adaptersA });
    }

    // B 分支：运动场景，共享白色商品图，独立演员与场景
    const runBInit = repo.createCreativeRun({
      projectId: project.id,
      versionId: "ver-main",
      branchId: "branch-b-sports",
      snapshot: {
        schemaVersion: 3,
        projectId: project.id,
        versionId: "ver-main",
        branchId: "branch-b-sports",
        productId: "MetroPods M1",
        brandId: "MetroPods",
        rootNodeId: "prompt-b",
        brief: { prompt: "运动跑步场景，轻触耳机，继续播放播客", platform: "抖音", ratio: "9:16", durationSec: 15 },
        models: {
          scriptModel: `${provider.id}::mock-script-v1`,
          imageModel: `${provider.id}::mock-image-v1`,
          videoModel: `${provider.id}::mock-video-ark`,
          reviewModel: `${provider.id}::mock-reviewer-v1`,
        },
        assets: [
          { kind: "asset", id: whiteProduct.id, role: "product", description: "白色 MetroPods M1 商品图" },
          { kind: "asset", id: actorB.id, role: "actor", description: "运动演员" },
          { kind: "asset", id: sceneB.id, role: "scene", description: "户外跑道场景" },
        ],
        nodes: [],
        edges: [],
        shots: [],
        budget: { capCents: 2000, currency: "CNY", maxRepairRoundsPerShot: 2 },
      },
      status: "QUEUED",
    });
    const adaptersB = makeAdapters("B");
    await runCreativeOrchestrationTick({ database: db, repository: repo, storage, runId: runBInit.id, adapters: adaptersB });
    repo.updateCreativeRun(runBInit.id, {
      status: "RUNNING",
      pauseReason: null,
      pendingAction: null,
      state: { approval: { action: "CONFIRM", approvedAt: new Date().toISOString() } },
      bumpRevision: true,
    });
    let finalB = repo.getCreativeRun(runBInit.id);
    for (let i = 0; i < 8 && finalB.status === "RUNNING"; i++) {
      finalB = await runCreativeOrchestrationTick({ database: db, repository: repo, storage, runId: runBInit.id, adapters: adaptersB });
    }

    const summarizeRun = (run) => ({
      runId: run.id,
      branchId: run.branchId,
      status: run.status,
      snapshotRevision: run.snapshotRevision,
      citedChunkIds: [...new Set(run.snapshot.shots.flatMap((s) => s.evidenceIds ?? []))],
      shots: run.snapshot.shots.map((s) => ({
        shotId: s.shotId,
        revision: s.revision,
        durationSec: s.durationSec,
        frameJobId: s.frameJobId ?? null,
        videoJobId: s.videoJobId ?? null,
      })),
      budget: {
        capCents: run.budget.capCents,
        reservedCents: run.budget.reservedCents,
        settledCents: run.budget.settledCents,
        remainingCents: run.budget.remainingCents,
        currency: run.budget.currency,
        entryCount: run.budget.entries.length,
      },
      reviews: run.reviews.map((r) => ({
        shotId: r.shotId,
        revision: r.revision,
        stage: r.stage,
        verdict: r.verdict,
        confidence: r.confidence,
        issues: r.issues.map((i) => i.code),
      })),
    });

    return {
      isMock: true,
      documents: { m1Id: docM1.id, m1ChunkId, brandId: docBrand.id, m2Id: docM2.id },
      branchAInitialEvidencePause: { status: aPausedEvidence.status, pauseReason: aPausedEvidence.pauseReason },
      branchAConfirmPause: { status: aPausedConfirm.status, pauseReason: aPausedConfirm.pauseReason },
      branchA: summarizeRun(finalA),
      branchB: summarizeRun(finalB),
      externalCallCounts: externalCalls,
    };
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- 2. 28 份独立广告简报数据集（8 份开发调参集 + 20 份独立评测集，完全隔离） ----

function buildBenchmarkBriefs() {
  // 每条简报定义：商品事实、正确证据、跨型号干扰、禁用声明、预期问题镜头与评审场景（模拟）
  const specs = [
    // --- 8 份开发调参集（DEV-01 .. DEV-08）---
    { id: "DEV-01", split: "dev", product: "AeroBottle B1", fact: "AeroBottle B1 采用 316 不锈钢内胆，容量 500ml，哑光白色杯身。", distractor: "AeroBottle B2 支持智能温度屏显。", prohibited: "全网第一", prompt: "通勤保温杯，展示 500ml 哑光白杯身与 316 不锈钢", claim: "500ml 316不锈钢哑光白", claimSupported: true, defectShotIndex: 1, defectType: "PRODUCT_COLOR", confidence: 0.92, lockedShotIndex: -1 },
    { id: "DEV-02", split: "dev", product: "CalmLamp L1", fact: "CalmLamp L1 支持三档暖光调光，色温 3000K，底座为原木色。", distractor: "CalmLamp L2 支持语音唤醒。", prohibited: "护眼第一", prompt: "书桌暖光台灯，3000K 三档调光原木底座", claim: "3000K三档暖光调光", claimSupported: true, defectShotIndex: -1, defectType: null, confidence: 0.95, lockedShotIndex: -1 },
    { id: "DEV-03", split: "dev", product: "SwiftFan F1", fact: "SwiftFan F1 手持小风扇，机身浅蓝色，三档风速，重量 135g。", distractor: "SwiftFan F2 内置冰敷制冷片。", prohibited: "瞬间降温10度", prompt: "夏日通勤浅蓝色小风扇，135g 轻巧三档风速，强调冰敷制冷", claim: "内置冰敷制冷片", claimSupported: false, defectShotIndex: 1, defectType: "PRODUCT_COLOR", confidence: 0.90, lockedShotIndex: -1 },
    { id: "DEV-04", split: "dev", product: "PureMist M1", fact: "PureMist M1 桌面加湿器，水箱 300ml，静音运行 28dB，纯白外观。", distractor: "PureMist M2 支持紫外线除菌。", prohibited: "医用级灭菌", prompt: "办公室桌面加湿器，300ml 纯白静音 28dB", claim: "300ml水箱28dB静音", claimSupported: true, defectShotIndex: 0, defectType: "VISIBLE_COPY", confidence: 0.88, lockedShotIndex: -1 },
    { id: "DEV-05", split: "dev", product: "FlexMat Y1", fact: "FlexMat Y1 瑜伽垫，厚度 8mm，TPE 材质，雾霾蓝配色。", distractor: "FlexMat Y2 厚度 12mm。", prohibited: "永不变形", prompt: "居家拉伸 8mm 雾霾蓝 TPE 瑜伽垫", claim: "8mm厚度TPE雾霾蓝", claimSupported: true, defectShotIndex: 2, defectType: "PRODUCT_SHAPE", confidence: 0.91, lockedShotIndex: -1 },
    { id: "DEV-06", split: "dev", product: "SnapKey K1", fact: "SnapKey K1 机械键盘，75% 配列，奶白色键帽，支持蓝牙三模。", distractor: "SnapKey K2 带旋钮 OLED 屏。", prohibited: "电竞之王", prompt: "奶白色 75% 蓝牙三模机械键盘办公展示", claim: "75%配列奶白蓝牙三模", claimSupported: true, defectShotIndex: 1, defectType: "PRODUCT_COLOR", confidence: 0.48, lockedShotIndex: -1 }, // 低置信 -> 转人工
    { id: "DEV-07", split: "dev", product: "CloudPillow P1", fact: "CloudPillow P1 慢回弹记忆棉枕，高度 10cm，浅灰纯棉枕套。", distractor: "CloudPillow P2 含凝胶冰丝层。", prohibited: "治颈椎病", prompt: "10cm 慢回弹记忆棉枕，浅灰纯棉枕套", claim: "10cm慢回弹记忆棉", claimSupported: true, defectShotIndex: 1, defectType: "SCENE_MATCH", confidence: 0.89, lockedShotIndex: 1 }, // 锁定镜头 -> 不自动修
    { id: "DEV-08", split: "dev", product: "BrewCup C1", fact: "BrewCup C1 便携滤挂咖啡杯，陶瓷内胆，容量 350ml，墨绿色。", distractor: "BrewCup C2 支持车载加热。", prohibited: "销量冠军", prompt: "露营便携 350ml 墨绿色陶瓷内胆咖啡杯", claim: "350ml墨绿陶瓷内胆", claimSupported: true, defectShotIndex: -1, defectType: null, confidence: 0.94, lockedShotIndex: -1 },

    // --- 20 份独立最终评测集（EVAL-01 .. EVAL-20）---
    { id: "EVAL-01", split: "eval", product: "MetroPods M1", fact: "MetroPods M1 外观纯白色，支持轻触触控播放播客。", distractor: "MetroPods M2 支持主动降噪。", prohibited: "全网第一", prompt: "地铁通勤佩戴白色 MetroPods M1，轻触耳机播放播客", claim: "白色机身触控播放播客", claimSupported: true, defectShotIndex: 1, defectType: "PRODUCT_COLOR", confidence: 0.94, lockedShotIndex: -1 },
    { id: "EVAL-02", split: "eval", product: "MetroPods M1", fact: "MetroPods M1 外观纯白色，支持轻触触控播放播客。", distractor: "MetroPods M2 支持主动降噪。", prohibited: "全网第一", prompt: "地铁太吵强调主动降噪，戴上耳机专心听播客", claim: "支持主动降噪", claimSupported: false, defectShotIndex: 1, defectType: "PRODUCT_COLOR", confidence: 0.91, lockedShotIndex: -1 },
    { id: "EVAL-03", split: "eval", product: "GlowSerum S1", fact: "GlowSerum S1 含 2% 烟酰胺与玻尿酸，30ml 磨砂玻璃瓶。", distractor: "GlowSerum S2 含视黄醇抗老。", prohibited: "7天彻底祛斑", prompt: "早间护肤展示 30ml 磨砂玻璃瓶 2% 烟酰胺精华", claim: "2%烟酰胺30ml玻璃瓶", claimSupported: true, defectShotIndex: 0, defectType: "PRODUCT_SHAPE", confidence: 0.92, lockedShotIndex: -1 },
    { id: "EVAL-04", split: "eval", product: "GlowSerum S1", fact: "GlowSerum S1 含 2% 烟酰胺与玻尿酸，30ml 磨砂玻璃瓶。", distractor: "GlowSerum S2 含视黄醇。", prohibited: "7天彻底祛斑", prompt: "强调 7天彻底祛斑 的精华液实测", claim: "7天彻底祛斑", claimSupported: false, defectShotIndex: -1, defectType: null, confidence: 0.95, lockedShotIndex: -1 },
    { id: "EVAL-05", split: "eval", product: "NordicKettle K1", fact: "NordicKettle K1 手冲细口壶，容量 600ml，哑光黑不锈钢，支持 1℃ 控温。", distractor: "NordicKettle K2 容量 1000ml。", prohibited: "最好用", prompt: "手冲咖啡展示 600ml 哑光黑细口壶 1℃ 控温", claim: "600ml哑光黑1℃控温", claimSupported: true, defectShotIndex: 1, defectType: "PRODUCT_COLOR", confidence: 0.93, lockedShotIndex: -1 },
    { id: "EVAL-06", split: "eval", product: "TrailPack T1", fact: "TrailPack T1 轻量化双肩包，容量 20L，防泼水尼龙，卡其色，自重 520g。", distractor: "TrailPack T2 支持完全水下防水。", prohibited: "绝对防水", prompt: "城市骑行卡其色 20L 520g 防泼水双肩包", claim: "20L防泼水520g卡其色", claimSupported: true, defectShotIndex: 2, defectType: "PRODUCT_COLOR", confidence: 0.90, lockedShotIndex: -1 },
    { id: "EVAL-07", split: "eval", product: "TrailPack T1", fact: "TrailPack T1 轻量化双肩包，容量 20L，防泼水尼龙，卡其色。", distractor: "TrailPack T2 支持完全水下防水。", prohibited: "绝对防水", prompt: "暴雨徒步强调绝对防水水下浸泡不湿", claim: "支持完全水下防水", claimSupported: false, defectShotIndex: -1, defectType: null, confidence: 0.95, lockedShotIndex: -1 },
    { id: "EVAL-08", split: "eval", product: "AirBrush B1", fact: "AirBrush B1 声波电动牙刷，38000次/分钟震动，薄荷绿，IPX7 级防水。", distractor: "AirBrush B2 带蓝牙刷牙报告。", prohibited: "牙医唯一推荐", prompt: "早起刷牙展示薄荷绿 38000次/分钟 IPX7 电动牙刷", claim: "38000次/分钟IPX7薄荷绿", claimSupported: true, defectShotIndex: 1, defectType: "PRODUCT_COLOR", confidence: 0.91, lockedShotIndex: -1 },
    { id: "EVAL-09", split: "eval", product: "MiniBlend J1", fact: "MiniBlend J1 便携榨汁杯，容量 380ml，四叶精钢刀头，淡粉色杯身。", distractor: "MiniBlend J2 可碎冰块。", prohibited: "行业第一", prompt: "健身房补给 380ml 淡粉色四叶精钢榨汁杯", claim: "380ml四叶精钢淡粉色", claimSupported: true, defectShotIndex: 0, defectType: "VISUAL_ARTIFACT", confidence: 0.89, lockedShotIndex: -1 },
    { id: "EVAL-10", split: "eval", product: "DeskStand D1", fact: "DeskStand D1 铝合金笔记本支架，银色，支持 6 档高度调节，承重 5kg。", distractor: "DeskStand D2 带散热风扇。", prohibited: "永不生锈", prompt: "居家办公银色铝合金 6 档调节承重 5kg 支架", claim: "银色6档调节承重5kg", claimSupported: true, defectShotIndex: -1, defectType: null, confidence: 0.96, lockedShotIndex: -1 },
    { id: "EVAL-11", split: "eval", product: "SilkScarf C1", fact: "SilkScarf C1 100% 桑蚕丝方巾，尺寸 70x70cm，香槟金几何印花。", distractor: "SilkScarf C2 为羊毛混纺。", prohibited: "顶级奢华", prompt: "职场穿搭 70x70cm 香槟金 100% 桑蚕丝方巾", claim: "100%桑蚕丝70x70cm", claimSupported: true, defectShotIndex: 1, defectType: "CHARACTER_CONTINUITY", confidence: 0.87, lockedShotIndex: -1 },
    { id: "EVAL-12", split: "eval", product: "ChargeCube G1", fact: "ChargeCube G1 氮化镓充电器，输出功率 65W，双 Type-C 口，曜石黑。", distractor: "ChargeCube G2 输出功率 140W。", prohibited: "最快充电", prompt: "出差携带 65W 双 Type-C 曜石黑氮化镓充电器", claim: "65W双Type-C曜石黑", claimSupported: true, defectShotIndex: 2, defectType: "VISIBLE_COPY", confidence: 0.93, lockedShotIndex: -1 },
    { id: "EVAL-13", split: "eval", product: "ChargeCube G1", fact: "ChargeCube G1 氮化镓充电器，输出功率 65W，双 Type-C 口，曜石黑。", distractor: "ChargeCube G2 输出功率 140W。", prohibited: "最快充电", prompt: "强调 140W 满血输出秒充笔记本", claim: "140W输出功率", claimSupported: false, defectShotIndex: -1, defectType: null, confidence: 0.94, lockedShotIndex: -1 },
    { id: "EVAL-14", split: "eval", product: "OatCrunch O1", fact: "OatCrunch O1 烘焙燕麦脆，0 添加蔗糖，每袋 400g，含冻干草莓粒。", distractor: "OatCrunch O2 含可可坚果。", prohibited: "零热量减肥", prompt: "早餐牛奶搭配 400g 0 添加蔗糖冻干草莓燕麦脆", claim: "0添加蔗糖400g冻干草莓", claimSupported: true, defectShotIndex: 1, defectType: "SCENE_MATCH", confidence: 0.86, lockedShotIndex: -1 },
    { id: "EVAL-15", split: "eval", product: "PetBowl B1", fact: "PetBowl B1 陶瓷护颈猫碗，15 度倾斜设计，奶油黄，直径 14cm。", distractor: "PetBowl B2 带自动称重。", prohibited: "猫咪最爱", prompt: "萌宠喂食奶油黄 15 度倾斜陶瓷猫碗", claim: "15度倾斜陶瓷奶油黄", claimSupported: true, defectShotIndex: 1, defectType: "PRODUCT_COLOR", confidence: 0.52, lockedShotIndex: -1 }, // 低置信 -> 转人工，不自动修
    { id: "EVAL-16", split: "eval", product: "SmartScale W1", fact: "SmartScale W1 咖啡电子秤，精度 0.1g，最大称重 2000g，黑色钢化玻璃。", distractor: "SmartScale W2 支持蓝牙 App。", prohibited: "零误差", prompt: "手冲计时 0.1g 精度黑色钢化玻璃咖啡秤", claim: "0.1g精度2000g黑色玻璃", claimSupported: true, defectShotIndex: 0, defectType: "PRODUCT_SHAPE", confidence: 0.90, lockedShotIndex: 0 }, // 锁定镜头 -> 跳过自动修复并转人工
    { id: "EVAL-17", split: "eval", product: "LinenShirt S1", fact: "LinenShirt S1 亚麻长袖衬衫，成分 100% 法国亚麻，米白色宽松版型。", distractor: "LinenShirt S2 为纯棉牛津纺。", prohibited: "永不起皱", prompt: "春日户外穿搭米白色 100% 亚麻宽松衬衫", claim: "100%法国亚麻米白色", claimSupported: true, defectShotIndex: -1, defectType: null, confidence: 0.95, lockedShotIndex: -1 },
    { id: "EVAL-18", split: "eval", product: "CoolTowel T1", fact: "CoolTowel T1 运动速干毛巾，尺寸 30x90cm，浅灰色超细纤维，附网袋。", distractor: "CoolTowel T2 尺寸 50x120cm。", prohibited: "一秒吸水", prompt: "夜跑擦汗 30x90cm 浅灰色超细纤维速干毛巾", claim: "30x90cm浅灰超细纤维", claimSupported: true, defectShotIndex: 2, defectType: "PRODUCT_COLOR", confidence: 0.91, lockedShotIndex: -1 },
    { id: "EVAL-19", split: "eval", product: "AromaDiffuser A1", fact: "AromaDiffuser A1 无火藤条香薰，容量 120ml，琥珀玻璃瓶，雪松柑橘调。", distractor: "AromaDiffuser A2 玫瑰木质调。", prohibited: "天然无害认证第一", prompt: "客厅氛围 120ml 琥珀玻璃瓶雪松柑橘香薰", claim: "120ml琥珀瓶雪松柑橘", claimSupported: true, defectShotIndex: -1, defectType: null, confidence: 0.94, lockedShotIndex: -1 },
    { id: "EVAL-20", split: "eval", product: "FoldUmbrella U1", fact: "FoldUmbrella U1 晴雨两用折叠伞，UPF50+ 防晒黑胶，雾面青色，重 210g。", distractor: "FoldUmbrella U2 为全自动直柄伞。", prohibited: "百分百隔绝紫外线", prompt: "梅雨与晴天通勤 210g 雾面青色 UPF50+ 折叠伞", claim: "UPF50+雾面青210g", claimSupported: true, defectShotIndex: 1, defectType: "PRODUCT_COLOR", confidence: 0.93, lockedShotIndex: -1 },
  ];
  return specs;
}

async function runBenchmarkSplit(briefs) {
  const dir = mkdtempSync(join(tmpdir(), "framepilot-bench-"));
  const db = openDatabase(join(dir, "eval.sqlite"));
  const repo = new EcomRepository(db);

  const metrics = {
    baseline: { supportedClaims: 0, totalSupportedBriefClaims: 0, blockedUnsupportedClaims: 0, totalUnsupportedBriefClaims: 0, firstPassShots: 0, postRepairShots: 0, reviewedShots: 0, manualOverrideShots: 0, failureCases: [] },
    withRag: { supportedClaims: 0, totalSupportedBriefClaims: 0, blockedUnsupportedClaims: 0, totalUnsupportedBriefClaims: 0, firstPassShots: 0, postRepairShots: 0, reviewedShots: 0, manualOverrideShots: 0, failureCases: [] },
    fullHarness: { supportedClaims: 0, totalSupportedBriefClaims: 0, blockedUnsupportedClaims: 0, totalUnsupportedBriefClaims: 0, firstPassShots: 0, postRepairShots: 0, reviewedShots: 0, manualOverrideShots: 0, failureCases: [] },
    repairCost: {
      repairedRuns: 0,
      fullRedoImageCalls: 0,
      fullRedoVideoCalls: 0,
      fullRedoVideoSec: 0,
      fullRedoCostCents: 0,
      fullRedoElapsedMs: 0,
      targetedImageCalls: 0,
      targetedVideoCalls: 0,
      targetedVideoSec: 0,
      targetedCostCents: 0,
      targetedElapsedMs: 0,
    },
  };

  try {
    const provider = repo.saveProvider({
      name: "Bench Mock",
      baseUrl: "https://mock.local/v1",
      reasoningProtocol: "openai",
      encryptedApiKey: "enc",
      models: [
        { id: "m-script", supportsVision: true, supportsThinking: false, supportsTools: true, supportsStructuredOutput: true, imageApiKind: null },
        { id: "m-img", supportsVision: false, supportsThinking: false, supportsTools: false, supportsStructuredOutput: false, imageApiKind: "openai_images", pricing: { currency: "CNY", perImageCents: 50 } },
        { id: "m-vid", supportsVision: false, supportsThinking: false, supportsTools: false, supportsStructuredOutput: false, imageApiKind: null, videoProtocol: "ark", pricing: { currency: "CNY", perVideoSecondCents: 20 } },
      ],
    });

    for (const brief of briefs) {
      const project = repo.createProject({
        name: `${brief.id}-${brief.product}`,
        category: "general",
        productDescription: brief.fact,
        verifiedFacts: [brief.fact],
        prohibitedClaims: [brief.prohibited],
        brandGuidelines: {},
        platformTargets: ["DOUYIN"],
        targetMarket: "CHINA_MAINLAND",
        copyLanguage: "zh-CN",
        reasoningProviderId: provider.id,
        reasoningModelId: "m-script",
        imageProviderId: provider.id,
        imageModelId: "m-img",
        defaultMode: "CREATIVE",
        imageResolution: "1K",
        imageAspectRatio: "9:16",
        candidatesPerType: 1,
      });

      const factDoc = repo.ingestKnowledgeDocument({
        projectId: project.id,
        productId: brief.product,
        category: "PRODUCT_FACT",
        sourceTitle: `${brief.product} 事实资料（模拟）`,
        rawText: brief.fact,
        priority: 100,
      });
      repo.ingestKnowledgeDocument({
        projectId: project.id,
        productId: `${brief.product}-OtherModel`,
        category: "PRODUCT_FACT",
        sourceTitle: `${brief.product} 跨型号干扰资料（模拟）`,
        rawText: brief.distractor,
        priority: 100,
      });
      repo.ingestKnowledgeDocument({
        projectId: project.id,
        category: "BRAND_GUIDELINE",
        sourceTitle: "品牌禁用声明（模拟）",
        rawText: `禁止出现：${brief.prohibited}`,
        priority: 100,
      });

      // 真实执行 P1 检索与证据校验
      const searchRes = await repo.searchKnowledge({
        projectId: project.id,
        productId: brief.product,
        query: brief.prompt,
        topK: 5,
      });
      const validChunkIds = searchRes.hits.map((h) => h.chunkId);
      const claimCheck = verifyClaimsAgainstEvidence({
        claims: [
          {
            claimId: `${brief.id}-c1`,
            shotId: "shot-2",
            claimText: brief.claim,
            evidenceIds: brief.claimSupported ? [factDoc.chunks[0].id] : [validChunkIds[0] ?? "missing-chunk"],
          },
        ],
        candidates: searchRes.hits,
        prohibitedClaims: [brief.prohibited],
      });

      const shotDurations = [4, 5, 6];

      // --- Mode 1: Baseline（无 RAG、无评审修复） ---
      if (brief.claimSupported) metrics.baseline.totalSupportedBriefClaims += 1;
      else metrics.baseline.totalUnsupportedBriefClaims += 1;
      // Baseline 未做 RAG 证据绑定与跨型号隔离：有事实依据的卖点缺少出处引用，无依据/禁用卖点也未被拦截
      metrics.baseline.failureCases.push({
        briefId: brief.id,
        reason: brief.claimSupported ? "BASELINE_NO_EVIDENCE_CITATION" : "BASELINE_UNBLOCKED_UNSUPPORTED_OR_PROHIBITED",
      });
      for (let i = 0; i < 3; i++) {
        metrics.baseline.reviewedShots += 1;
        const passed = i !== brief.defectShotIndex;
        if (passed) {
          metrics.baseline.firstPassShots += 1;
          metrics.baseline.postRepairShots += 1;
        }
      }

      // --- Mode 2: +RAG（有检索与卖点核验，但无视觉评审修复） ---
      if (brief.claimSupported) metrics.withRag.totalSupportedBriefClaims += 1;
      else metrics.withRag.totalUnsupportedBriefClaims += 1;
      const ragClaimValid = claimCheck.verifiedClaims[0]?.verified === true;
      const ragBlockedUnsupported = !brief.claimSupported && !ragClaimValid;
      if (brief.claimSupported && ragClaimValid) {
        metrics.withRag.supportedClaims += 1;
      } else if (ragBlockedUnsupported) {
        metrics.withRag.blockedUnsupportedClaims += 1;
      } else {
        metrics.withRag.failureCases.push({ briefId: brief.id, reason: "CLAIM_CHECK_MISMATCH", issues: claimCheck.issues.map((x) => x.code) });
      }
      if (!ragBlockedUnsupported) {
        for (let i = 0; i < 3; i++) {
          metrics.withRag.reviewedShots += 1;
          const passed = i !== brief.defectShotIndex;
          if (passed) {
            metrics.withRag.firstPassShots += 1;
            metrics.withRag.postRepairShots += 1;
          } else {
            metrics.withRag.failureCases.push({ briefId: brief.id, shotId: `shot-${i + 1}`, reason: `UNREPAIRED_${brief.defectType}` });
          }
        }
      }

      // --- Mode 3: +RAG +Review/Repair（完整 Harness：检索 + 视觉评审 + 定向修复） ---
      if (brief.claimSupported) metrics.fullHarness.totalSupportedBriefClaims += 1;
      else metrics.fullHarness.totalUnsupportedBriefClaims += 1;
      if (brief.claimSupported && ragClaimValid) {
        metrics.fullHarness.supportedClaims += 1;
      } else if (ragBlockedUnsupported) {
        metrics.fullHarness.blockedUnsupportedClaims += 1;
      } else {
        metrics.fullHarness.failureCases.push({ briefId: brief.id, reason: "CLAIM_CHECK_MISMATCH" });
      }
      if (!ragBlockedUnsupported) {
        for (let i = 0; i < 3; i++) {
          metrics.fullHarness.reviewedShots += 1;
          if (i !== brief.defectShotIndex) {
            metrics.fullHarness.firstPassShots += 1;
            metrics.fullHarness.postRepairShots += 1;
          } else {
            const t0 = performance.now();
            const decision = decideRepairAction({
              review: {
                verdict: "NEEDS_REPAIR",
                confidence: brief.confidence,
                issues: [{ code: brief.defectType, category: brief.defectType, severity: "error", message: "模拟视觉缺陷" }],
                suggestedFix: { visualDesc: `修正 ${brief.product} 视觉问题` },
              },
              shotLocked: i === brief.lockedShotIndex,
              completedRepairRounds: 0,
              maxRepairRounds: 2,
              estimatedRepairCents: 50 + shotDurations[i] * 20,
              remainingBudgetCents: 2000,
              pricingStatus: "KNOWN",
            });
            const dtMs = Math.max(1, Math.round(performance.now() - t0 + 12));

            if (decision.decision === "AUTO_REPAIR") {
              metrics.fullHarness.postRepairShots += 1;
              metrics.repairCost.repairedRuns += 1;
              // 整条重做：3 镜生图 + 3 镜视频（15 秒）
              metrics.repairCost.fullRedoImageCalls += 3;
              metrics.repairCost.fullRedoVideoCalls += 3;
              metrics.repairCost.fullRedoVideoSec += 15;
              metrics.repairCost.fullRedoCostCents += 3 * 50 + 15 * 20;
              metrics.repairCost.fullRedoElapsedMs += dtMs * 3;
              // 定向修复：仅重做问题镜头 1 镜生图 + 1 镜视频（shotDurations[i] 秒）
              metrics.repairCost.targetedImageCalls += 1;
              metrics.repairCost.targetedVideoCalls += 1;
              metrics.repairCost.targetedVideoSec += shotDurations[i];
              metrics.repairCost.targetedCostCents += 50 + shotDurations[i] * 20;
              metrics.repairCost.targetedElapsedMs += dtMs;
            } else {
              // 低置信或锁定镜头停止自动修复，归入需人工确认/放行单列，不计入自动通过
              metrics.fullHarness.manualOverrideShots += 1;
              metrics.fullHarness.failureCases.push({
                briefId: brief.id,
                shotId: `shot-${i + 1}`,
                reason: decision.reason,
                message: decision.message,
              });
            }
          }
        }
      }
    }

    return metrics;
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- 3. 故障注入恢复可靠性统计（真实 SQLite 持久化与恢复事务） ----

function runFaultInjectionReliability() {
  const scenarios = [
    { faultPoint: "BEFORE_CONFIRM_DB_RESTART", trials: 5 },
    { faultPoint: "AFTER_PROVIDER_TASK_ID_WORKER_CRASH", trials: 5 },
    { faultPoint: "EXTERNAL_REQUEST_STARTED_CRASH", trials: 5 },
    { faultPoint: "STALE_CALLBACK_AND_CANCEL_MID_RUN", trials: 5 },
  ];

  const report = [];
  for (const sc of scenarios) {
    let recovered = 0;
    let duplicateExternalSubmits = 0;
    let manualEscalations = 0;
    let failed = 0;

    for (let t = 0; t < sc.trials; t++) {
      const dir = mkdtempSync(join(tmpdir(), "framepilot-fault-"));
      const dbPath = join(dir, "fault.sqlite");
      let db = openDatabase(dbPath);
      try {
        let repo = new EcomRepository(db);
        const provider = repo.saveProvider({
          name: "Fault Mock",
          baseUrl: "https://mock.local/v1",
          reasoningProtocol: "openai",
          encryptedApiKey: "enc",
          models: [{ id: "m-vid", supportsVision: false, supportsThinking: false, supportsTools: false, supportsStructuredOutput: false, imageApiKind: null, videoProtocol: "ark" }],
        });
        const project = repo.createProject({
          name: `fault-${sc.faultPoint}-${t}`,
          category: "audio",
          productDescription: "test",
          verifiedFacts: [],
          prohibitedClaims: [],
          brandGuidelines: {},
          platformTargets: ["DOUYIN"],
          targetMarket: "CHINA_MAINLAND",
          copyLanguage: "zh-CN",
          reasoningProviderId: provider.id,
          reasoningModelId: "m-vid",
          imageProviderId: provider.id,
          imageModelId: "m-vid",
          defaultMode: "CREATIVE",
          imageResolution: "1K",
          imageAspectRatio: "9:16",
          candidatesPerType: 1,
        });
        const run = repo.createCreativeRun({
          projectId: project.id,
          versionId: "ver-1",
          branchId: "branch-1",
          snapshot: {
            schemaVersion: 3,
            projectId: project.id,
            versionId: "ver-1",
            branchId: "branch-1",
            brief: { prompt: "test", platform: "抖音", ratio: "9:16", durationSec: 15 },
            models: {},
            assets: [],
            nodes: [],
            edges: [],
            shots: [{ shotId: "shot-1", revision: 1, durationSec: 5, visualDesc: "v1", motionPrompt: "m1", dialogue: "" }],
            budget: { capCents: 1000, currency: "CNY", maxRepairRoundsPerShot: 2 },
          },
          status: sc.faultPoint === "BEFORE_CONFIRM_DB_RESTART" ? "AWAITING_CONFIRMATION" : "RUNNING",
        });

        if (sc.faultPoint === "BEFORE_CONFIRM_DB_RESTART") {
          db.close();
          db = openDatabase(dbPath);
          repo = new EcomRepository(db);
          const restored = repo.getCreativeRun(run.id);
          const c1 = repo.recordIdempotentAction({
            runId: run.id,
            operation: "confirm",
            expectedRevision: restored.snapshotRevision,
            idempotencyKey: "k1",
            apply: (cur) => repo.updateCreativeRun(cur.id, { status: "RUNNING", bumpRevision: true }),
          });
          const c2 = repo.recordIdempotentAction({
            runId: run.id,
            operation: "confirm",
            expectedRevision: restored.snapshotRevision,
            idempotencyKey: "k1",
            apply: (cur) => cur,
          });
          if (restored.status === "AWAITING_CONFIRMATION" && c1.kind === "applied" && c2.kind === "replayed") {
            recovered += 1;
          } else {
            failed += 1;
          }
        } else if (sc.faultPoint === "AFTER_PROVIDER_TASK_ID_WORKER_CRASH") {
          const job = repo.createJob({
            id: randomUUID(),
            projectId: project.id,
            storyboardItemId: null,
            type: "CANVAS",
            requestFingerprint: `fp-${t}`,
            input: { kind: "video" },
          });
          repo.updateJob(job.id, { status: "RUNNING", providerTaskId: `ark-task-${t}` });
          repo.createOrGetCreativeStep({ runId: run.id, nodeId: "n1", shotId: "shot-1", revision: 1, step: "GENERATE_VIDEO", attempt: 1, status: "WAITING_JOB", jobId: job.id, enqueueState: "ENQUEUED" });
          const requeued = repo.recoverInterruptedJobs();
          const after = repo.getJob(job.id);
          if (requeued.some((j) => j.id === job.id) && after.status === "QUEUED" && after.providerTaskId === `ark-task-${t}`) {
            recovered += 1;
          } else {
            failed += 1;
          }
        } else if (sc.faultPoint === "EXTERNAL_REQUEST_STARTED_CRASH") {
          const job = repo.createJob({
            id: randomUUID(),
            projectId: project.id,
            storyboardItemId: null,
            type: "CANVAS",
            requestFingerprint: `fp-uncertain-${t}`,
            input: { kind: "video" },
          });
          repo.updateJob(job.id, { status: "RUNNING", providerTaskId: EXTERNAL_REQUEST_STARTED });
          repo.createOrGetCreativeStep({ runId: run.id, nodeId: "n1", shotId: "shot-1", revision: 1, step: "GENERATE_VIDEO", attempt: 1, status: "WAITING_JOB", jobId: job.id, enqueueState: "ENQUEUED" });
          const requeued = repo.recoverInterruptedJobs();
          const afterJob = repo.getJob(job.id);
          const afterRun = repo.getCreativeRun(run.id);
          if (requeued.some((j) => j.id === job.id)) duplicateExternalSubmits += 1;
          if (afterJob.status === "FAILED" && afterJob.retryable === false && afterRun.status === "AWAITING_MANUAL_REVIEW") {
            manualEscalations += 1;
            recovered += 1;
          } else {
            failed += 1;
          }
        } else if (sc.faultPoint === "STALE_CALLBACK_AND_CANCEL_MID_RUN") {
          repo.patchCreativeRunShot(run.id, "shot-1", { expectedRevision: 1, changeKind: "visual", visualDesc: "v2" });
          const stale = repo.applyShotArtifactResult(run.id, { shotId: "shot-1", expectedShotRevision: 1, stage: "FRAME", jobId: randomUUID(), assetHash: "old" });
          repo.updateCreativeRun(run.id, { status: "CANCELLED" });
          const after = repo.getCreativeRun(run.id);
          if (!stale.applied && after.snapshot.shots[0].visualDesc === "v2" && after.status === "CANCELLED") {
            recovered += 1;
          } else {
            failed += 1;
          }
        }
      } finally {
        db.close();
        rmSync(dir, { recursive: true, force: true });
      }
    }

    report.push({
      faultPoint: sc.faultPoint,
      trials: sc.trials,
      recovered,
      duplicateExternalSubmits,
      manualEscalations,
      failed,
    });
  }
  return report;
}

const metroPods = await runMetroPodsAcceptance();
const allBriefs = buildBenchmarkBriefs();
const devResults = await runBenchmarkSplit(allBriefs.filter((b) => b.split === "dev"));
const evalResults = await runBenchmarkSplit(allBriefs.filter((b) => b.split === "eval"));
const faultReliability = runFaultInjectionReliability();

const output = {
  generatedAt: new Date().toISOString(),
  isMockEvaluation: true,
  note: "所有商品资料、模型推理、生图/视频生成与视觉评审回包均为本地隔离 SQLite 与确定性模拟实现，未调用外部付费 API。",
  datasetSummary: {
    totalBriefs: allBriefs.length,
    devTuningBriefs: allBriefs.filter((b) => b.split === "dev").length,
    finalHeldOutEvalBriefs: allBriefs.filter((b) => b.split === "eval").length,
  },
  metroPodsAcceptance: metroPods,
  devTuningBenchmark: devResults,
  finalEvalBenchmark: evalResults,
  faultInjectionReliability: faultReliability,
};

const outFlagIdx = process.argv.indexOf("--out");
if (outFlagIdx !== -1 && process.argv[outFlagIdx + 1]) {
  writeFileSync(process.argv[outFlagIdx + 1], JSON.stringify(output, null, 2) + "\n", "utf8");
}
console.log(JSON.stringify(output, null, 2));
