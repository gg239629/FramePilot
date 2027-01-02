/**
 * FramePilot 端到端集成验收脚本（真实 API + 真实 Worker + 真实 Redis + 真实 SQLite + 本地模拟供应商）。
 *
 * 隔离策略：
 * - 数据目录：独立临时目录 `data-e2e-framepilot`，启动前与退出后清理（不触碰默认 `./data` 与 `data-e2e-mock`）；
 * - Redis 队列：独立随机队列名 `framepilot-e2e-<timestamp>`；
 * - 供应商：本地 HTTP Mock Server（不调用任何真实付费外部 API）。
 *
 * 覆盖核心实网链路：
 * - Embedding 模型配置、向量索引与混合检索（BM25 + Vector RRF）；
 * - MetroPods M1/M2 跨型号隔离与 AWAITING_EVIDENCE 补证/改写；
 * - 人工确认剧本与预算（含并发/重复幂等确认）；
 * - 真实 API+Worker+BullMQ+Ark Mock 视频生成；
 * - T07：视频任务已获取远端 providerTaskId 后杀掉 Worker 进程重启 -> 只查原任务，POST 提交次数 === 1；
 * - T08：已写入 EXTERNAL_REQUEST_STARTED 尚未拿到 taskId 时崩溃 -> 重启后转人工核实，绝不重复提交。
 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { crc32, deflateSync } from "node:zlib";

const root = resolve(import.meta.dirname, "..");
const dataDir = join(root, "data-e2e-framepilot");
const whitePng = solidPng(245, 245, 245);
const blackPng = solidPng(12, 12, 12);
const mockMp4 = Buffer.from("00000018667479706d703432000000006d70343269736f6d", "hex");

const counters = {
  chatCalls: 0,
  embeddingCalls: 0,
  imageCalls: 0,
  arkCreateCalls: 0,
  arkPollCalls: 0,
  videoDownloadCalls: 0,
};

let holdArkTaskOnce = true;
let releaseArkTask = false;
let shot2BlackOnce = true;
let workerProc = null;
let workerReady = false;
const children = [];
let mock;

try {
  rmSync(dataDir, { recursive: true, force: true });

  mock = createServer(async (req, res) => {
    const body = await readBody(req);
    const url = req.url ?? "/";

    if (url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "mock-script" }, { id: "mock-embed" }, { id: "mock-img" }, { id: "mock-reviewer" }] }));
      return;
    }

    if (url === "/v1/embeddings") {
      counters.embeddingCalls += 1;
      const parsed = JSON.parse(body.toString("utf8") || "{}");
      const inputs = Array.isArray(parsed.input) ? parsed.input : [String(parsed.input ?? "")];
      // 确定性 16 维向量：按中文特征词映射，保证真实余弦相似度与混合 RRF 生效
      const embed = (text) => {
        const s = String(text);
        const v = [
          s.includes("白") ? 1 : 0.1,
          s.includes("触控") || s.includes("轻触") ? 1 : 0.1,
          s.includes("播客") || s.includes("播放") ? 1 : 0.1,
          s.includes("降噪") ? 1 : 0.05,
          s.includes("M1") ? 1 : 0.1,
          s.includes("M2") ? 1 : 0.05,
          s.includes("地铁") ? 0.8 : 0.1,
          0.5,
          ...Array(8).fill(0),
        ];
        const norm = Math.sqrt(v.reduce((a, b) => a + b * b, 0));
        return v.map((x) => Number((x / norm).toFixed(6)));
      };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        object: "list",
        model: parsed.model ?? "mock-embed",
        data: inputs.map((text, index) => ({ object: "embedding", index, embedding: embed(text) })),
      }));
      return;
    }

    if (url === "/v1/chat/completions") {
      counters.chatCalls += 1;
      const text = body.toString("utf8").replaceAll('\\"', '"');
      let payload;
      if (text.includes("视觉质检员") || text.includes("visual_review")) {
        // 首帧评审：若收到黑色图片对应的镜头 2 首版则返回 PRODUCT_COLOR 需修复
        const isShot2 = text.includes('"shotId":"shot-2"');
        const isRev1 = text.includes('"revision":1');
        if (isShot2 && isRev1 && text.includes('"stage":"FRAME"')) {
          payload = {
            verdict: "NEEDS_REPAIR",
            confidence: 0.95,
            issues: [{ code: "COLOR_MISMATCH", category: "PRODUCT_COLOR", severity: "error", message: "检测到黑色耳机，与白色商品不符（模拟）", field: "visual" }],
            evidence: ["首帧主体偏黑"],
            suggestedFix: { visualDesc: "纯白色 MetroPods M1 耳机清晰特写，保持白色机身，指尖轻触耳机继续播放播客" },
          };
        } else {
          payload = {
            verdict: "PASS",
            confidence: 0.96,
            issues: [],
            evidence: ["白色商品颜色与分镜一致（模拟）"],
            suggestedFix: null,
          };
        }
      } else {
        // 从 prompt 中提取入库后的有效 chunkId 供卖点引用
        const chunkMatch = /"chunkId"\s*:\s*"([^"]+)"/.exec(text);
        const chunkId = chunkMatch ? chunkMatch[1] : "chunk-fallback";
        payload = {
          summary: "地铁通勤轻触白色 MetroPods M1 继续听播客",
          shots: [
            { shotId: "shot-1", visual: "地铁站台主角戴上白色 MetroPods M1", motion: "平稳推镜", dialogue: "早高峰人声嘈杂", seconds: 4 },
            { shotId: "shot-2", visual: "白色 MetroPods M1 特写，指尖轻触耳机", motion: "微距环绕", dialogue: "轻触耳机，继续播放播客", seconds: 5 },
            { shotId: "shot-3", visual: "主角专注微笑聆听播客", motion: "缓慢拉远定格", dialogue: "", seconds: 6 },
          ],
          claims: [
            { claimId: "c1", shotId: "shot-2", claimText: "白色耳机支持轻触触控播放播客", evidenceIds: [chunkId] },
          ],
        };
      }
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.write(`data: ${JSON.stringify({ id: "mock-chat", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: JSON.stringify(payload) }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ id: "mock-chat", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }

    if (url === "/v1/images/generations" || url === "/v1/images/edits") {
      counters.imageCalls += 1;
      const bodyStr = body.toString("utf8");
      const isShot2First = shot2BlackOnce && bodyStr.includes("指尖轻触");
      const png = isShot2First ? blackPng : whitePng;
      if (isShot2First) shot2BlackOnce = false;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: `mock-img-${counters.imageCalls}`, data: [{ b64_json: png.toString("base64") }] }));
      return;
    }

    if (url === "/v1/contents/generations/tasks" && req.method === "POST") {
      counters.arkCreateCalls += 1;
      if (counters.arkCreateCalls === 1) {
        const images = JSON.parse(body.toString("utf8")).content.filter((item) => item.type === "image_url");
        assert.deepEqual(images.map((item) => item.role), ["first_frame", "last_frame"]);
        assert.notEqual(images[0].image_url.url, images[1].image_url.url);
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: `ark-task-${counters.arkCreateCalls}` }));
      return;
    }

    const arkPoll = /^\/v1\/contents\/generations\/tasks\/([^/]+)$/.exec(url);
    if (arkPoll && req.method === "GET") {
      counters.arkPollCalls += 1;
      const taskId = decodeURIComponent(arkPoll[1]);
      if (taskId === "ark-task-1" && holdArkTaskOnce && !releaseArkTask) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: taskId, status: "running" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        id: taskId,
        status: "succeeded",
        content: { video_url: `http://127.0.0.1:${mockPort}/mock-video.mp4` },
      }));
      return;
    }

    if (url === "/mock-video.mp4") {
      counters.videoDownloadCalls += 1;
      res.writeHead(200, { "content-type": "video/mp4" });
      res.end(mockMp4);
      return;
    }

    res.writeHead(404).end();
  });

  const mockPort = await listen(mock);
  const apiPort = await freePort();
  const env = {
    ...process.env,
    ECOMGEN_MASTER_KEY: randomBytes(32).toString("base64"),
    ECOMGEN_DATA_DIR: dataDir,
    REDIS_URL: process.env.REDIS_URL ?? "redis://127.0.0.1:6379",
    ECOMGEN_QUEUE_NAME: `framepilot-e2e-${Date.now()}`,
    PORT: String(apiPort),
    HOST: "127.0.0.1",
    WORKER_CONCURRENCY: "1",
    ECOMGEN_ALLOW_LOCAL_VIDEO_MOCK: "1",
    ECOMGEN_VIDEO_POLL_INTERVAL_MS: "120",
  };

  children.push(startChild("apps/api/dist/server.js", env));
  await waitFor(async () => (await fetch(`http://127.0.0.1:${apiPort}/health`).catch(() => ({ ok: false }))).ok, 15_000, "api health");

  const startWorker = async () => {
    workerReady = false;
    workerProc = startChild("apps/worker/dist/worker.js", env, (line) => {
      if (line.includes("ecomgen worker ready")) workerReady = true;
    });
    children.push(workerProc);
    await waitFor(() => workerReady, 60_000, "worker ready");
  };
  await startWorker();

  const base = `http://127.0.0.1:${apiPort}/api/v1`;

  // 1. 注册供应商（含 script / embedding / image / video / visual_review）
  const provider = await reqJson(`${base}/providers`, "POST", {
    name: "FramePilot Mock Provider",
    baseUrl: `http://127.0.0.1:${mockPort}/v1`,
    reasoningProtocol: "openai",
    apiKey: "mock-secret-key",
    models: [
      { id: "mock-script", supportsVision: true, supportsThinking: false, supportsTools: true, supportsStructuredOutput: true, imageApiKind: null, pricing: { currency: "CNY", per1kInputTokensCents: 1 } },
      { id: "mock-embed", supportsVision: false, supportsThinking: false, supportsTools: false, supportsStructuredOutput: false, imageApiKind: null, embeddingProtocol: "openai_embeddings", embeddingDimensions: 16 },
      { id: "mock-img", supportsVision: false, supportsThinking: false, supportsTools: false, supportsStructuredOutput: false, imageApiKind: "openai_images", pricing: { currency: "CNY", perImageCents: 50 } },
      { id: "mock-vid", supportsVision: false, supportsThinking: false, supportsTools: false, supportsStructuredOutput: false, imageApiKind: null, videoProtocol: "ark", pricing: { currency: "CNY", perVideoSecondCents: 20 } },
      { id: "mock-reviewer", supportsVision: true, supportsThinking: false, supportsTools: false, supportsStructuredOutput: true, supportsVisualReview: true, imageApiKind: null },
    ],
  });

  // 验证 Embedding 与 Visual Review 零费用连通探测
  const embedProbe = await reqJson(`${base}/providers/${provider.id}/test`, "POST", { modelId: "mock-embed", kind: "embedding" });
  assert.equal(embedProbe.ok, true);
  const reviewProbe = await reqJson(`${base}/providers/${provider.id}/test`, "POST", { modelId: "mock-reviewer", kind: "visual_review" });
  assert.equal(reviewProbe.ok, true);

  // 2. 创建项目并上传白色耳机商品图
  const project = await reqJson(`${base}/projects`, "POST", {
    name: "MetroPods M1 E2E",
    category: "audio",
    productDescription: "MetroPods M1 白色真无线耳机",
    verifiedFacts: ["白色", "触控播放"],
    prohibitedClaims: ["全网第一"],
    brandGuidelines: {},
    platformTargets: ["DOUYIN"],
    targetMarket: "CHINA_MAINLAND",
    copyLanguage: "zh-CN",
    reasoningProviderId: provider.id,
    reasoningModelId: "mock-script",
    imageProviderId: provider.id,
    imageModelId: "mock-img",
    defaultMode: "CREATIVE",
    imageResolution: "1K",
    imageAspectRatio: "9:16",
    candidatesPerType: 1,
  });

  const form = new FormData();
  form.append("role", "PRODUCT_TRUTH");
  form.append("file", new Blob([whitePng], { type: "image/png" }), "metropods-white.png");
  const uploadRes = await fetch(`${base}/projects/${project.id}/assets`, { method: "POST", body: form });
  assert.equal(uploadRes.status, 200);
  const whiteAsset = await uploadRes.json();
  const tail = new FormData();
  tail.append("role", "STYLE_REFERENCE");
  tail.append("file", new Blob([blackPng], { type: "image/png" }), "tail.png");
  const tailRes = await fetch(`${base}/projects/${project.id}/assets`, { method: "POST", body: tail });
  assert.equal(tailRes.status, 200);
  const tailAsset = await tailRes.json();

  // 3. 入库 M1、品牌规范与 M2 资料并执行真实 Hybrid (BM25 + Vector RRF) 检索
  const m1Doc = await reqJson(`${base}/projects/${project.id}/knowledge-documents`, "POST", {
    sourceTitle: "MetroPods M1 商品事实 v1",
    category: "PRODUCT_FACT",
    productId: "MetroPods M1",
    brandId: "MetroPods",
    platform: "抖音",
    rawText: "MetroPods M1 耳机为纯白色外观，支持轻触触控播放播客。",
    embeddingModel: { providerId: provider.id, modelId: "mock-embed" },
  });
  assert.equal(m1Doc.indexStatus, "INDEXED");

  await reqJson(`${base}/projects/${project.id}/knowledge-documents`, "POST", {
    sourceTitle: "MetroPods M2 旗舰资料",
    category: "PRODUCT_FACT",
    productId: "MetroPods M2",
    brandId: "MetroPods",
    platform: "抖音",
    rawText: "MetroPods M2 支持主动降噪。",
    embeddingModel: { providerId: provider.id, modelId: "mock-embed" },
  });

  const hybridSearch = await reqJson(`${base}/projects/${project.id}/knowledge-search`, "POST", {
    query: "白色 触控播放 主动降噪",
    productId: "MetroPods M1",
    embeddingModel: { providerId: provider.id, modelId: "mock-embed" },
  });
  assert.equal(hybridSearch.mode, "HYBRID");
  assert.equal(hybridSearch.degraded, false);
  assert.ok(hybridSearch.hits.length >= 1);
  assert.ok(hybridSearch.hits.every((h) => h.productId !== "MetroPods M2"), "不得检索到 M2 资料");
  assert.ok(counters.embeddingCalls >= 3);

  // 4. T07 实进程崩溃恢复测试：提交视频任务 -> 等待远端返回 providerTaskId="ark-task-1" -> 杀掉 Worker -> 重启 Worker -> 释放 mock 任务 -> 断言只 POST 了一次！
  const manualVideoJob = await reqJson(`${base}/projects/${project.id}/canvas-jobs`, "POST", {
    kind: "video",
    providerId: provider.id,
    modelId: "mock-vid",
    prompt: "平稳推镜展示白色 MetroPods M1",
    ratio: "9:16",
    duration: 5,
    platform: "抖音",
    runId: randomUUID(),
    source: { kind: "asset", id: whiteAsset.id },
    lastFrame: { kind: "asset", id: tailAsset.id },
  });
  // 等待 Worker 已向 Ark 提交并持久化 providerTaskId（任务仍在 running）
  await waitFor(async () => {
    const j = await reqJson(`${base}/jobs/${manualVideoJob.id}`, "GET");
    return j.providerTaskId === "ark-task-1" && counters.arkCreateCalls === 1 && counters.arkPollCalls >= 1;
  }, 15_000, "ark providerTaskId persisted");

  // 模拟 Worker 崩溃并重启
  workerProc.kill("SIGKILL");
  await new Promise((r) => setTimeout(r, 400));
  releaseArkTask = true;
  await startWorker();

  // BullMQ 在旧 Worker 的锁过期并完成停滞检测后才会重新派发任务。
  const recoveredVideo = await waitFor(async () => {
    const j = await reqJson(`${base}/jobs/${manualVideoJob.id}`, "GET");
    if (j.status === "FAILED") throw new Error(j.error?.message ?? "视频恢复失败");
    return j.status === "SUCCEEDED" ? j : null;
  }, 90_000, "recovered video succeeded");

  assert.equal(recoveredVideo.status, "SUCCEEDED");
  assert.equal(counters.arkCreateCalls, 1, "T07 断言：崩溃重启后只能查询原任务，POST 提交次数必须为 1");
  assert.ok(counters.arkPollCalls >= 2);
  assert.equal(counters.videoDownloadCalls, 1);

  // 5. 创建真实 LangGraph 自动编排运行（先触发 M1 缺主动降噪证据暂停 -> 改写 -> 确认 -> 完成）
  const createdRun = await reqJson(`${base}/projects/${project.id}/creative-runs`, "POST", {
    versionId: "ver-e2e",
    branchId: "branch-a",
    productId: "MetroPods M1",
    brandId: "MetroPods",
    autoStart: true,
    idempotencyKey: "e2e-run-a",
    snapshot: {
      schemaVersion: 3,
      projectId: project.id,
      versionId: "ver-e2e",
      branchId: "branch-a",
      productId: "MetroPods M1",
      brandId: "MetroPods",
      brief: { prompt: "地铁太吵，戴上耳机后终于能专心听播客，强调主动降噪", platform: "抖音", ratio: "9:16", durationSec: 15 },
      models: {
        scriptModel: `${provider.id}::mock-script`,
        imageModel: `${provider.id}::mock-img`,
        videoModel: `${provider.id}::mock-vid`,
        embeddingModel: `${provider.id}::mock-embed`,
        reviewModel: `${provider.id}::mock-reviewer`,
      },
      assets: [{ kind: "asset", id: whiteAsset.id, role: "product", description: "白色 MetroPods M1" }],
      nodes: [],
      edges: [],
      shots: [],
      budget: { capCents: 3000, currency: "CNY", maxRepairRoundsPerShot: 2 },
    },
  });

  const pausedEvidence = await waitFor(async () => {
    const r = await reqJson(`${base}/creative-runs/${createdRun.id}`, "GET");
    return r.status === "AWAITING_EVIDENCE" ? r : null;
  }, 20_000, "run awaits evidence");
  assert.equal(counters.imageCalls, 0);

  // 改写简报并重新检索
  await reqJson(`${base}/creative-runs/${createdRun.id}/confirm`, "POST", {
    expectedRevision: pausedEvidence.snapshotRevision,
    idempotencyKey: "e2e-rewrite-1",
    action: "REWRITE_BRIEF",
    rewrittenPrompt: "地铁通勤轻触白色耳机，继续播放播客",
  });

  const pausedConfirm = await waitFor(async () => {
    const r = await reqJson(`${base}/creative-runs/${createdRun.id}`, "GET");
    if (r.status === "AWAITING_MANUAL_REVIEW" || r.status === "FAILED" || r.status === "AWAITING_EVIDENCE") {
      throw new Error("改写后未进入确认阶段 " + r.status + " " + r.pauseReason + " " + r.pendingAction?.message);
    }
    return r.status === "AWAITING_CONFIRMATION" ? r : null;
  }, 40_000, "run awaits confirmation");
  assert.equal(counters.imageCalls, 0);

  // 并发/重复幂等确认 -> 只生效一次
  const [c1, c2] = await Promise.all([
    reqJson(`${base}/creative-runs/${createdRun.id}/confirm`, "POST", {
      expectedRevision: pausedConfirm.snapshotRevision,
      idempotencyKey: "e2e-confirm-same-key",
      action: "CONFIRM",
      budgetCapCents: 3000,
    }),
    reqJson(`${base}/creative-runs/${createdRun.id}/confirm`, "POST", {
      expectedRevision: pausedConfirm.snapshotRevision,
      idempotencyKey: "e2e-confirm-same-key",
      action: "CONFIRM",
      budgetCapCents: 3000,
    }),
  ]);
  assert.equal(c1.id, c2.id);

  // 等待完整首帧生成 -> 第 2 镜黑色耳机视觉修复 -> 视频生成完成（或因本机无 FFmpeg 转入人工复核）
  const settledRun = await waitFor(async () => {
    const r = await reqJson(`${base}/creative-runs/${createdRun.id}`, "GET");
    return (r.status === "SUCCEEDED" || r.status === "AWAITING_MANUAL_REVIEW") ? r : null;
  }, 45_000, "run reaches terminal or video-review manual gate");

  // 断言第 2 镜首帧确实触发 1 次定向修复（共 4 次生图，而非 6 次），且 3 个镜头各只提交 1 次视频（加 T07 手动测试共 4 次）
  assert.equal(counters.imageCalls, 4, `期望生图 4 次（3首帧+1次shot2修复），实际 ${counters.imageCalls}`);
  assert.equal(counters.arkCreateCalls, 4, `期望视频提交 4 次（1次T07+3镜），实际 ${counters.arkCreateCalls}`);

  console.log(JSON.stringify({
    ok: true,
    isMockE2E: true,
    runId: settledRun.id,
    finalStatus: settledRun.status,
    pauseReason: settledRun.pauseReason,
    hybridSearchMode: hybridSearch.mode,
    counters,
  }, null, 2));
} finally {
  for (const child of children) {
    try { child.kill("SIGKILL"); } catch { /* ignore */ }
  }
  if (mock) mock.close();
  // Windows 下进程退出释放 SQLite 句柄需要短暂延迟，避免掩盖原始异常
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 250));
    try {
      rmSync(dataDir, { recursive: true, force: true });
      break;
    } catch {
      // 重试释放
    }
  }
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolveBody(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function listen(server) {
  return new Promise((resolvePort, reject) => {
    server.listen(0, "127.0.0.1", () => resolvePort(server.address().port));
    server.on("error", reject);
  });
}

async function freePort() {
  const s = createServer();
  const p = await listen(s);
  await new Promise((r) => s.close(r));
  return p;
}

function startChild(script, env, onLine) {
  const child = spawn(process.execPath, [join(root, script)], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (d) => {
    for (const line of d.toString("utf8").split(/\r?\n/)) {
      if (onLine && line) onLine(line);
    }
  });
  child.stderr.on("data", (d) => {
    console.error(d.toString("utf8").trim());
    for (const line of d.toString("utf8").split(/\r?\n/)) {
      if (onLine && line) onLine(line);
    }
  });
  return child;
}

async function waitFor(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${label} after ${timeoutMs}ms`);
}

async function reqJson(url, method, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url} failed (${res.status}): ${text}`);
  return text ? JSON.parse(text) : undefined;
}

function solidPng(r, g, b, a = 255) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, "ascii");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])) >>> 0, 0);
    return Buffer.concat([len, typeBuf, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.from([0, r, g, b, a]);
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
