import { Type as T, type Static } from "@sinclair/typebox";
import { schemaRef } from "./ref.js";
import { JobStatus } from "./enums.js";

const text = T.String({ maxLength: 4000 });
const id = T.String({ minLength: 1, maxLength: 512 });
const uid = T.String({ format: "uuid" });
const amount = T.Number({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const count = T.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const nullable = T.Union([T.Number(), T.Null()]);
const metrics = {
  spend: amount, sales: T.Union([amount, T.Null()]), views: count, clicks: count,
  orders: T.Union([count, T.Null()]), refund: T.Optional(amount),
};
const external = T.String({ pattern: "^[1-9][0-9]{0,19}$" });
const scope = T.Object({
  advertiserId: external, adId: external, zone: T.Literal("Asia/Shanghai"),
  windowDays: T.Integer({ minimum: 1, maximum: 90 }),
}, { additionalProperties: false });
const query = { planId: id, date: T.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }), scope };
export const QianchuanQuery = T.Object(query, { $id: "#/components/schemas/QianchuanQuery", additionalProperties: false });
export type QianchuanQuery = Static<typeof QianchuanQuery>;
export const ReportLookup = T.Object({
  ...query, traceId: uid, time: text, issue: T.Optional(text), metrics: T.Optional(T.Object(metrics)),
}, { $id: "#/components/schemas/ReportLookup" });
export type ReportLookup = Static<typeof ReportLookup>;
export const ReportHistory = T.Object({ items: T.Array(schemaRef(ReportLookup)) }, { $id: "#/components/schemas/ReportHistory" });
const day = T.Object({
  ...metrics, date: T.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }), attributed: T.Boolean(),
  qianchuan: T.Optional(scope),
  curve: T.Optional(T.Array(T.Object({ second: T.Number({ minimum: 0, maximum: 180 }), viewers: count }), { minItems: 2, maxItems: 181 })),
  retention: T.Optional(T.Object({ starts: count, at3: count, at8: count, completed: count })),
});
export const DeliveryReport = T.Object({
  ...metrics, daily: T.Optional(T.Array(day, { minItems: 1 })),
}, { $id: "#/components/schemas/DeliveryReport" });
const report = schemaRef(DeliveryReport);
const videoHash = T.String({ pattern: "^[a-f0-9]{64}$" });
export const DeliveryVideo = T.Object({ hash: videoHash }, { $id: "#/components/schemas/DeliveryVideo" });
const material = T.Object({
  ...scope.properties, materialId: external, name: id, videoHash: T.Optional(videoHash),
  transcript: T.Optional(text), analysisJob: T.Optional(uid),
}, { additionalProperties: false });
const iteration = T.Object({
  id: uid, created: T.String({ format: "date-time" }), owner: id, brief: text, focus: id,
  due: T.String({ format: "date" }), delivered: T.Optional(T.Boolean()), variant: T.Optional(id),
  result: T.Optional(T.Object({
    savedAt: T.String({ format: "date-time" }), decision: text, note: text,
    before: report, after: report, target: amount, minimum: count,
  }, { additionalProperties: false })),
}, { additionalProperties: false });
const optimization = T.Object({
  baseline: report, target: amount, minimum: count, diagnosis: text, focus: text, brief: text,
  followUp: T.Optional(T.Object({ baseline: T.Optional(report), report, sample: T.Boolean(), conclusion: text })),
});
const automation = T.Object({
  approval: T.Union([T.Literal("已通过"), T.Literal("审核中"), T.Literal("已拒绝"), T.Literal("待核实")]),
  qualified: T.Boolean(), landing: T.Boolean(), words: text, enabled: T.Boolean(),
  strategy: T.Object({ target: nullable, minimum: nullable, rate: nullable, limit: nullable, rollback: nullable }),
  history: T.Array(text), rejection: T.Optional(text), originalId: T.Optional(id), optimization: T.Optional(optimization),
});
export const DeliveryPlan = T.Object({
  material: T.Optional(material),
  iterations: T.Optional(T.Array(iteration, { maxItems: 100 })),
  id, name: text, account: T.Union([T.Literal("dy-a"), T.Literal("dy-b"), T.Literal("ks"), T.Literal("red")]),
  status: T.Union([T.Literal("草稿"), T.Literal("投放中"), T.Literal("已暂停")]),
  creativeId: id, budget: amount, startDate: T.Optional(text), endDate: T.Optional(text), targetCost: T.Optional(amount),
  copy: T.Optional(text), audience: text, goal: text, note: T.Optional(text), report: T.Optional(report),
  automation: T.Optional(automation),
  business: T.Optional(T.Object({
    product: text, destination: text, price: nullable, cost: nullable, profit: nullable,
    mode: T.Union([T.Literal("按利润计算"), T.Literal("手动设置")]), tracking: T.Boolean(), inventory: T.Boolean(),
  })),
  placement: T.Optional(T.Object({
    channel: T.Union([T.Literal("智能投放"), T.Literal("信息流"), T.Literal("搜索")]),
    time: text, keywords: text, bidding: text,
  })),
  clipJobId: T.Optional(uid),
  annotations: T.Optional(T.Array(T.Object({
    from: amount, to: amount, speech: text, subtitle: text, sellingPoint: text,
  }), { maxItems: 180 })),
  experiment: T.Optional(T.Object({
    id: uid, createdAt: T.String({ format: "date-time" }), arm: T.Union([T.Literal("A"), T.Literal("B")]),
    group: T.Union([T.Literal(1), T.Literal(2)]), buckets: T.Array(T.Integer({ minimum: 0, maximum: 99 }), { minItems: 50, maxItems: 50, uniqueItems: true }),
    checked: T.Boolean(),
  })),
}, { $id: "#/components/schemas/DeliveryPlan", additionalProperties: false });
export type DeliveryPlan = Static<typeof DeliveryPlan>;
const workspace = { revision: count, plans: T.Array(schemaRef(DeliveryPlan)) };
export const DeliveryWorkspace = T.Object(workspace, { $id: "#/components/schemas/DeliveryWorkspace" });
export const SaveDeliveryInput = T.Object({
  ...workspace, source: T.Union([T.Literal("migration"), T.Literal("edit"), T.Literal("csv")]),
}, { $id: "#/components/schemas/SaveDeliveryInput" });
export type SaveDeliveryInput = Static<typeof SaveDeliveryInput>;

const source = T.Object({ kind: T.Union([T.Literal("canvas"), T.Literal("asset")]), id: uid }, { additionalProperties: false });
export const FilmInput = T.Object({
  versionId: id, name: id, ratio: T.Union([T.Literal("9:16"), T.Literal("16:9"), T.Literal("1:1")]),
  shots: T.Array(T.Object({
    shotId: id, seconds: T.Number({ minimum: 0.1, maximum: 60 }), video: source,
    audio: T.Optional(source), requireAudio: T.Optional(T.Boolean()), speech: T.Optional(text), sellingPoint: T.Optional(text), subtitle: T.String({ maxLength: 1000 }),
  }, { additionalProperties: false }), { minItems: 1, maxItems: 40 }),
}, { $id: "#/components/schemas/FilmInput", additionalProperties: false });
export type FilmInput = Static<typeof FilmInput>;
export const FilmList = T.Object({
  items: T.Array(T.Object({
    id: uid, name: id, versionId: id, status: schemaRef(JobStatus), progress: count, seconds: amount,
    timeline: T.Optional(schemaRef(FilmInput)), hash: T.Optional(text), error: T.Optional(text), createdAt: text,
  })),
}, { $id: "#/components/schemas/FilmList" });
