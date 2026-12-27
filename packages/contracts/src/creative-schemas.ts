import { Type, type Static } from "@sinclair/typebox";
import { stringEnumSchema } from "./enums.js";
import { schemaRef } from "./ref.js";

export const CREATIVE_RUN_STATUSES = [
  "QUEUED",
  "RUNNING",
  "AWAITING_CONFIRMATION",
  "AWAITING_EVIDENCE",
  "AWAITING_MANUAL_REVIEW",
  "PAUSED",
  "SUCCEEDED",
  "FAILED",
  "CANCELLED",
] as const;
export const CreativeRunStatus = stringEnumSchema(CREATIVE_RUN_STATUSES, "#/components/schemas/CreativeRunStatus");
export type CreativeRunStatus = Static<typeof CreativeRunStatus>;

export const CREATIVE_STEP_NAMES = [
  "PARSE_BRIEF",
  "RETRIEVE_EVIDENCE",
  "ASSEMBLE_CONTEXT",
  "GENERATE_SCRIPT",
  "VALIDATE_SCRIPT",
  "CONFIRM_PLAN",
  "GENERATE_FRAME",
  "REVIEW_FRAME",
  "REPAIR_FRAME",
  "GENERATE_VIDEO",
  "REVIEW_VIDEO",
  "REPAIR_VIDEO",
  "DELIVER",
] as const;
export const CreativeStepName = stringEnumSchema(CREATIVE_STEP_NAMES, "#/components/schemas/CreativeStepName");
export type CreativeStepName = Static<typeof CreativeStepName>;

export const CREATIVE_STEP_STATUSES = [
  "PENDING",
  "QUEUED",
  "RUNNING",
  "WAITING_JOB",
  "AWAITING_INPUT",
  "SUCCEEDED",
  "FAILED",
  "CANCELLED",
  "SKIPPED",
] as const;
export const CreativeStepStatus = stringEnumSchema(CREATIVE_STEP_STATUSES, "#/components/schemas/CreativeStepStatus");
export type CreativeStepStatus = Static<typeof CreativeStepStatus>;

export const CREATIVE_ENQUEUE_STATES = ["NOT_NEEDED", "PENDING_ENQUEUE", "ENQUEUED", "DISPATCH_FAILED"] as const;
export const CreativeEnqueueState = stringEnumSchema(CREATIVE_ENQUEUE_STATES, "#/components/schemas/CreativeEnqueueState");
export type CreativeEnqueueState = Static<typeof CreativeEnqueueState>;

export const KNOWLEDGE_CATEGORIES = ["PRODUCT_FACT", "BRAND_GUIDELINE", "PLATFORM_RULE", "HISTORICAL_CREATIVE"] as const;
export const KnowledgeCategory = stringEnumSchema(KNOWLEDGE_CATEGORIES, "#/components/schemas/KnowledgeCategory");
export type KnowledgeCategory = Static<typeof KnowledgeCategory>;

export const KNOWLEDGE_DOCUMENT_STATUSES = ["ACTIVE", "INACTIVE", "REVOKED"] as const;
export const KnowledgeDocumentStatus = stringEnumSchema(KNOWLEDGE_DOCUMENT_STATUSES, "#/components/schemas/KnowledgeDocumentStatus");
export type KnowledgeDocumentStatus = Static<typeof KnowledgeDocumentStatus>;

export const REVIEW_VERDICTS = ["PASS", "NEEDS_REPAIR", "NEEDS_MANUAL_REVIEW"] as const;
export const ReviewVerdict = stringEnumSchema(REVIEW_VERDICTS, "#/components/schemas/ReviewVerdict");
export type ReviewVerdict = Static<typeof ReviewVerdict>;

export const REVIEW_STAGES = ["FRAME", "VIDEO"] as const;
export const ReviewStage = stringEnumSchema(REVIEW_STAGES, "#/components/schemas/ReviewStage");
export type ReviewStage = Static<typeof ReviewStage>;

