/**
 * 前后端共用的自由画布图规则与影响传播计算（纯函数、无 I/O）。
 *
 * 画布连线合法性、判环、上游参考图去重上限（6 张）和变更影响子图必须在前端编辑与服务端入库
 * 使用同一套实现，避免浏览器端放行而服务端拒绝、或两端对受影响镜头得出不同集合。
 */

export const MAX_CANVAS_NODE_REFERENCES = 6;

export type CanvasNodeKind =
  | "material"
  | "prompt"
  | "cast"
  | "product"
  | "text2img"
  | "img2vid"
  | "audio"
  | "output";

export type CanvasMaterialRole = "actor" | "product" | "scene";
export type CanvasReferenceKind = "asset" | "output" | "canvas" | "portrait" | "face";

export interface CanvasReference {
  kind: CanvasReferenceKind;
  id: string;
  role: CanvasMaterialRole;
  description: string;
}

export interface CanvasGraphNode {
  id: string;
  kind: CanvasNodeKind;
  title: string;
  branchId?: string;
  shotId?: string;
  materialRole?: CanvasMaterialRole;
  scriptShotIndex?: number;
  reference?: { kind: CanvasReferenceKind; id: string };
  prompt: string;
  model: string;
  aspectRatio?: "9:16" | "16:9" | "1:1";
  durationSec?: number;
  status?: "IDLE" | "RENDERING" | "READY";
  x?: number;
  y?: number;
  jobId?: string;
}

export interface CanvasGraphEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
}

export interface CanvasGraphViolation {
  code:
    | "DUPLICATE_NODE_ID"
    | "MISSING_NODE"
    | "SELF_LOOP"
    | "INVALID_EDGE"
    | "CYCLE_DETECTED"
    | "TOO_MANY_REFERENCES";
  nodeId?: string;
  edgeId?: string;
  message: string;
}

export interface CanvasGraphValidationResult {
  valid: boolean;
  errors: CanvasGraphViolation[];
}

export type CanvasShotChangeKind = "visual" | "frame" | "motion" | "duration" | "dialogue" | "subtitle";

export interface CanvasImpactPlan {
  shotId: string;
  changeKind: CanvasShotChangeKind;
  regenerateFrameNodeIds: string[];
  regenerateVideoNodeIds: string[];
  staleOutputNodeIds: string[];
  updateSubtitleOnly: boolean;
}

export function isCanvasImageNode(node: Pick<CanvasGraphNode, "kind">): boolean {
  return node.kind === "text2img" || node.kind === "material" || node.kind === "product" || node.kind === "cast";
}

export function canvasInputsFor<TNode extends Pick<CanvasGraphNode, "id">>(
  nodes: readonly TNode[],
  edges: readonly CanvasGraphEdge[],
  nodeId: string,
): TNode[] {
  const ids = new Set(edges.filter((edge) => edge.toNodeId === nodeId).map((edge) => edge.fromNodeId));
  return nodes.filter((node) => ids.has(node.id));
}

/** 视频按连线顺序取首尾帧，节点创建顺序和坐标变化不影响画面顺序。 */
export function canvasVideoFrames<TNode extends Pick<CanvasGraphNode, "id" | "kind">>(
  nodes: readonly TNode[],
  edges: readonly CanvasGraphEdge[],
  videoId: string,
): TNode[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return edges.flatMap((edge) => {
    const node = byId.get(edge.fromNodeId);
    return edge.toNodeId === videoId && node && isCanvasImageNode(node) ? [node] : [];
  });
}

export function canvasOutputsFor<TNode extends Pick<CanvasGraphNode, "id">>(
  nodes: readonly TNode[],
  edges: readonly CanvasGraphEdge[],
  nodeId: string,
): TNode[] {
  const ids = new Set(edges.filter((edge) => edge.fromNodeId === nodeId).map((edge) => edge.toNodeId));
  return nodes.filter((node) => ids.has(node.id));
}

/**
 * 校验单条候选连线是否满足画布拓扑约束（类型匹配、视频首尾帧限制及无环校验）。
 */
