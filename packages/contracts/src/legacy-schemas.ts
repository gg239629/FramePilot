import { Type, type Static } from "@sinclair/typebox";

import { SEGMENTATION_PROTOCOLS } from "./segmentation.js";

export const EventEnvelope = Type.Object({ id: Type.String({ format: "uuid" }), type: Type.Union([Type.Literal("job.updated"), Type.Literal("storyboard.updated"), Type.Literal("output.created"), Type.Literal("edit-session.updated"), Type.Literal("edit-turn.updated"), Type.Literal("export.updated"), Type.Literal("provider.updated"), Type.Literal("layer-plan.updated"), Type.Literal("layer-export.updated"), Type.Literal("creative-run.updated"), Type.Literal("knowledge.updated")]), projectId: Type.String({ format: "uuid" }), occurredAt: Type.String({ format: "date-time" }), data: Type.Unknown() }, { $id: "#/components/schemas/EventEnvelope" });
export type EventEnvelope = Static<typeof EventEnvelope>;
export const ModelPricing = Type.Object({
  currency: Type.Optional(Type.String({ minLength: 1, maxLength: 16 })),
  perImageCents: Type.Optional(Type.Integer({ minimum: 0 })),
  perVideoSecondCents: Type.Optional(Type.Integer({ minimum: 0 })),
  per1kInputTokensCents: Type.Optional(Type.Integer({ minimum: 0 })),
  per1kOutputTokensCents: Type.Optional(Type.Integer({ minimum: 0 })),
}, { $id: "#/components/schemas/ModelPricing" });
export type ModelPricing = Static<typeof ModelPricing>;
// imageApiKind、videoProtocol、segmentationProtocol、embeddingProtocol 互斥：
// 都不设为推理模型（视觉评审模型同时声明 supportsVision=true 与 supportsVisualReview=true）。
export const ModelCapabilities = Type.Object({
  supportsVision: Type.Boolean(),
  supportsThinking: Type.Boolean(),
  supportsTools: Type.Boolean(),
  supportsStructuredOutput: Type.Boolean(),
  supportsVisualReview: Type.Optional(Type.Boolean()),
  contextWindowTokens: Type.Optional(Type.Integer({ minimum: 1024, maximum: 2_000_000 })),
  imageApiKind: Type.Union([Type.Literal("openai_images"), Type.Literal("gemini"), Type.Literal("custom"), Type.Null()]),
  videoProtocol: Type.Optional(Type.Union([Type.Literal("ark"), Type.Literal("muse")])),
  embeddingProtocol: Type.Optional(Type.Literal("openai_embeddings")),
  embeddingDimensions: Type.Optional(Type.Integer({ minimum: 16, maximum: 8192 })),
  segmentationProtocol: Type.Optional(Type.Union(SEGMENTATION_PROTOCOLS.map((protocol) => Type.Literal(protocol)), { description: "Segmentation API protocol declared for this model; mutually exclusive with imageApiKind." })),
  pricing: Type.Optional(ModelPricing),
}, { $id: "#/components/schemas/ModelCapabilities" });
export type ModelCapabilities = Static<typeof ModelCapabilities>;
export const ModelDefinition = Type.Intersect([Type.Object({ id: Type.String({ minLength: 1 }) }), ModelCapabilities], { $id: "#/components/schemas/ModelDefinition" });
export type ModelDefinition = Static<typeof ModelDefinition>;
