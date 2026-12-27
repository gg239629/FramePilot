import { MODEL_SPEC_DEFAULTS } from "@ecomgen/contracts";
import { afterEach, describe, expect, it } from "vitest";

import type { EcomModel } from "../../api/hooks/useModels";
import {
  OUTPUT_B_FIXTURE,
  OUTPUT_FIXTURE,
  PROJECT_ID,
  projectDetailPayload,
} from "../../test/msw/fixtures";
import {
  AD_ARCHETYPES,
  HOOK_STYLE_PRESETS,
  aiPlanAdCampaign,
  createHookVariant,
  enforceReferenceCap,
  resolveMasterVersion,
  syncMasterBodyToLockedVariants,
  syncTvcStateToCanvasGraph,
} from "./adFlowEngine";
import {
  characterFromEcomModel,
  cloneTvcAbCut,
  createInitialTvcState,
  loadProjectTvcState,
  saveProjectTvcState,
  totalTvcDuration,
  versionSpecs,
} from "./tvcStore";

const MODEL_WITH_PORTRAIT: EcomModel = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "林夏",
  spec: { ...MODEL_SPEC_DEFAULTS, gender: "FEMALE", heritage: "EAST_ASIAN" },
  notes: "",
  hasReferenceFace: true,
  referenceFaceUrl: "https://files.local/linxia-face.png",
  selectedPortrait: {
    id: "portrait-linxia-1",
    modelId: "11111111-1111-4111-8111-111111111111",
    url: "https://files.local/linxia-portrait.png",
    providerId: "7d0b0d1e-4b1c-4c2d-9a3e-2f5b6c7d8e9f",
    imageModelId: "gpt-image-1",
    aspectRatio: "3:4",
    selected: true,
    createdAt: "2026-12-01T00:00:00.000Z",
  },
  portraitCount: 1,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const MODEL_TEXT_ONLY: EcomModel = {
  ...MODEL_WITH_PORTRAIT,
  id: "22222222-2222-4222-8222-222222222222",
  name: "纯文字人设",
  hasReferenceFace: false,
  referenceFaceUrl: undefined,
  selectedPortrait: null,
  portraitCount: 0,
};

function makeDetail() {
  return projectDetailPayload({
    id: PROJECT_ID,
    name: "MetroPods M1 白色耳机",
    verifiedFacts: ["白色机身", "轻触耳机播放播客"],
    prohibitedClaims: ["全网第一"],
    outputs: [OUTPUT_FIXTURE, OUTPUT_B_FIXTURE],
  }) as unknown as import("../../api/adapters/projectDetail").ProjectDetail;
}

afterEach(() => {
  localStorage.clear();
});