export const SHOT_CHANGE_KINDS = ["visual", "frame", "motion", "duration", "dialogue", "subtitle"] as const;
export const ShotChangeKind = stringEnumSchema(SHOT_CHANGE_KINDS, "#/components/schemas/ShotChangeKind");
export type ShotChangeKind = Static<typeof ShotChangeKind>;

export const ScriptClaim = Type.Object({
  claimId: Type.String({ minLength: 1, maxLength: 64 }),
  shotId: Type.String({ minLength: 1, maxLength: 64 }),
  claimText: Type.String({ minLength: 1, maxLength: 500 }),
  evidenceIds: Type.Array(Type.String({ minLength: 1, maxLength: 128 }), { maxItems: 10 }),
  verified: Type.Optional(Type.Boolean()),
  issues: Type.Optional(Type.Array(Type.String())),
}, { $id: "#/components/schemas/ScriptClaim" });
export type ScriptClaim = Static<typeof ScriptClaim>;

export const ScriptValidationIssue = Type.Object({
  code: Type.String({ minLength: 1 }),
  shotId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  field: Type.String({ minLength: 1 }),
  expected: Type.String(),
  actual: Type.String(),
  message: Type.String(),
  severity: Type.Union([Type.Literal("error"), Type.Literal("warning")]),
  hardBlock: Type.Boolean(),
}, { $id: "#/components/schemas/ScriptValidationIssue" });
export type ScriptValidationIssue = Static<typeof ScriptValidationIssue>;

export const CreativeSnapshotNode = Type.Object({
  id: Type.String({ minLength: 1, maxLength: 128 }),
  kind: Type.Union([
    Type.Literal("material"),
    Type.Literal("prompt"),
    Type.Literal("cast"),
    Type.Literal("product"),
    Type.Literal("text2img"),
    Type.Literal("img2vid"),
    Type.Literal("audio"),
    Type.Literal("output"),
  ]),
  title: Type.String({ maxLength: 200 }),
  branchId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
  shotId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
  materialRole: Type.Optional(Type.Union([Type.Literal("actor"), Type.Literal("product"), Type.Literal("scene")])),
  scriptShotIndex: Type.Optional(Type.Integer({ minimum: 0, maximum: 15 })),
  reference: Type.Optional(Type.Object({
    kind: Type.Union([Type.Literal("asset"), Type.Literal("output"), Type.Literal("canvas"), Type.Literal("portrait"), Type.Literal("face")]),
    id: Type.String({ format: "uuid" }),
  })),
  prompt: Type.String({ maxLength: 16000 }),
  model: Type.String({ maxLength: 300 }),
  aspectRatio: Type.Optional(Type.Union([Type.Literal("9:16"), Type.Literal("16:9"), Type.Literal("1:1")])),
  durationSec: Type.Optional(Type.Integer({ minimum: 1, maximum: 60 })),
  jobId: Type.Optional(Type.String({ format: "uuid" })),
  status: Type.Optional(Type.Union([Type.Literal("IDLE"), Type.Literal("RENDERING"), Type.Literal("READY")])),
}, { $id: "#/components/schemas/CreativeSnapshotNode" });
export type CreativeSnapshotNode = Static<typeof CreativeSnapshotNode>;

export const CreativeSnapshotEdge = Type.Object({
  id: Type.String({ minLength: 1, maxLength: 128 }),
  fromNodeId: Type.String({ minLength: 1, maxLength: 128 }),
  toNodeId: Type.String({ minLength: 1, maxLength: 128 }),
}, { $id: "#/components/schemas/CreativeSnapshotEdge" });
export type CreativeSnapshotEdge = Static<typeof CreativeSnapshotEdge>;