export function canConnectCanvasNodes(
  nodes: readonly Pick<CanvasGraphNode, "id" | "kind" | "reference">[],
  edges: readonly CanvasGraphEdge[],
  from: Pick<CanvasGraphNode, "id" | "kind" | "reference">,
  to: Pick<CanvasGraphNode, "id" | "kind" | "reference">,
): boolean {
  if (!isEdgeTypeAllowed(from, to, nodes, edges)) return false;
  // 反向遍历上游，拒绝形成循环的连线。
  const pending = [from.id];
  const seen = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (id === to.id) return false;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const input of canvasInputsFor(nodes, edges, id)) pending.push(input.id);
  }
  return true;
}

export type CollectReferencesResult =
  | { ok: true; references: CanvasReference[] }
  | { ok: false; code: "TOO_MANY_REFERENCES"; message: string };

/**
 * 沿上游依赖收集去重后的参考图，维持节点声明顺序并强制最多 6 张参考图上限。
 * 可选 resolveReference 用于前端/服务端注入额外来源（例如 shot.frame 或默认商品图）。
 */
export function collectUpstreamReferences<TNode extends CanvasGraphNode>(
  nodes: readonly TNode[],
  edges: readonly CanvasGraphEdge[],
  targetNodeId: string,
  resolveReference?: (node: TNode) => CanvasReference | undefined,
): CollectReferencesResult {
  const target = nodes.find((item) => item.id === targetNodeId);
  if (!target) return { ok: true, references: [] };
  const references = new Map<string, CanvasReference>();
  const seen = new Set<string>();

  const defaultResolve = (node: TNode): CanvasReference | undefined => {
    if (!node.reference) return undefined;
    const role: CanvasMaterialRole = node.materialRole ?? (node.kind === "product" ? "product" : node.kind === "cast" ? "actor" : "scene");
    return { kind: node.reference.kind, id: node.reference.id, role, description: (node.prompt ?? "").slice(0, 2000) };
  };
  const resolver = resolveReference ?? defaultResolve;

  function visit(input: TNode) {
    if (seen.has(input.id)) return;
    seen.add(input.id);
    if (isCanvasImageNode(input)) {
      const ref = resolver(input);
      if (ref) {
        const key = `${ref.kind}:${ref.id}`;
        if (!references.has(key)) references.set(key, ref);
      }
    } else if (input.kind === "prompt" && target!.kind !== "img2vid") {
      for (const parent of canvasInputsFor(nodes, edges, input.id)) visit(parent);
    }
  }

  for (const input of canvasInputsFor(nodes, edges, targetNodeId)) visit(input);
  if (references.size > MAX_CANVAS_NODE_REFERENCES) {
    return {
      ok: false,
      code: "TOO_MANY_REFERENCES",
      message: `单个节点最多使用 ${MAX_CANVAS_NODE_REFERENCES} 张参考图，请减少上游素材`,
    };
  }
  return { ok: true, references: [...references.values()] };
}

/**
 * 全图结构校验：节点 ID 唯一性、边端点存在性、类型规则、整图无环及每节点参考图上限。
 */