describe("adFlowEngine", () => {
  it("exposes 6 e-commerce ad archetypes + custom-brief and enforces 4-15s per shot across 15s/30s/60s", () => {
    expect(AD_ARCHETYPES.map((a) => a.id)).toEqual([
      "pain-reversal",
      "feature-proof",
      "ugc-oral",
      "scene-drama",
      "product-film",
      "promo-convert",
      "custom-brief",
    ]);
    expect(HOOK_STYLE_PRESETS).toHaveLength(4);

    const detail = makeDetail();
    const initial = createInitialTvcState(detail);

    for (const duration of [15, 30, 60] as const) {
      for (const archetype of AD_ARCHETYPES) {
        const planned = aiPlanAdCampaign({
          detail,
          state: initial,
          models: [MODEL_WITH_PORTRAIT],
          archetypeId: archetype.id,
          platform: archetype.defaultPlatform,
          aspectRatio: archetype.defaultAspectRatio,
          targetDurationSec: duration,
          directorPrompt: "突出白色机身和轻触播放体验",
          hookCount: 1,
          hookStyles: ["pain-question"],
          selectedProductRefs: [{ kind: "output", id: OUTPUT_FIXTURE.id }],
          characters: [characterFromEcomModel(MODEL_WITH_PORTRAIT)],
          mode: "overwrite_master",
        });
        const master = planned.versions[0]!;
        expect(totalTvcDuration(master.shots)).toBe(duration);
        for (const shot of master.shots) {
          expect(shot.durationSec).toBeGreaterThanOrEqual(4);
          expect(shot.durationSec).toBeLessThanOrEqual(15);
        }
      }
    }
  });

  it("enforces combined max 6 image references (5 product + 1 actor portrait/face)", () => {
    const sixRefs = Array.from({ length: 6 }, (_, i) => ({
      kind: "output" as const,
      id: `out-${i + 1}`,
    }));

    const withoutActor = enforceReferenceCap(sixRefs, false);
    expect(withoutActor.refs).toHaveLength(6);
    expect(withoutActor.trimmed).toBe(false);
    expect(withoutActor.maxProductRefs).toBe(6);

    const withActor = enforceReferenceCap(sixRefs, true);
    expect(withActor.refs).toHaveLength(5);
    expect(withActor.trimmed).toBe(true);
    expect(withActor.maxProductRefs).toBe(5);
  });

  it("creates Hook variants with locked body shots linked via reusedFromShotId and propagates master edits/media", () => {
    const detail = makeDetail();
    const initial = createInitialTvcState(detail);

    const planned = aiPlanAdCampaign({
      detail,
      state: initial,
      models: [MODEL_WITH_PORTRAIT],
      archetypeId: "pain-reversal",
      platform: "抖音",
      aspectRatio: "9:16",
      targetDurationSec: 15,
      directorPrompt: "地铁通勤轻触播客",
      hookCount: 2,
      hookStyles: ["pain-question", "result-first"],
      selectedProductRefs: [{ kind: "output", id: OUTPUT_FIXTURE.id }],
      characters: [characterFromEcomModel(MODEL_WITH_PORTRAIT)],
      mode: "overwrite_master",
      draftSource: "AI_SCRIPT",
      scriptOverride: {
        summary: "AI 通勤脚本",
        shots: [
          { visual: "地铁站掏出耳机", motion: "推镜", dialogue: "地铁上想专心听播客？", seconds: 4 },
          { visual: "白色耳机特写", motion: "微距环绕", dialogue: "轻触耳机即可继续播放", seconds: 5 },
          { visual: "出站微笑收尾", motion: "定格", dialogue: "MetroPods M1 陪你通勤", seconds: 6 },
        ],
      },
    });

    expect(planned.versions).toHaveLength(2);
    const [master, hookB] = planned.versions;
    expect(master!.isMaster).toBe(true);
    expect(master!.draftSource).toBe("AI_SCRIPT");
    expect(hookB!.parentVersionId).toBe(master!.id);
    expect(hookB!.draftSource).toBe("HOOK_TEMPLATE");
    expect(hookB!.shots[0]!.locked).toBe(false);
    expect(hookB!.shots[0]!.reusedFromShotId).toBeUndefined();
    expect(hookB!.shots[1]!.locked).toBe(true);
    expect(hookB!.shots[1]!.reusedFromShotId).toBe(master!.shots[1]!.id);
    expect(hookB!.shots[2]!.locked).toBe(true);
    expect(hookB!.shots[2]!.reusedFromShotId).toBe(master!.shots[2]!.id);

    // Master generates a frame and video for Shot 2 -> propagates to locked Hook B Shot 2
    const updatedMasterState = {
      ...planned,
      versions: planned.versions.map((v) =>
        v.id === master!.id
          ? {
              ...v,
              shots: v.shots.map((s, idx) =>
                idx === 1
                  ? {
                      ...s,
                      dialogue: "轻触白色机身，立刻继续播客",
                      frame: { ...s.frame, sourceKind: "CANVAS" as const, sourceId: "job-img-2", localUrl: "/files/canvas/job-img-2", status: "READY" as const },
                      videoUrl: "/files/canvas/job-vid-2",
                      videoStatus: "READY" as const,
                      videoProgress: 100,
                    }
                  : s,
              ),
            }
          : v,
      ),
    };
    const synced = syncMasterBodyToLockedVariants(updatedMasterState);
    const syncedHookB = synced.versions.find((v) => v.id === hookB!.id)!;
    expect(syncedHookB.shots[1]!.frame.sourceId).toBe("job-img-2");
    expect(syncedHookB.shots[1]!.videoUrl).toBe("/files/canvas/job-vid-2");
    expect(syncedHookB.shots[1]!.videoStatus).toBe("READY");
    expect(syncedHookB.shots[1]!.dialogue).toBe("轻触白色机身，立刻继续播客");
    // Shot 1 on Hook B stays untouched
    expect(syncedHookB.shots[0]!.dialogue).not.toBe(master!.shots[0]!.dialogue);

    // Deleting master Shot 2 detaches Hook B's link without deleting Hook B's Shot 2
    const afterDeleteMasterShot = syncMasterBodyToLockedVariants({
      ...synced,
      versions: synced.versions.map((v) =>
        v.id === master!.id ? { ...v, shots: v.shots.filter((_, idx) => idx !== 1) } : v,
      ),
    });
    const detachedHookB = afterDeleteMasterShot.versions.find((v) => v.id === hookB!.id)!;
    expect(detachedHookB.shots).toHaveLength(3);
    expect(detachedHookB.shots[1]!.reusedFromShotId).toBeUndefined();
    expect(detachedHookB.shots[1]!.locked).toBe(false);
    expect(detachedHookB.shots[1]!.videoUrl).toBe("/files/canvas/job-vid-2");
  });

  it("supports multi-master with independent per-version specs and detaches old Hook children on overwrite", () => {
    const detail = makeDetail();
    const initial = createInitialTvcState(detail);

    const first = aiPlanAdCampaign({
      detail,
      state: initial,
      models: [],
      archetypeId: "pain-reversal",
      platform: "抖音",
      aspectRatio: "9:16",
      targetDurationSec: 15,
      directorPrompt: "信息流版本",
      hookCount: 2,
      hookStyles: ["pain-question", "visual-contrast"],
      selectedProductRefs: [],
      characters: [],
      mode: "overwrite_master",
    });

    // Keep original and create second independent master with 1:1 ratio
    const withSecondMaster = aiPlanAdCampaign({
      detail,
      state: first,
      models: [],
      archetypeId: "product-film",
      platform: "小红书",
      aspectRatio: "1:1",
      targetDurationSec: 15,
      directorPrompt: "主图质感大片",
      hookCount: 1,
      hookStyles: ["result-first"],
      selectedProductRefs: [],
      characters: [],
      mode: "new_master",
    });

    expect(withSecondMaster.versions).toHaveLength(3);
    const master1 = withSecondMaster.versions[0]!;
    const oldHook = withSecondMaster.versions[1]!;
    const master2 = withSecondMaster.versions[2]!;
    expect(master1.isMaster).toBe(true);
    expect(master2.isMaster).toBe(true);
    expect(versionSpecs(withSecondMaster, master1).aspectRatio).toBe("9:16");
    expect(versionSpecs(withSecondMaster, master2).aspectRatio).toBe("1:1");
    expect(resolveMasterVersion(withSecondMaster, oldHook.id).id).toBe(master1.id);

    // Overwrite master 1 -> oldHook is detached (not deleted) and keeps its shots
    const overwritten = aiPlanAdCampaign({
      detail,
      state: { ...withSecondMaster, activeVersionId: oldHook.id },
      models: [],
      archetypeId: "feature-proof",
      platform: "快手",
      aspectRatio: "9:16",
      targetDurationSec: 30,
      directorPrompt: "实测重做",
      hookCount: 1,
      hookStyles: ["result-first"],
      selectedProductRefs: [],
      characters: [],
      mode: "overwrite_master",
    });

    const detached = overwritten.versions.find((v) => v.id === oldHook.id)!;
    expect(detached).toBeDefined();
    expect(detached.parentVersionId).toBeUndefined();
    expect(detached.shots.every((s) => !s.locked && !s.reusedFromShotId)).toBe(true);
    // master 2 untouched
    expect(overwritten.versions.find((v) => v.id === master2.id)?.aspectRatio).toBe("1:1");

    // Important #4: overwriting master while other versions exist replaces ONLY master1's canvas swimlane (no ghost shot nodes)
    const oldMaster1ShotIds = new Set(master1.shots.map((s) => s.id));
    const master1NodesAfterOverwrite = overwritten.graphNodes.filter((n) => n.branchId === master1.branchId);
    const ghostNodes = master1NodesAfterOverwrite.filter((n) => n.shotId && oldMaster1ShotIds.has(n.shotId));
    expect(ghostNodes).toHaveLength(0);
    const newMaster1 = overwritten.versions.find((v) => v.id === master1.id)!;
    const master1T2iAfter = master1NodesAfterOverwrite.filter((n) => n.kind === "text2img");
    expect(master1T2iAfter.map((n) => n.shotId)).toEqual(newMaster1.shots.map((s) => s.id));
    // And master2's canvas swimlane stayed intact
    expect(overwritten.graphNodes.some((n) => n.branchId === master2.branchId)).toBe(true);
  });

  it("supports review-driven Hook variant creation badged REVIEW_TEMPLATE", () => {
    const detail = makeDetail();
    const planned = aiPlanAdCampaign({
      detail,
      state: createInitialTvcState(detail),
      models: [],
      archetypeId: "pain-reversal",
      platform: "抖音",
      aspectRatio: "9:16",
      targetDurationSec: 15,
      directorPrompt: "地铁播客",
      hookCount: 1,
      hookStyles: ["pain-question"],
      selectedProductRefs: [],
      characters: [],
      mode: "overwrite_master",
    });
    const master = planned.versions[0]!;
    const reviewHook = createHookVariant({
      state: planned,
      master,
      detail,
      hookStyle: "result-first",
      reviewNote: "把白色耳机特写放到前 2 秒开场",
      index: 1,
    });
    expect(reviewHook.draftSource).toBe("REVIEW_TEMPLATE");
    expect(reviewHook.shots[0]!.visualDesc).toContain("把白色耳机特写放到前 2 秒开场");
    expect(reviewHook.shots[1]!.locked).toBe(true);
    expect(reviewHook.shots[1]!.reusedFromShotId).toBe(master.shots[1]!.id);
  });

  it("syncs Ad Flow to Pro Canvas with <=6 anchors, per-branch outputs, append preservation, and clear anti-resurrect", () => {
    const detail = makeDetail();
    const planned = aiPlanAdCampaign({
      detail,
      state: createInitialTvcState(detail),
      models: [MODEL_WITH_PORTRAIT],
      archetypeId: "pain-reversal",
      platform: "抖音",
      aspectRatio: "9:16",
      targetDurationSec: 15,
      directorPrompt: "地铁播客",
      hookCount: 2,
      hookStyles: ["pain-question", "result-first"],
      selectedProductRefs: [
        { kind: "output", id: OUTPUT_FIXTURE.id },
        { kind: "output", id: OUTPUT_B_FIXTURE.id },
      ],
      characters: [characterFromEcomModel(MODEL_WITH_PORTRAIT)],
      mode: "overwrite_master",
    });

    const synced = syncTvcStateToCanvasGraph(planned, detail, "replace");
    const actorNodes = synced.graphNodes.filter((n) => n.kind === "material" && n.materialRole === "actor");
    expect(actorNodes).toHaveLength(1);
    expect(actorNodes[0]!.reference).toEqual({ kind: "portrait", id: "portrait-linxia-1" });

    const outputNodes = synced.graphNodes.filter((n) => n.kind === "output");
    expect(outputNodes).toHaveLength(2);
    expect(outputNodes.map((n) => n.branchId)).toEqual(synced.versions.map((v) => v.branchId));

    // Hook B only creates graph nodes for its unlocked shot 1 (not locked body shots 2..3)
    const hookB = synced.versions[1]!;
    const hookBT2i = synced.graphNodes.filter((n) => n.branchId === hookB.branchId && n.kind === "text2img");
    expect(hookBT2i).toHaveLength(1);

    // Customize a node's coordinates, then append a new Hook C -> existing coords preserved
    const movedNodeId = synced.graphNodes[0]!.id;
    const customized = {
      ...synced,
      graphNodes: synced.graphNodes.map((n) => (n.id === movedNodeId ? { ...n, x: 777, y: 888 } : n)),
    };
    const hookC = createHookVariant({
      state: customized,
      master: customized.versions[0]!,
      detail,
      hookStyle: "benefit-direct",
      index: 2,
    });
    const appended = syncTvcStateToCanvasGraph(
      { ...customized, versions: [...customized.versions, hookC] },
      detail,
      "append",
    );
    expect(appended.graphNodes.find((n) => n.id === movedNodeId)).toMatchObject({ x: 777, y: 888 });
    expect(appended.graphNodes.filter((n) => n.branchId === hookC.branchId && n.kind === "output")).toHaveLength(1);

    // Text-only model uses cast node instead of material[actor]
    const textOnlyPlan = aiPlanAdCampaign({
      detail,
      state: createInitialTvcState(detail),
      models: [MODEL_TEXT_ONLY],
      archetypeId: "ugc-oral",
      platform: "小红书",
      aspectRatio: "9:16",
      targetDurationSec: 15,
      directorPrompt: "口播",
      hookCount: 1,
      hookStyles: ["pain-question"],
      selectedProductRefs: [],
      characters: [characterFromEcomModel(MODEL_TEXT_ONLY)],
      mode: "overwrite_master",
    });
    const textOnlyGraph = syncTvcStateToCanvasGraph(textOnlyPlan, detail, "replace");
    expect(textOnlyGraph.graphNodes.some((n) => n.kind === "cast")).toBe(true);
    expect(textOnlyGraph.graphNodes.some((n) => n.kind === "material" && n.materialRole === "actor")).toBe(false);

    // canvasClearedByUser prevents auto-resurrect on append/replace unless cleared flag reset
    const clearedState = {
      ...appended,
      graphNodes: [],
      graphEdges: [],
      canvasClearedByUser: true,
    };
    const stayedCleared = syncTvcStateToCanvasGraph(clearedState, detail, "append");
    expect(stayedCleared.graphNodes).toHaveLength(0);
  });

  it("migrates legacy schemaVersion 3 localStorage state by marking isMaster and backfilling reusedFromShotId", () => {
    const detail = makeDetail();
    const legacy = createInitialTvcState(detail, [OUTPUT_FIXTURE.id, OUTPUT_B_FIXTURE.id]);
    const cloned = cloneTvcAbCut(legacy.versions[0]!, 1);
    const legacyPayload = {
      ...legacy,
      versions: [legacy.versions[0]!, cloned],
    };
    saveProjectTvcState(detail.id, legacyPayload);

    const loaded = loadProjectTvcState(detail);
    expect(loaded.versions[0]!.isMaster).toBe(true);
    expect(loaded.versions[1]!.shots[0]!.reusedFromShotId).toBeUndefined();
    expect(loaded.versions[1]!.shots[1]!.reusedFromShotId).toBe(loaded.versions[0]!.shots[1]!.id);
  });
});
