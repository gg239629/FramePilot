import { randomUUID } from "node:crypto";
import { compareMaterial, currentResult, testVariable } from "@ecomgen/contracts";
import type { FastifyInstance } from "fastify";
import { registerLookups } from "./qianchuan.js";
import { sameScope, dayIssue, sumMetrics, FilmInput, SaveDeliveryInput, materialKey, materialCreative, type DeliveryPlan } from "@ecomgen/contracts";
import { lastLookup, listFilms, readDelivery, requestFingerprint, saveDelivery, videoPath } from "@ecomgen/core";
import type { ApiContext } from "../context.js";
import { ApiError } from "../errors.js";
import { ensureProject, missing, sendStored } from "../helpers.js";
import { sendVideoRange } from "./canvas.js";
import { parseBody } from "../http-input.js";
import { parameter } from "../input-normalizers.js";

function invalid(message: string): never {
  throw new ApiError(400, "VALIDATION_ERROR", message);
}

function validateReport(plan: DeliveryPlan) {
  const report = plan.report;
  if (!report) return;
  if (report.clicks > report.views) invalid("计划点击无效");
  if (!report.daily) {
    if (report.orders === null || report.sales === null || report.orders > report.clicks) invalid("累计成交数据无效");
    return;
  }
  let last = "";
  const scope = report.daily[0]?.qianchuan;
  if (scope && !plan.account.startsWith("dy-")) invalid("千川仅支持抖音计划");
  for (const day of report.daily) {
    const issue = dayIssue(day);
    if (issue) invalid(issue);
    if (day.date <= last) invalid("日报日期必须升序且唯一");
    if (!sameScope(scope, day.qianchuan, true)) invalid("同一计划不能混用平台、账户、计划或归因窗口");
    last = day.date;
  }
  const totals = sumMetrics(report.daily);
  for (const key of ["sales", "spend", "views", "clicks", "orders", "refund"] as const) {
    if (report[key] !== totals[key]) invalid("日报与累计指标不一致");
  }
}

function validateTimeline(ctx: ApiContext, plan: DeliveryPlan) {
  const isFilm = plan.creativeId.startsWith("film:");
  if (plan.annotations && !isFilm) invalid("仅可标注项目成片");
  if (!isFilm) return;
  const job = ctx.repository.getJob(plan.creativeId.slice(5));
  if (job?.type !== "FILM") invalid("成片不存在");
  const length = (job.input as FilmInput).shots.reduce((n, shot) => n + Math.round(shot.seconds * 30), 0) / 30;
  const shots = (job.input as FilmInput).shots;
  if (plan.annotations && plan.annotations.length !== shots.length) invalid("标注应对应每个镜头");
  let frames = 0;
  for (const [index, mark] of (plan.annotations ?? []).entries()) {
    if (Math.abs(mark.from - frames / 30) > 0.001) invalid("标注必须从镜头开始时间起算");
    frames += Math.round(shots[index]!.seconds * 30);
    if (Math.abs(mark.to - frames / 30) > 0.001) invalid("标注必须对应镜头结束时间");
    if (mark.from >= mark.to || mark.to > length + 0.001) invalid("标注时间超出成片");
  }
  for (const d of plan.report?.daily ?? []) {
    if (d.curve && Math.abs(d.curve.at(-1)!.second - length) > 0.05) invalid("曲线最后一点必须对应成片完播时间");
    if (d.retention && length <= 8) invalid("短片请单独导入观看曲线");
  }
}

function validateCreative(ctx: ApiContext, project: string, plan: DeliveryPlan, legacy: boolean) {
  const { repository, storage } = ctx;
  const [kind, id] = plan.creativeId.split(":");
  if (!id || (kind !== "clip" && plan.creativeId !== kind + ":" + id)) invalid("素材标识无效");
  if (kind === "clip") {
    if (!plan.clipJobId && legacy) return;
    if (plan.creativeId.includes("@") && !plan.creativeId.endsWith("@" + plan.clipJobId)) invalid("镜头版本与任务不匹配");
    if (plan.clipJobId && videoPath(repository, storage, project, { kind: "canvas", id: plan.clipJobId })) return;
    if (legacy && plan.clipJobId && !repository.getJob(plan.clipJobId)) {
      delete plan.clipJobId;
      return;
    }
  } else if (!plan.clipJobId) {
    if (kind === "film") {
      const job = repository.getJob(id);
      if (job?.projectId === project && job.type === "FILM" && job.status === "SUCCEEDED") return;
    }
    if (kind === "asset" || kind === "output") {
      const media = kind === "asset" ? repository.getAsset(id) : repository.getOutput(id);
      if (media?.projectId === project || (legacy && !media)) return;
    }
  }
  invalid("投放素材不可用或不属于本项目");
}