export const CreativeSnapshotShot = Type.Object({
  shotId: Type.String({ minLength: 1, maxLength: 128 }),
  revision: Type.Integer({ minimum: 1 }),
  durationSec: Type.Integer({ minimum: 1, maximum: 60 }),
  visualDesc: Type.String({ maxLength: 4000 }),
  motionPrompt: Type.String({ maxLength: 2000 }),
  dialogue: Type.String({ maxLength: 1000 }),
  subtitleOverlay: Type.Optional(Type.String({ maxLength: 500 })),
  locked: Type.Optional(Type.Boolean()),
  frameSourceKind: Type.Optional(Type.Union([Type.Literal("OUTPUT"), Type.Literal("ASSET"), Type.Literal("MODEL_PORTRAIT"), Type.Literal("CANVAS"), Type.Literal("NONE")])),
  frameSourceId: Type.Optional(Type.Union([Type.String({ format: "uuid" }), Type.Null()])),
  frameJobId: Type.Optional(Type.Union([Type.String({ format: "uuid" }), Type.Null()])),
  videoJobId: Type.Optional(Type.Union([Type.String({ format: "uuid" }), Type.Null()])),
  imageModel: Type.Optional(Type.String({ maxLength: 300 })),
  videoModel: Type.Optional(Type.String({ maxLength: 300 })),
  evidenceIds: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
  reviewRequired: Type.Optional(Type.Boolean()),
  staleVideo: Type.Optional(Type.Boolean()),
}, { $id: "#/components/schemas/CreativeSnapshotShot" });
export type CreativeSnapshotShot = Static<typeof CreativeSnapshotShot>;

export const CreativeModelSelection = Type.Object({
  scriptModel: Type.Optional(Type.Union([Type.String({ maxLength: 300 }), Type.Null()])),
  imageModel: Type.Optional(Type.Union([Type.String({ maxLength: 300 }), Type.Null()])),
  videoModel: Type.Optional(Type.Union([Type.String({ maxLength: 300 }), Type.Null()])),
  embeddingModel: Type.Optional(Type.Union([Type.String({ maxLength: 300 }), Type.Null()])),
  reviewModel: Type.Optional(Type.Union([Type.String({ maxLength: 300 }), Type.Null()])),
}, { $id: "#/components/schemas/CreativeModelSelection" });
export type CreativeModelSelection = Static<typeof CreativeModelSelection>;

export const CreativeSnapshot = Type.Object({
  schemaVersion: Type.Integer({ minimum: 1 }),
  projectId: Type.String({ format: "uuid" }),
  versionId: Type.String({ minLength: 1, maxLength: 128 }),
  branchId: Type.String({ minLength: 1, maxLength: 128 }),
  productId: Type.Optional(Type.Union([Type.String({ maxLength: 128 }), Type.Null()])),
  brandId: Type.Optional(Type.Union([Type.String({ maxLength: 128 }), Type.Null()])),
  rootNodeId: Type.Optional(Type.Union([Type.String({ maxLength: 128 }), Type.Null()])),
  targetNodeIds: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 128 }))),
  skipScript: Type.Optional(Type.Boolean()),
  brief: Type.Object({
    prompt: Type.String({ maxLength: 16000 }),
    platform: Type.String({ maxLength: 40 }),
    ratio: Type.Union([Type.Literal("9:16"), Type.Literal("16:9"), Type.Literal("1:1")]),
    durationSec: Type.Integer({ minimum: 4, maximum: 60 }),
    style: Type.Optional(Type.String({ maxLength: 80 })),
    storySummary: Type.Optional(Type.String({ maxLength: 2000 })),
  }),
  models: schemaRef(CreativeModelSelection),
  assets: Type.Array(Type.Object({
    kind: Type.Union([Type.Literal("asset"), Type.Literal("output"), Type.Literal("canvas"), Type.Literal("portrait"), Type.Literal("face")]),
    id: Type.String({ format: "uuid" }),
    role: Type.Union([Type.Literal("actor"), Type.Literal("product"), Type.Literal("scene")]),
    version: Type.Optional(Type.String({ maxLength: 128 })),
    description: Type.Optional(Type.String({ maxLength: 2000 })),
  })),
  nodes: Type.Array(schemaRef(CreativeSnapshotNode)),
  edges: Type.Array(schemaRef(CreativeSnapshotEdge)),
  shots: Type.Array(schemaRef(CreativeSnapshotShot)),
  budget: Type.Object({
    capCents: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    currency: Type.String({ minLength: 1, maxLength: 16 }),
    maxRepairRoundsPerShot: Type.Optional(Type.Integer({ minimum: 0, maximum: 5 })),
  }),
}, { $id: "#/components/schemas/CreativeSnapshot" });
export type CreativeSnapshot = Static<typeof CreativeSnapshot>;

