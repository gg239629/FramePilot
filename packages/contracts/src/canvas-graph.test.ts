import { describe, expect, it } from "vitest";
import {
  canConnectCanvasNodes,
  canvasVideoFrames,
  collectUpstreamReferences,
  computeImpactedCanvasNodes,
  extractDependencySubgraph,
  validateCanvasGraph,
  type CanvasGraphEdge,
  type CanvasGraphNode,
} from "./canvas-graph.js";

function node(overrides: Partial<CanvasGraphNode> & Pick<CanvasGraphNode, "id" | "kind">): CanvasGraphNode {
  return {
    title: overrides.id,
    prompt: "测试描述",
    model: "",
    status: "IDLE",
    ...overrides,
  };
}

describe("shared canvas graph rules", () => {
  it("uses edge order for video frames and rejects a third image, duplicate edges and cycles", () => {
    const product = node({ id: "n-product", kind: "material", materialRole: "product", reference: { kind: "asset", id: "11111111-1111-4111-8111-111111111111" } });
    const prompt = node({ id: "n-prompt", kind: "prompt", branchId: "branch-a" });
    const frame = node({ id: "n-frame", kind: "text2img", shotId: "shot-1", branchId: "branch-a" });
    const video = node({ id: "n-video", kind: "img2vid", shotId: "shot-1", branchId: "branch-a" });
    const output = node({ id: "n-out", kind: "output", branchId: "branch-a" });
    const portrait = node({ id: "n-portrait", kind: "material", materialRole: "actor", reference: { kind: "portrait", id: "22222222-2222-4222-8222-222222222222" } });
    const nodes = [product, prompt, frame, video, output, portrait];
    const edges: CanvasGraphEdge[] = [
      { id: "e1", fromNodeId: "n-product", toNodeId: "n-prompt" },
      { id: "e2", fromNodeId: "n-prompt", toNodeId: "n-frame" },
      { id: "e3", fromNodeId: "n-frame", toNodeId: "n-video" },
    ];

    expect(canConnectCanvasNodes(nodes, edges, prompt, prompt)).toBe(false);
    expect(canConnectCanvasNodes(nodes, edges, frame, prompt)).toBe(false); // cycle
    expect(canConnectCanvasNodes(nodes, edges, output, frame)).toBe(false);
    expect(canConnectCanvasNodes(nodes, edges, video, output)).toBe(true);
    expect(canConnectCanvasNodes(nodes, edges, frame, video)).toBe(false);
    expect(canConnectCanvasNodes(nodes, edges, product, video)).toBe(true);
    const twoFrames = [...edges, { id: "e4", fromNodeId: product.id, toNodeId: video.id }];
    const extra = node({ id: "extra", kind: "material" });
    expect(canvasVideoFrames(nodes, twoFrames, video.id)).toEqual([frame, product]);
    expect(validateCanvasGraph(nodes, twoFrames).valid).toBe(true);
    expect(canConnectCanvasNodes([...nodes, extra], twoFrames, extra, video)).toBe(false);
    expect(canConnectCanvasNodes(nodes, [], portrait, video)).toBe(false); // portrait cannot be video first frame
  });

  it("deduplicates upstream references across shared parents and enforces the 6-reference limit", () => {
    const refs = Array.from({ length: 7 }, (_, i) =>
      node({
        id: `m-${i}`,
        kind: "material",
        materialRole: i === 0 ? "product" : "scene",
        reference: { kind: "asset", id: `00000000-0000-4000-8000-00000000000${i}` },
        prompt: `素材 ${i}`,
      }),
    );
    const prompt = node({ id: "p-1", kind: "prompt", branchId: "branch-a" });
    const frame = node({ id: "f-1", kind: "text2img", shotId: "shot-1", branchId: "branch-a" });
    const nodes = [...refs, prompt, frame];
    // Duplicate path: m-0 connects to both prompt and frame -> should deduplicate to 1 reference.
    const validEdges: CanvasGraphEdge[] = [
      { id: "e1", fromNodeId: "m-0", toNodeId: "p-1" },
      { id: "e2", fromNodeId: "m-0", toNodeId: "f-1" },
      { id: "e3", fromNodeId: "p-1", toNodeId: "f-1" },
    ];
    const collected = collectUpstreamReferences(nodes, validEdges, "f-1");
    expect(collected.ok).toBe(true);
    if (collected.ok) {
      expect(collected.references).toHaveLength(1);
      expect(collected.references[0]?.id).toBe("00000000-0000-4000-8000-000000000000");
    }

    const overflowEdges: CanvasGraphEdge[] = refs.map((m, idx) => ({ id: `ov-${idx}`, fromNodeId: m.id, toNodeId: "f-1" }));
    const overflow = collectUpstreamReferences(nodes, overflowEdges, "f-1");
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) {
      expect(overflow.code).toBe("TOO_MANY_REFERENCES");
    }
  });

  it("validates graph cycles and missing nodes on server side", () => {
    const a = node({ id: "a", kind: "prompt" });
    const b = node({ id: "b", kind: "prompt" });
    const cyclic = validateCanvasGraph([a, b], [
      { id: "e1", fromNodeId: "a", toNodeId: "b" },
      { id: "e2", fromNodeId: "b", toNodeId: "a" },
    ]);
    expect(cyclic.valid).toBe(false);
    expect(cyclic.errors.some((e) => e.code === "CYCLE_DETECTED")).toBe(true);

    const dangling = validateCanvasGraph([a], [{ id: "e1", fromNodeId: "a", toNodeId: "missing" }]);
    expect(dangling.valid).toBe(false);
    expect(dangling.errors.some((e) => e.code === "MISSING_NODE")).toBe(true);
  });

  it("extracts only the dependency subgraph for the selected branch target", () => {
    const sharedProduct = node({ id: "prod", kind: "material", materialRole: "product", reference: { kind: "asset", id: "11111111-1111-4111-8111-111111111111" } });
    const promptA = node({ id: "p-a", kind: "prompt", branchId: "branch-a" });
    const frameA = node({ id: "f-a", kind: "text2img", shotId: "shot-a1", branchId: "branch-a" });
    const videoA = node({ id: "v-a", kind: "img2vid", shotId: "shot-a1", branchId: "branch-a" });
    const promptB = node({ id: "p-b", kind: "prompt", branchId: "branch-b" });
    const frameB = node({ id: "f-b", kind: "text2img", shotId: "shot-b1", branchId: "branch-b" });
    const nodes = [sharedProduct, promptA, frameA, videoA, promptB, frameB];
    const edges: CanvasGraphEdge[] = [
      { id: "e1", fromNodeId: "prod", toNodeId: "p-a" },
      { id: "e2", fromNodeId: "p-a", toNodeId: "f-a" },
      { id: "e3", fromNodeId: "f-a", toNodeId: "v-a" },
      { id: "e4", fromNodeId: "prod", toNodeId: "p-b" },
      { id: "e5", fromNodeId: "p-b", toNodeId: "f-b" },
    ];

    const sub = extractDependencySubgraph(nodes, edges, ["v-a"]);
    expect(sub.nodes.map((n) => n.id)).toEqual(["prod", "p-a", "f-a", "v-a"]);
    expect(sub.nodes.some((n) => n.branchId === "branch-b")).toBe(false);
  });

  it("computes impacted nodes precisely by change kind (visual vs motion vs subtitle)", () => {
    const f1 = node({ id: "f-1", kind: "text2img", shotId: "shot-1", branchId: "branch-a" });
    const v1 = node({ id: "v-1", kind: "img2vid", shotId: "shot-1", branchId: "branch-a" });
    const f2 = node({ id: "f-2", kind: "text2img", shotId: "shot-2", branchId: "branch-a" });
    const v2 = node({ id: "v-2", kind: "img2vid", shotId: "shot-2", branchId: "branch-a" });
    const out = node({ id: "out-a", kind: "output", branchId: "branch-a" });
    const nodes = [f1, v1, f2, v2, out];
    const edges: CanvasGraphEdge[] = [
      { id: "e1", fromNodeId: "f-1", toNodeId: "v-1" },
      { id: "e2", fromNodeId: "v-1", toNodeId: "out-a" },
      { id: "e3", fromNodeId: "f-2", toNodeId: "v-2" },
      { id: "e4", fromNodeId: "v-2", toNodeId: "out-a" },
    ];

    const visualImpact = computeImpactedCanvasNodes(nodes, edges, "shot-2", "visual");
    expect(visualImpact.regenerateFrameNodeIds).toEqual(["f-2"]);
    expect(visualImpact.regenerateVideoNodeIds).toEqual(["v-2"]);
    expect(visualImpact.staleOutputNodeIds).toEqual(["out-a"]);

    const motionImpact = computeImpactedCanvasNodes(nodes, edges, "shot-2", "motion");
    expect(motionImpact.regenerateFrameNodeIds).toEqual([]);
    expect(motionImpact.regenerateVideoNodeIds).toEqual(["v-2"]);

    const subtitleImpact = computeImpactedCanvasNodes(nodes, edges, "shot-2", "subtitle");
    expect(subtitleImpact.regenerateFrameNodeIds).toEqual([]);
    expect(subtitleImpact.regenerateVideoNodeIds).toEqual([]);
    expect(subtitleImpact.updateSubtitleOnly).toBe(true);
  });
});