export function validateCanvasGraph(
  nodes: readonly CanvasGraphNode[],
  edges: readonly CanvasGraphEdge[],
): CanvasGraphValidationResult {
  const errors: CanvasGraphViolation[] = [];
  const byId = new Map<string, CanvasGraphNode>();
  for (const node of nodes) {
    if (byId.has(node.id)) {
      errors.push({ code: "DUPLICATE_NODE_ID", nodeId: node.id, message: `画布存在重复节点 ID：${node.id}` });
    } else {
      byId.set(node.id, node);
    }
  }

  const validEdgesSoFar: CanvasGraphEdge[] = [];
  for (const edge of edges) {
    const from = byId.get(edge.fromNodeId);
    const to = byId.get(edge.toNodeId);
    if (!from || !to) {
      errors.push({ code: "MISSING_NODE", edgeId: edge.id, message: `连线 ${edge.id} 引用了不存在的节点` });
      continue;
    }
    if (from.id === to.id) {
      errors.push({ code: "SELF_LOOP", edgeId: edge.id, nodeId: from.id, message: `节点 ${from.id} 不能连接自身` });
      continue;
    }
    // 先检查类型规则（不含环，避免把环错报为类型不合法）
    if (!isEdgeTypeAllowed(from, to, nodes, validEdgesSoFar)) {
      errors.push({ code: "INVALID_EDGE", edgeId: edge.id, message: `连线 ${edge.fromNodeId} -> ${edge.toNodeId} 不符合节点类型约束` });
      continue;
    }
    validEdgesSoFar.push(edge);
  }

  // Kahn 拓扑排序判环
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const node of byId.values()) {
    inDegree.set(node.id, 0);
    adj.set(node.id, []);
  }
  for (const edge of validEdgesSoFar) {
    adj.get(edge.fromNodeId)!.push(edge.toNodeId);
    inDegree.set(edge.toNodeId, (inDegree.get(edge.toNodeId) ?? 0) + 1);
  }
  const queue: string[] = [];
  for (const [id, deg] of inDegree) if (deg === 0) queue.push(id);
  let visitedCount = 0;
  while (queue.length > 0) {
    const current = queue.shift()!;
    visitedCount += 1;
    for (const next of adj.get(current) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }
  if (visitedCount < byId.size) {
    errors.push({ code: "CYCLE_DETECTED", message: "画布连线存在循环依赖，无法执行" });
  }

  // 参考图上限校验（仅在无环时遍历上游）
  if (visitedCount === byId.size) {
    for (const node of byId.values()) {
      const collected = collectUpstreamReferences(nodes, validEdgesSoFar, node.id);
      if (!collected.ok) {
        errors.push({ code: collected.code, nodeId: node.id, message: collected.message });
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

function isEdgeTypeAllowed(
  from: Pick<CanvasGraphNode, "id" | "kind" | "reference">,
  to: Pick<CanvasGraphNode, "id" | "kind" | "reference">,
  nodes: readonly Pick<CanvasGraphNode, "id" | "kind" | "reference">[],
  existingEdges: readonly CanvasGraphEdge[],
): boolean {
  if (from.kind === "output" || from.id === to.id) return false;
  if (existingEdges.some((edge) => edge.fromNodeId === from.id && edge.toNodeId === to.id)) return false;
  if (to.kind === "output") return from.kind === "img2vid" || from.kind === "audio";
  if (to.kind === "audio") return from.kind === "prompt" || from.kind === "img2vid";
  if (to.kind === "cast" || to.kind === "product" || from.kind === "audio") return false;
  if (from.kind === "img2vid") return false;
  if (to.kind === "img2vid" && isCanvasImageNode(from)) {
    if (canvasVideoFrames(nodes, existingEdges, to.id).length >= 2) return false;
    if (from.kind === "cast" || from.reference?.kind === "portrait" || from.reference?.kind === "face") return false;
  }
  return true;
}

/**
 * 提取从选定目标节点向上回溯的依赖子图（按拓扑顺序返回，隔离其他无关分支）。
 */
export function extractDependencySubgraph<TNode extends CanvasGraphNode>(
  nodes: readonly TNode[],
  edges: readonly CanvasGraphEdge[],
  targetNodeIds: readonly string[],
): { nodes: TNode[]; edges: CanvasGraphEdge[] } {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const included = new Set<string>();
  const stack = [...targetNodeIds];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (included.has(id) || !byId.has(id)) continue;
    included.add(id);
    for (const edge of edges) {
      if (edge.toNodeId === id && !included.has(edge.fromNodeId)) {
        stack.push(edge.fromNodeId);
      }
    }
  }

  const subEdges = edges.filter((edge) => included.has(edge.fromNodeId) && included.has(edge.toNodeId));
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  const originalOrder = new Map(nodes.map((node, index) => [node.id, index]));
  for (const id of included) {
    inDegree.set(id, 0);
    adj.set(id, []);
  }
  for (const edge of subEdges) {
    adj.get(edge.fromNodeId)!.push(edge.toNodeId);
    inDegree.set(edge.toNodeId, (inDegree.get(edge.toNodeId) ?? 0) + 1);
  }
  const ready = [...included]
    .filter((id) => (inDegree.get(id) ?? 0) === 0)
    .sort((a, b) => (originalOrder.get(a) ?? 0) - (originalOrder.get(b) ?? 0));
  const ordered: TNode[] = [];
  while (ready.length > 0) {
    const id = ready.shift()!;
    ordered.push(byId.get(id)!);
    for (const next of adj.get(id) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) {
        ready.push(next);
        ready.sort((a, b) => (originalOrder.get(a) ?? 0) - (originalOrder.get(b) ?? 0));
      }
    }
  }
  // 兜底：若调用方传入含环图，追加未入序节点避免静默丢节点
  if (ordered.length < included.size) {
    for (const node of nodes) {
      if (included.has(node.id) && !ordered.some((item) => item.id === node.id)) ordered.push(node);
    }
  }
  return { nodes: ordered, edges: subEdges };
}

/**
 * 按镜头变更类型与依赖图计算需要重做的最小节点集合：
 * - visual / frame：重做该镜头首帧及其下游图生视频，并标旧成片输出
 * - motion / duration：仅重做该镜头图生视频（复用首帧）
 * - dialogue / subtitle：仅更新字幕/口播，零生图、零视频调用
 */
export function computeImpactedCanvasNodes(
  nodes: readonly CanvasGraphNode[],
  edges: readonly CanvasGraphEdge[],
  shotId: string,
  changeKind: CanvasShotChangeKind,
): CanvasImpactPlan {
  if (changeKind === "dialogue" || changeKind === "subtitle") {
    return {
      shotId,
      changeKind,
      regenerateFrameNodeIds: [],
      regenerateVideoNodeIds: [],
      staleOutputNodeIds: [],
      updateSubtitleOnly: true,
    };
  }

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const shotFrames = nodes.filter((node) => node.shotId === shotId && node.kind === "text2img");
  const shotVideos = nodes.filter((node) => node.shotId === shotId && node.kind === "img2vid");

  const regenerateFrameNodeIds: string[] = [];
  const regenerateVideoSet = new Set<string>();
  const staleOutputSet = new Set<string>();

  if (changeKind === "visual" || changeKind === "frame") {
    for (const frame of shotFrames) regenerateFrameNodeIds.push(frame.id);
    // 沿有向边找出所有依赖受影响首帧的下游 img2vid 节点，以及同 shotId 的视频节点
    const pending = [...regenerateFrameNodeIds];
    const visited = new Set<string>(pending);
    while (pending.length > 0) {
      const current = pending.shift()!;
      for (const edge of edges) {
        if (edge.fromNodeId !== current) continue;
        const target = byId.get(edge.toNodeId);
        if (!target) continue;
        if (target.kind === "img2vid") regenerateVideoSet.add(target.id);
        if (target.kind === "output") staleOutputSet.add(target.id);
        if (!visited.has(target.id)) {
          visited.add(target.id);
          pending.push(target.id);
        }
      }
    }
    for (const video of shotVideos) regenerateVideoSet.add(video.id);
  } else {
    for (const video of shotVideos) regenerateVideoSet.add(video.id);
  }

  // 收集受影响视频节点的下游成片输出节点
  for (const videoId of regenerateVideoSet) {
    for (const edge of edges) {
      if (edge.fromNodeId === videoId) {
        const target = byId.get(edge.toNodeId);
        if (target?.kind === "output") staleOutputSet.add(target.id);
      }
    }
  }

  return {
    shotId,
    changeKind,
    regenerateFrameNodeIds,
    regenerateVideoNodeIds: [...regenerateVideoSet],
    staleOutputNodeIds: [...staleOutputSet],
    updateSubtitleOnly: false,
  };
}