export const CreateCreativeRunInput = Type.Object({
  versionId: Type.String({ minLength: 1, maxLength: 128 }),
  branchId: Type.String({ minLength: 1, maxLength: 128 }),
  productId: Type.Optional(Type.Union([Type.String({ maxLength: 128 }), Type.Null()])),
  brandId: Type.Optional(Type.Union([Type.String({ maxLength: 128 }), Type.Null()])),
  rootNodeId: Type.Optional(Type.Union([Type.String({ maxLength: 128 }), Type.Null()])),
  targetNodeIds: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 128 }))),
  skipScript: Type.Optional(Type.Boolean()),
  autoStart: Type.Optional(Type.Boolean()),
  idempotencyKey: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
  snapshot: schemaRef(CreativeSnapshot),
}, { $id: "#/components/schemas/CreateCreativeRunInput" });
export type CreateCreativeRunInput = Static<typeof CreateCreativeRunInput>;

export const ConfirmCreativeRunInput = Type.Object({
  expectedRevision: Type.Integer({ minimum: 1 }),
  idempotencyKey: Type.String({ minLength: 1, maxLength: 128 }),
  action: Type.Optional(Type.Union([
    Type.Literal("CONFIRM"),
    Type.Literal("SUPPLEMENT_EVIDENCE"),
    Type.Literal("REWRITE_BRIEF"),
    Type.Literal("APPROVE_DELIVERY"),
    Type.Literal("RESOLVE_MANUAL"),
  ])),
  budgetCapCents: Type.Optional(Type.Union([Type.Integer({ minimum: 0 }), Type.Null()])),
  budgetCurrency: Type.Optional(Type.String({ minLength: 1, maxLength: 16 })),
  supplementText: Type.Optional(Type.String({ maxLength: 20000 })),
  supplementTitle: Type.Optional(Type.String({ maxLength: 200 })),
  rewrittenPrompt: Type.Optional(Type.String({ maxLength: 16000 })),
  approvedShotIds: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
  note: Type.Optional(Type.String({ maxLength: 1000 })),
}, { $id: "#/components/schemas/ConfirmCreativeRunInput" });
export type ConfirmCreativeRunInput = Static<typeof ConfirmCreativeRunInput>;

export const RepairCreativeRunInput = Type.Object({
  shotId: Type.String({ minLength: 1, maxLength: 128 }),
  expectedRevision: Type.Integer({ minimum: 1 }),
  idempotencyKey: Type.String({ minLength: 1, maxLength: 128 }),
  changeKind: schemaRef(ShotChangeKind),
  instruction: Type.Optional(Type.String({ maxLength: 4000 })),
  visualDesc: Type.Optional(Type.String({ maxLength: 4000 })),
  motionPrompt: Type.Optional(Type.String({ maxLength: 2000 })),
  dialogue: Type.Optional(Type.String({ maxLength: 1000 })),
  subtitleOverlay: Type.Optional(Type.String({ maxLength: 500 })),
  durationSec: Type.Optional(Type.Integer({ minimum: 4, maximum: 15 })),
}, { $id: "#/components/schemas/RepairCreativeRunInput" });
export type RepairCreativeRunInput = Static<typeof RepairCreativeRunInput>;

