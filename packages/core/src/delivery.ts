import type { ReportLookup, DeliveryPlan, FilmInput, SaveDeliveryInput } from "@ecomgen/contracts";
import type { SqliteDatabase } from "./database.js";
import type { LocalAssetStore } from "./files.js";
import type { EcomRepository } from "./repository.js";
import { requestFingerprint } from "./fingerprint.js";

/** API 和 Worker 均按归属解析文件，合成请求不能传入任意路径或 URL。 */
export function videoPath(repo: EcomRepository, storage: LocalAssetStore, projectId: string, source: FilmInput["shots"][number]["video"]) {
  if (source.kind === "asset") {
    const asset = repo.getAsset(source.id);
    if (asset?.projectId === projectId && asset.mimeType.startsWith("video/")) return asset.storagePath;
  } else {
    const job = repo.getJob(source.id);
    if (job?.projectId === projectId && job.type === "CANVAS" && job.input.kind === "video" && job.status === "SUCCEEDED") {
      return storage.canvasPath(projectId, job.id, "video");
    }
  }
}

/** 每个项目的历史快照只追加，删除计划后重开旧浏览器也不会重新导入。 */
export function readDelivery(db: SqliteDatabase, project: string, revision?: number) {
  const row = db.prepare(`SELECT revision, plans_json FROM delivery_revisions
    WHERE project_id = ? AND (? IS NULL OR revision = ?) ORDER BY revision DESC LIMIT 1`)
    .get(project, revision ?? null, revision ?? null) as { revision: number; plans_json: string } | undefined;
  return { revision: row?.revision ?? 0, plans: row ? JSON.parse(row.plans_json) as DeliveryPlan[] : [] };
}

/** 在同一写事务中比较版本、保存变更来源并刷新日报索引。重复提交相同内容直接返回当前版本。 */
export function saveDelivery(db: SqliteDatabase, project: string, input: SaveDeliveryInput) {
  const fingerprint = requestFingerprint(input.plans);
  return db.transaction(() => {
    const latest = db.prepare("SELECT revision, fingerprint FROM delivery_revisions WHERE project_id=? ORDER BY revision DESC LIMIT 1")
      .get(project) as { revision: number; fingerprint: string } | undefined;
    if (latest?.fingerprint === fingerprint) return readDelivery(db, project);
    if ((latest?.revision ?? 0) !== input.revision || (input.source === "migration" && latest)) return undefined;
    const revision = input.revision + 1;
    db.prepare("INSERT INTO delivery_revisions VALUES (?,?,?,?,?,?)")
      .run(project, revision, input.source, fingerprint, JSON.stringify(input.plans), new Date().toISOString());
    db.prepare("DELETE FROM delivery_days WHERE project_id=?").run(project);
    const add = db.prepare("INSERT INTO delivery_days VALUES (?,?,?,?,?,?,?,?,?)");
    for (const plan of input.plans) {
      const platform = plan.account === "red" ? "小红书" : plan.account === "ks" ? "快手" : "抖音";
      for (const row of plan.report?.daily ?? []) {
        const scope = row.qianchuan ?? plan.material;
        add.run(project, row.qianchuan ? "巨量千川" : platform, scope?.advertiserId ?? plan.account, plan.id, plan.clipJobId ?? plan.creativeId, row.date,
          scope ? [scope.zone, scope.windowDays, scope.adId].join("/") : "click_order_v1", revision, JSON.stringify(row));
      }
    }
    return { revision, plans: input.plans };
  }).immediate();
}

/** 成片内容哈希在正式文件就绪后写入，查询只向成功任务公开。 */
export function recordFilm(db: SqliteDatabase, jobId: string, hash: string) {
  db.prepare("INSERT INTO film_outputs(job_id,hash) VALUES (?,?) ON CONFLICT(job_id) DO UPDATE SET hash=excluded.hash")
    .run(jobId, hash);
}

/** 版本与合成清单保存在 jobs 里，便于重启后继续追踪。 */
export function listFilms(db: SqliteDatabase, project: string) {
  const rows = db.prepare(`SELECT j.id, j.input_json, j.status, j.created_at, j.progress, j.error_json, f.hash
    FROM jobs j LEFT JOIN film_outputs f ON j.id=f.job_id
    WHERE j.project_id=? AND j.type='FILM' ORDER BY j.created_at DESC`).all(project) as Array<{
      id: string; input_json: string; status: string; created_at: string; progress: number; error_json?: string; hash?: string;
    }>;
  return rows.map(row => {
    const input: FilmInput = JSON.parse(row.input_json);
    return {
      id: row.id, name: input.name, versionId: input.versionId, status: row.status, progress: row.progress,
      timeline: row.status === "SUCCEEDED" ? input : undefined,
      seconds: input.shots.reduce((n, s) => n + Math.round(s.seconds * 30), 0) / 30, createdAt: row.created_at,
      hash: row.status === "SUCCEEDED" ? row.hash : undefined,
      error: row.error_json ? JSON.parse(row.error_json).message : undefined,
    };
  });
}

/** 只存白名单字段，即使用户未采用查询结果也能追踪错误。 */
export function logLookup(db: SqliteDatabase, project: string, result: ReportLookup) {
  db.prepare("INSERT INTO delivery_lookups VALUES (?,?,?)").run(project, result.traceId, JSON.stringify(result));
  return result;
}

/** 查询记录与项目隔离。 */
export function recentLookups(db: SqliteDatabase, project: string) {
  const rows = db.prepare("SELECT lookup_json FROM delivery_lookups WHERE project_id=? ORDER BY rowid DESC LIMIT 30")
    .all(project) as { lookup_json: string }[];
  return rows.map(row => JSON.parse(row.lookup_json) as ReportLookup);
}

/** 新写入的千川指标必须来自本项目、本计划同一天的最近一次成功查询。 */
export function lastLookup(db: SqliteDatabase, project: string, planId: string, date: string) {
  const row = db.prepare(`SELECT lookup_json FROM delivery_lookups WHERE project_id=?
    AND json_extract(lookup_json, '$.planId')=? AND json_extract(lookup_json, '$.date')=?
    AND json_type(lookup_json, '$.metrics')='object' ORDER BY rowid DESC LIMIT 1`)
    .get(project, planId, date) as { lookup_json: string } | undefined;
  return row ? JSON.parse(row.lookup_json) as ReportLookup : undefined;
}