/** 项目投放仅保存计划与报表。成片任务只传服务端已校验的媒体标识。 */
export function registerDeliveryRoutes(app: FastifyInstance, ctx: ApiContext) {
  const { database, repository, storage } = ctx;
  registerLookups(app, ctx);
  const delivery = "/api/v1/projects/:projectId/delivery";
  const films = "/api/v1/projects/:projectId/films";
  app.post(delivery + "/videos", async request => {
    const project = parameter(request, "projectId");
    ensureProject(repository, project);
    if (!request.isMultipart()) invalid("请上传 MP4 视频文件");
    const limit = 100 * 1024 * 1024;
    const file = await request.file({ limits: { fileSize: limit + 1, files: 1 }, throwFileSizeLimit: false });
    if (!file || file.fieldname !== "file" || file.mimetype !== "video/mp4") invalid("请选择 MP4 视频");
    const bytes = await file.toBuffer();
    if (file.file.truncated || bytes.length > limit) invalid("视频不能超过 100 MB");
    if (bytes.length < 32 || bytes.toString("ascii", 4, 8) !== "ftyp" ||
        !/^(isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|dash)$/.test(bytes.toString("ascii", 8, 12)) ||
        !bytes.includes(Buffer.from("moov")) || !bytes.includes(Buffer.from("mdat"))) invalid("视频格式无效，请重新导出 MP4");
    return storage.putDeliveryVideo(project, bytes);
  });
  app.get(delivery + "/videos/:hash", async (request, reply) => {
    const project = parameter(request, "projectId");
    ensureProject(repository, project);
    const hash = parameter(request, "hash");
    if (!/^[a-f0-9]{64}$/.test(hash)) invalid("视频标识无效");
    const storagePath = storage.deliveryVideoPath(project, hash);
    if (!await storage.exists(storagePath)) missing("video", hash);
    reply.header("Accept-Ranges", "bytes").header("X-Content-Type-Options", "nosniff");
    if (request.headers.range) return sendVideoRange(request, reply, storage, storagePath);
    return sendStored(request, reply, storage, { storagePath, mimeType: "video/mp4" }, "video", hash);
  });
  app.get(delivery, async request => {
    const project = parameter(request, "projectId");
    ensureProject(repository, project);
    const { revision } = request.query as { revision?: string };
    if (revision !== undefined && (!Number.isSafeInteger(Number(revision)) || Number(revision) < 1)) invalid("版本号必须是正整数");
    const result = readDelivery(database, project, revision === undefined ? undefined : Number(revision));
    if (revision !== undefined && !result.revision) missing("delivery revision", revision);
    return result;
  });
  app.put(delivery, { bodyLimit: 16 * 1024 * 1024 }, async request => {
    const project = parameter(request, "projectId");
    ensureProject(repository, project);
    const input = parseBody(SaveDeliveryInput, request.body);
    const previous = new Map(readDelivery(database, project).plans.map(p => [p.id, p]));
    const ids = new Set<string>();
    const bound = new Set<string>();
    const materials = new Set<string>();
    const materialPlans = new Set<string>();
    const files = new Map<string, string>();
    const references = new Set(input.plans.flatMap(p => p.material ? [materialCreative(p.material)] : []));
    const byId = new Map(input.plans.map(plan => [plan.id, plan]));
    const variants = new Set<string>();
    const tasks = new Set<string>();
    for (const plan of input.plans) {
      if (ids.has(plan.id)) invalid("计划 ID 重复");
      ids.add(plan.id);
      validateReport(plan);
      const old = previous.get(plan.id);
      const scope = plan.report?.daily?.[0]?.qianchuan;
      const material = plan.material;
      if (old?.material && (!material || materialKey(old.material) !== materialKey(material) ||
          old.material.windowDays !== material.windowDays || old.account !== plan.account)) invalid("已导入的素材归属或归因窗口不可变更");
      if (material) {
        if (scope || !plan.report?.daily || !plan.account.startsWith("dy-") || plan.goal !== "商品成交" ||
            plan.status !== "草稿" || plan.automation?.enabled) invalid("素材日报仅支持抖音商品成交，不能用于模拟开投");
        if (old?.material && (old.business?.product !== plan.business?.product ||
            (old.business?.price != null && old.business.price !== plan.business?.price) ||
            (old.audience && old.audience !== plan.audience) || (old.copy && old.copy !== plan.copy))) {
          invalid("已有素材的商品、单价、受众与文案不可覆盖");
        }
        if (materials.has(materialKey(material))) invalid("同一广告主、计划和素材不能重复导入");
        materials.add(materialKey(material));
        materialPlans.add(material.advertiserId + "/" + material.adId);
        if (plan.creativeId.startsWith("material:") && plan.creativeId !== materialCreative(material)) invalid("素材编号与计划不符");
        if (material.videoHash) {
          const key = materialCreative(material);
          if (files.has(key) && files.get(key) !== material.videoHash) invalid("同一素材绑定了不同视频");
          files.set(key, material.videoHash);
          if (old?.material?.videoHash !== material.videoHash && !await storage.exists(storage.deliveryVideoPath(project, material.videoHash))) {
            invalid("视频不存在或不属于本项目");
          }
        }
        if (material.analysisJob) {
          const job = repository.getJob(material.analysisJob);
          const ref = job?.input.materialReview as { planId?: string; hash?: string } | undefined;
          if (!material.videoHash || job?.projectId !== project || job.type !== "CANVAS" || ref?.planId !== plan.id || ref.hash !== material.videoHash) {
            invalid("分析任务与当前视频不匹配");
          }
        }
      }
      for (const item of plan.iterations ?? []) {
        if (!material || tasks.has(item.id) || !item.owner.trim() || !item.focus.trim() || !item.brief.trim()) invalid("请核对改版任务及编号");
        tasks.add(item.id);
        const peer = item.variant && byId.get(item.variant);
        if (item.variant) {
          if (!peer || !testVariable(plan, peer) || variants.has(peer.id)) invalid("新版须为同口径、未关联的单变量对照");
          variants.add(peer.id);
        }
        if (item.result) {
          if (!peer || !item.result.note.trim()) invalid("复查缺少新版或复查记录");
          const saved = old?.iterations?.find(t => t.id === item.id);
          if (saved?.variant === peer.id && JSON.stringify(saved.result) === JSON.stringify(item.result)) continue;
          const comparison = compareMaterial(plan, peer);
          if (!comparison.snapshot || !currentResult(item.result, comparison.snapshot)) invalid("日报或条件已变化，请重新复查");
        }
      }
      const existing = old?.report?.daily?.[0]?.qianchuan;
      if (existing && (!sameScope(existing, scope, true) || plan.account !== old?.account)) invalid("已有千川绑定不可变更");
      if (scope) {
        const key = scope.advertiserId + "/" + scope.adId;
        if (bound.has(key)) invalid("同一千川计划不能在项目内重复绑定");
        bound.add(key);
        const fields = ["views", "clicks", "spend", "orders", "sales"] as const;
        const before = new Map(old?.report?.daily?.map(d => [d.date, d]));
        for (const day of plan.report?.daily ?? []) {
          const saved = before.get(day.date);
          if (saved?.qianchuan && fields.every(k => saved[k] === day[k])) continue;
          const result = lastLookup(database, project, plan.id, day.date);
          if (!result?.metrics || !sameScope(result.scope, scope, true) || fields.some(k => result.metrics![k] !== day[k])) {
            invalid("日报与最近一次千川查询不符，请重新对账");
          }
        }
      }
      validateTimeline(ctx, plan);
      if (!old || old.creativeId !== plan.creativeId || old.clipJobId !== plan.clipJobId) {
        if (old?.report) invalid("已有报表的计划更换素材需要创建新版");
        if (!material || !references.has(plan.creativeId)) validateCreative(ctx, project, plan, input.source === "migration");
      }
    }
    for (const key of bound) if (materialPlans.has(key)) invalid("同一计划不能同时汇总千川计划报表和素材明细");
    const result = saveDelivery(database, project, input);
    if (!result) throw new ApiError(409, "CONFLICT", "其他窗口已更新投放数据，请重新读取最新版本");
    return result;
  });
  app.get(films, async request => {
    const project = parameter(request, "projectId");
    ensureProject(repository, project);
    return { items: listFilms(database, project) };
  });
  app.post(films, async (request, reply) => {
    const projectId = parameter(request, "projectId");
    ensureProject(repository, projectId);
    const input = parseBody(FilmInput, request.body);
    if (input.shots.reduce((total, s) => total + s.seconds, 0) > 180) invalid("成片最长 180 秒");
    for (const shot of input.shots) {
      for (const ref of shot.audio ? [shot.video, shot.audio] : [shot.video]) {
        const path = videoPath(repository, storage, projectId, ref);
        if (!path || !await storage.exists(path)) invalid("镜头视频不存在或不属于当前项目");
      }
    }
    const fingerprint = requestFingerprint({ type: "FILM", projectId, input });
    const result = database.transaction(() => {
      const existing = repository.findJobByFingerprint(projectId, fingerprint);
      if (existing && !existing.cancelRequested) return { job: existing, created: false };
      const job = repository.createJob({
        id: randomUUID(), projectId, storyboardItemId: null, type: "FILM", input,
        requestFingerprint: fingerprint,
      });
      return { job, created: true };
    }).immediate();
    if (result.created) await ctx.enqueueOrMarkFailed(result.job, "film");
    return reply.code(202).send(result.job);
  });
}