export const PatchCreativeRunShotInput = Type.Object({
  expectedRevision: Type.Integer({ minimum: 1 }),
  changeKind: Type.Optional(schemaRef(ShotChangeKind)),
  visualDesc: Type.Optional(Type.String({ maxLength: 4000 })),
  motionPrompt: Type.Optional(Type.String({ maxLength: 2000 })),
  dialogue: Type.Optional(Type.String({ maxLength: 1000 })),
  subtitleOverlay: Type.Optional(Type.String({ maxLength: 500 })),
  durationSec: Type.Optional(Type.Integer({ minimum: 4, maximum: 15 })),
  locked: Type.Optional(Type.Boolean()),
  evidenceIds: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
}, { $id: "#/components/schemas/PatchCreativeRunShotInput" });
export type PatchCreativeRunShotInput = Static<typeof PatchCreativeRunShotInput>;

export const CreativeStep = Type.Object({
  id: Type.String({ format: "uuid" }),
  runId: Type.String({ format: "uuid" }),
  nodeId: Type.String(),
  shotId: Type.String(),
  revision: Type.Integer({ minimum: 1 }),
  step: schemaRef(CreativeStepName),
  attempt: Type.Integer({ minimum: 1 }),
  status: schemaRef(CreativeStepStatus),
  jobId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
  enqueueState: schemaRef(CreativeEnqueueState),
  inputSummary: Type.Union([Type.Record(Type.String(), Type.Unknown()), Type.Null()]),
  output: Type.Union([Type.Record(Type.String(), Type.Unknown()), Type.Null()]),
  error: Type.Union([Type.Record(Type.String(), Type.Unknown()), Type.Null()]),
  createdAt: Type.String({ format: "date-time" }),
  updatedAt: Type.String({ format: "date-time" }),
}, { $id: "#/components/schemas/CreativeStep" });
export type CreativeStep = Static<typeof CreativeStep>;

export const CreativeBudgetEntry = Type.Object({
  id: Type.String({ format: "uuid" }),
  runId: Type.String({ format: "uuid" }),
  stepId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
  jobId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
  entryType: Type.Union([Type.Literal("RESERVE"), Type.Literal("SETTLE"), Type.Literal("RELEASE")]),
  status: Type.Union([Type.Literal("KNOWN"), Type.Literal("UNKNOWN")]),
  amountCents: Type.Union([Type.Integer(), Type.Null()]),
  currency: Type.String(),
  providerId: Type.Union([Type.String(), Type.Null()]),
  modelId: Type.Union([Type.String(), Type.Null()]),
  units: Type.Union([Type.Record(Type.String(), Type.Unknown()), Type.Null()]),
  createdAt: Type.String({ format: "date-time" }),
}, { $id: "#/components/schemas/CreativeBudgetEntry" });
export type CreativeBudgetEntry = Static<typeof CreativeBudgetEntry>;

export const CreativeBudgetSummary = Type.Object({
  capCents: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
  reservedCents: Type.Integer({ minimum: 0 }),
  settledCents: Type.Integer({ minimum: 0 }),
  remainingCents: Type.Union([Type.Integer(), Type.Null()]),
  currency: Type.String(),
  pricingStatus: Type.Union([Type.Literal("KNOWN"), Type.Literal("UNKNOWN")]),
  entries: Type.Array(schemaRef(CreativeBudgetEntry)),
}, { $id: "#/components/schemas/CreativeBudgetSummary" });
export type CreativeBudgetSummary = Static<typeof CreativeBudgetSummary>;

export const CreativeReviewIssue = Type.Object({
  code: Type.String(),
  category: Type.Union([
    Type.Literal("PRODUCT_COLOR"),
    Type.Literal("PRODUCT_SHAPE"),
    Type.Literal("CHARACTER_CONTINUITY"),
    Type.Literal("SCENE_MATCH"),
    Type.Literal("VISIBLE_COPY"),
    Type.Literal("VISUAL_ARTIFACT"),
    Type.Literal("REVIEW_UNAVAILABLE"),
  ]),
  severity: Type.Union([Type.Literal("error"), Type.Literal("warning")]),
  message: Type.String(),
  field: Type.Optional(Type.String()),
}, { $id: "#/components/schemas/CreativeReviewIssue" });
export type CreativeReviewIssue = Static<typeof CreativeReviewIssue>;

export const VisualReviewModelOutput = Type.Object({
  verdict: schemaRef(ReviewVerdict),
  confidence: Type.Number({ minimum: 0, maximum: 1 }),
  issues: Type.Array(schemaRef(CreativeReviewIssue)),
  evidence: Type.Array(Type.String()),
  suggestedFix: Type.Optional(Type.Union([Type.Record(Type.String(), Type.Unknown()), Type.Null()])),
}, { $id: "#/components/schemas/VisualReviewModelOutput" });
export type VisualReviewModelOutput = Static<typeof VisualReviewModelOutput>;

export const CreativeReview = Type.Object({
  id: Type.String({ format: "uuid" }),
  runId: Type.String({ format: "uuid" }),
  shotId: Type.String(),
  revision: Type.Integer({ minimum: 1 }),
  stage: schemaRef(ReviewStage),
  verdict: schemaRef(ReviewVerdict),
  confidence: Type.Number({ minimum: 0, maximum: 1 }),
  issues: Type.Array(schemaRef(CreativeReviewIssue)),
  evidence: Type.Array(Type.String()),
  suggestedFix: Type.Union([Type.Record(Type.String(), Type.Unknown()), Type.Null()]),
  sampledTimestampsSec: Type.Array(Type.Number()),
  reviewerModelId: Type.Union([Type.String(), Type.Null()]),
  sourceJobId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
  assetHash: Type.Union([Type.String(), Type.Null()]),
  createdAt: Type.String({ format: "date-time" }),
}, { $id: "#/components/schemas/CreativeReview" });
export type CreativeReview = Static<typeof CreativeReview>;

export const ContextBudgetAudit = Type.Object({
  contextVersion: Type.String(),
  modelId: Type.String(),
  inputBudget: Type.Integer({ minimum: 0 }),
  estimatedTokens: Type.Integer({ minimum: 0 }),
  countingMethod: Type.Union([Type.Literal("exact"), Type.Literal("estimated")]),
  includedIds: Type.Array(Type.String()),
  droppedIds: Type.Array(Type.String()),
  reason: Type.Array(Type.String()),
  visionTokens: Type.Integer({ minimum: 0 }),
  imageCount: Type.Integer({ minimum: 0 }),
  textOnlyDowngraded: Type.Boolean(),
  summaryVersionHashes: Type.Record(Type.String(), Type.String()),
}, { $id: "#/components/schemas/ContextBudgetAudit" });
export type ContextBudgetAudit = Static<typeof ContextBudgetAudit>;

export const CreativeRun = Type.Object({
  id: Type.String({ format: "uuid" }),
  projectId: Type.String({ format: "uuid" }),
  versionId: Type.String(),
  branchId: Type.String(),
  threadId: Type.String(),
  snapshotRevision: Type.Integer({ minimum: 1 }),
  status: schemaRef(CreativeRunStatus),
  pauseReason: Type.Union([Type.String(), Type.Null()]),
  pendingAction: Type.Union([Type.Record(Type.String(), Type.Unknown()), Type.Null()]),
  snapshot: schemaRef(CreativeSnapshot),
  state: Type.Record(Type.String(), Type.Unknown()),
  steps: Type.Array(schemaRef(CreativeStep)),
  reviews: Type.Array(schemaRef(CreativeReview)),
  budget: schemaRef(CreativeBudgetSummary),
  contextAudits: Type.Array(schemaRef(ContextBudgetAudit)),
  createdAt: Type.String({ format: "date-time" }),
  updatedAt: Type.String({ format: "date-time" }),
}, { $id: "#/components/schemas/CreativeRun" });
export type CreativeRun = Static<typeof CreativeRun>;

export const CreativeRunList = Type.Object({
  items: Type.Array(schemaRef(CreativeRun)),
}, { $id: "#/components/schemas/CreativeRunList" });
export type CreativeRunList = Static<typeof CreativeRunList>;

// ---- P1: 广告知识库契约 ----

export const KnowledgeDocumentChunk = Type.Object({
  id: Type.String(),
  documentId: Type.String({ format: "uuid" }),
  version: Type.Integer({ minimum: 1 }),
  chunkIndex: Type.Integer({ minimum: 0 }),
  sectionTitle: Type.Union([Type.String(), Type.Null()]),
  startOffset: Type.Integer({ minimum: 0 }),
  endOffset: Type.Integer({ minimum: 0 }),
  text: Type.String(),
  contentHash: Type.String(),
  status: schemaRef(KnowledgeDocumentStatus),
}, { $id: "#/components/schemas/KnowledgeDocumentChunk" });
export type KnowledgeDocumentChunk = Static<typeof KnowledgeDocumentChunk>;

export const KnowledgeDocument = Type.Object({
  id: Type.String({ format: "uuid" }),
  projectId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
  productId: Type.Union([Type.String(), Type.Null()]),
  brandId: Type.Union([Type.String(), Type.Null()]),
  platform: Type.Union([Type.String(), Type.Null()]),
  category: schemaRef(KnowledgeCategory),
  version: Type.Integer({ minimum: 1 }),
  sourceTitle: Type.String(),
  rawText: Type.String(),
  contentHash: Type.String(),
  priority: Type.Integer(),
  effectiveAt: Type.String({ format: "date-time" }),
  status: schemaRef(KnowledgeDocumentStatus),
  indexStatus: Type.Union([Type.Literal("PENDING"), Type.Literal("INDEXED"), Type.Literal("DEGRADED"), Type.Literal("FAILED")]),
  indexError: Type.Union([Type.String(), Type.Null()]),
  supersedesDocumentId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
  chunks: Type.Optional(Type.Array(schemaRef(KnowledgeDocumentChunk))),
  createdAt: Type.String({ format: "date-time" }),
  updatedAt: Type.String({ format: "date-time" }),
}, { $id: "#/components/schemas/KnowledgeDocument" });
export type KnowledgeDocument = Static<typeof KnowledgeDocument>;

export const KnowledgeDocumentList = Type.Object({
  items: Type.Array(schemaRef(KnowledgeDocument)),
}, { $id: "#/components/schemas/KnowledgeDocumentList" });
export type KnowledgeDocumentList = Static<typeof KnowledgeDocumentList>;

export const CreateKnowledgeDocumentInput = Type.Object({
  sourceTitle: Type.String({ minLength: 1, maxLength: 200 }),
  category: schemaRef(KnowledgeCategory),
  rawText: Type.String({ minLength: 1, maxLength: 200000 }),
  productId: Type.Optional(Type.Union([Type.String({ maxLength: 128 }), Type.Null()])),
  brandId: Type.Optional(Type.Union([Type.String({ maxLength: 128 }), Type.Null()])),
  platform: Type.Optional(Type.Union([Type.String({ maxLength: 64 }), Type.Null()])),
  effectiveAt: Type.Optional(Type.String({ format: "date-time" })),
  priority: Type.Optional(Type.Integer({ minimum: 0, maximum: 100 })),
  sharedPlatformRule: Type.Optional(Type.Boolean()),
  embeddingModel: Type.Optional(Type.Object({
    providerId: Type.String({ format: "uuid" }),
    modelId: Type.String({ minLength: 1 }),
  })),
}, { $id: "#/components/schemas/CreateKnowledgeDocumentInput" });
export type CreateKnowledgeDocumentInput = Static<typeof CreateKnowledgeDocumentInput>;

export const UpdateKnowledgeDocumentInput = Type.Object({
  sourceTitle: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
  rawText: Type.Optional(Type.String({ minLength: 1, maxLength: 200000 })),
  productId: Type.Optional(Type.Union([Type.String({ maxLength: 128 }), Type.Null()])),
  brandId: Type.Optional(Type.Union([Type.String({ maxLength: 128 }), Type.Null()])),
  platform: Type.Optional(Type.Union([Type.String({ maxLength: 64 }), Type.Null()])),
  status: Type.Optional(schemaRef(KnowledgeDocumentStatus)),
  effectiveAt: Type.Optional(Type.String({ format: "date-time" })),
  embeddingModel: Type.Optional(Type.Object({
    providerId: Type.String({ format: "uuid" }),
    modelId: Type.String({ minLength: 1 }),
  })),
}, { $id: "#/components/schemas/UpdateKnowledgeDocumentInput" });
export type UpdateKnowledgeDocumentInput = Static<typeof UpdateKnowledgeDocumentInput>;

export const KnowledgeSearchInput = Type.Object({
  query: Type.String({ minLength: 1, maxLength: 4000 }),
  productId: Type.Optional(Type.Union([Type.String({ maxLength: 128 }), Type.Null()])),
  brandId: Type.Optional(Type.Union([Type.String({ maxLength: 128 }), Type.Null()])),
  platform: Type.Optional(Type.Union([Type.String({ maxLength: 64 }), Type.Null()])),
  categories: Type.Optional(Type.Array(schemaRef(KnowledgeCategory))),
  topK: Type.Optional(Type.Integer({ minimum: 1, maximum: 20 })),
  embeddingModel: Type.Optional(Type.Object({
    providerId: Type.String({ format: "uuid" }),
    modelId: Type.String({ minLength: 1 }),
  })),
}, { $id: "#/components/schemas/KnowledgeSearchInput" });
export type KnowledgeSearchInput = Static<typeof KnowledgeSearchInput>;

export const KnowledgeEvidenceHit = Type.Object({
  chunkId: Type.String(),
  documentId: Type.String({ format: "uuid" }),
  version: Type.Integer({ minimum: 1 }),
  category: schemaRef(KnowledgeCategory),
  sourceTitle: Type.String(),
  productId: Type.Union([Type.String(), Type.Null()]),
  brandId: Type.Union([Type.String(), Type.Null()]),
  platform: Type.Union([Type.String(), Type.Null()]),
  sectionTitle: Type.Union([Type.String(), Type.Null()]),
  startOffset: Type.Integer({ minimum: 0 }),
  endOffset: Type.Integer({ minimum: 0 }),
  text: Type.String(),
  status: schemaRef(KnowledgeDocumentStatus),
  rrfScore: Type.Number(),
  bm25Rank: Type.Union([Type.Integer(), Type.Null()]),
  vectorRank: Type.Union([Type.Integer(), Type.Null()]),
}, { $id: "#/components/schemas/KnowledgeEvidenceHit" });
export type KnowledgeEvidenceHit = Static<typeof KnowledgeEvidenceHit>;

export const KnowledgeSearchResult = Type.Object({
  mode: Type.Union([Type.Literal("HYBRID"), Type.Literal("BM25_ONLY")]),
  degraded: Type.Boolean(),
  degradedReason: Type.Union([Type.String(), Type.Null()]),
  hits: Type.Array(schemaRef(KnowledgeEvidenceHit)),
}, { $id: "#/components/schemas/KnowledgeSearchResult" });
export type KnowledgeSearchResult = Static<typeof KnowledgeSearchResult>;
