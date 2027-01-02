import {
  canConnectCanvasNodes,
  canvasInputsFor,
  canvasVideoFrames,
  isCanvasImageNode,
  MAX_CANVAS_NODE_REFERENCES,
} from "@ecomgen/contracts";
import type { ProjectDetail } from "../../api/adapters/projectDetail";
import {
  addNodeToTapNowCanvas, buildTapNowGraphForShots, createEmptyShot, type MaterialReference, type ProjectTvcState,
  type TvcGraphNode, type TvcShot, type TvcNodeKind, type CanvasPoint,
} from "./tvcStore";

export function inputsFor(state: ProjectTvcState, id: string) {
  return canvasInputsFor(state.graphNodes, state.graphEdges, id);
}

export function videoFramesFor(state: ProjectTvcState, id: string) {
  return canvasVideoFrames(state.graphNodes, state.graphEdges, id);
}

export function isImageNode(node: TvcGraphNode) {
  return isCanvasImageNode(node);
}

export function canConnect(state: ProjectTvcState, from: TvcGraphNode, to: TvcGraphNode) {
  return canConnectCanvasNodes(state.graphNodes, state.graphEdges, from, to);
}

export function imageReference(state: ProjectTvcState, detail: ProjectDetail, node: TvcGraphNode): MaterialReference | undefined {
  const role = node.materialRole ?? (node.kind === "product" ? "product" : "scene");
  const description = node.prompt.slice(0, 2000);
  if (node.reference) return { ...node.reference, role, description };
  if (node.kind === "product") {
    const asset = detail.assets.find((item) => item.mimeType.startsWith("image/"));
    return asset && { kind: "asset", id: asset.id, role, description };
  }
  let frame: TvcShot["frame"] | undefined;
  if (node.shotId) {
    for (const version of state.versions) {
      const found = version.shots.find((shot) => shot.id === node.shotId);
      if (found) {
        frame = found.frame;
        break;
      }
    }
  }
  if (!frame?.sourceId) return;
  if (frame.sourceKind === "CANVAS") return { kind: "canvas", id: frame.sourceId, role, description: frame.prompt.slice(0, 2000) };
  if (frame.sourceKind === "OUTPUT") return { kind: "output", id: frame.sourceId, role, description };
  if (frame.sourceKind === "ASSET") return { kind: "asset", id: frame.sourceId, role, description };
}

export function nodeInputs(state: ProjectTvcState, detail: ProjectDetail, node: TvcGraphNode, shot?: TvcShot) {
  const upstream = inputsFor(state, node.id);
  const references = new Map<string, MaterialReference>();
  const texts: string[] = [];
  const seen = new Set<string>();
  function collect(input: TvcGraphNode, direct: boolean) {
    if (seen.has(input.id)) return;
    seen.add(input.id);
    if (isImageNode(input)) {
      const reference = imageReference(state, detail, input);
      if (reference) references.set(reference.kind + ":" + reference.id, reference);
      else if (direct && input.kind !== "product" && input.kind !== "cast") throw new Error("请先生成或选择「" + input.title + "」的图片");
    } else if (input.kind === "prompt") {
      if (direct) {
        const part = input.script?.shots[node.scriptShotIndex ?? 0];
        if (input.script && !part) throw new Error("上游剧本已变更，请重新选择分镜");
        if (node.kind === "prompt" && input.script) {
          texts.push(input.script.summary, ...input.script.shots.map((item) => item.visual + " " + item.motion + " " + item.dialogue));
        } else if (node.kind === "img2vid") {
          texts.push(part?.motion ?? input.prompt);
        } else if (node.scriptShotIndex === undefined) {
          texts.push(part?.visual ?? input.prompt);
        }
      }
      if (!node.free && node.kind !== "img2vid") inputsFor(state, input.id).forEach((parent) => collect(parent, false));
    } else if (input.kind === "img2vid" && direct) {
      texts.push(input.prompt);
    }
  }
  upstream.forEach((input) => collect(input, true));
  if (references.size > MAX_CANVAS_NODE_REFERENCES) throw new Error(`单个节点最多使用 ${MAX_CANVAS_NODE_REFERENCES} 张参考图，请减少上游素材`);
  const own = node.kind === "text2img" ? shot?.frame.prompt ?? node.prompt : node.prompt;
  const prompt = node.kind === "prompt" && node.free
    ? [...texts, references.size
      ? node.instruction?.trim() || "描述图片中可见的主体、外观和场景"
      : node.instruction ? "改写要求：" + node.instruction : "请润色上文，保留原意"].filter(Boolean).join("\n")
    : [own, ...texts].filter(Boolean).join("\n");
  return { prompt, references: references.size ? [...references.values()] : undefined };
}

export function expandScript(state: ProjectTvcState, detail: ProjectDetail, node: TvcGraphNode) {
  const script = node.script;
  if (!script) return state;
  const branchId = node.branchId ?? `branch-${node.id}`;
  const version = state.versions.find((item) => item.id === state.activeVersionId)!;
  const shots = script.shots.map((part, index) => {
    const shot = createEmptyShot(version.shots.length + index, state, detail);
    return {
      ...shot,
      id: part.shotId || shot.id,
      revision: 1,
      durationSec: part.seconds, visualDesc: part.visual, dialogue: part.dialogue,
      motionPrompt: part.motion, frame: { ...shot.frame, prompt: part.visual },
    };
  });
  const graph = buildTapNowGraphForShots(shots, state.brief, detail, false);
  const root = graph.graphNodes[0]!;
  const bottom = state.graphNodes.reduce((max, item) => item.x > node.x ? Math.max(max, item.y + rowGap) : max, node.y);
  const graphNodes = graph.graphNodes.slice(1).map((item) => ({
    ...item, branchId, x: item.x + node.x - root.x - columnGap, y: item.y + bottom - 76,
    title: item.shotId ? item.title.replace(/^镜头 (\d+)/, (_, index) => "镜头 " + (Number(index) + version.shots.length)) : item.title,
  }));
  const graphEdges = graph.graphEdges.map((edge) => edge.fromNodeId === root.id
    ? { ...edge, fromNodeId: node.id } : edge);
  return {
    ...state,
    graphNodes: [
      ...state.graphNodes.map((item) => item.id === node.id ? { ...item, branchId } : item),
      ...graphNodes,
    ],
    graphEdges: [...state.graphEdges, ...graphEdges],
    lastExportedAt: undefined,
    versions: state.versions.map((item) => item.id === version.id ? { ...item, shots: [...item.shots, ...shots] } : item),
  };
}

export const canvasKinds = ["prompt", "text2img", "img2vid", "audio"] as const;
export const nodeWidth = 360;
export const nodeHeight = 250;
export const columnGap = 440;
export const rowGap = 320;

/** 自由创作沿用镜头绑定，但由用户提供内容，引用只存连线。 */
export function createFreeNode(
  state: ProjectTvcState, detail: ProjectDetail, kind: TvcNodeKind, position: CanvasPoint,
  source?: TvcGraphNode, prompt = "", durationSec = 5,
) {
  const { nextState, createdNode } = addNodeToTapNowCanvas(state, detail, kind, position, source?.id);
  const isText = kind === "prompt";
  const title = isText ? "文字 " + (state.graphNodes.filter((node) => node.kind === kind).length + 1)
    : kind === "audio" ? "音频 " + (state.graphNodes.filter((node) => node.kind === kind).length + 1)
    : createdNode.title;
  const node: TvcGraphNode = {
    ...createdNode, free: true, prompt, title,
    branchId: createdNode.shotId ? source?.branchId ?? state.versions.find((v) => v.id === state.activeVersionId)?.branchId : createdNode.branchId,
    model: kind === "audio" ? "" : createdNode.model,
    durationSec: kind === "img2vid" ? durationSec : undefined,
    aspectRatio: kind === "text2img" || kind === "img2vid" ? state.brief.aspectRatio : undefined,
    imageResolution: kind === "text2img" ? "1K" : undefined,
    videoResolution: kind === "img2vid" ? "720p" : undefined,
    count: kind === "text2img" ? 1 : undefined,
  };
  const versions = nextState.versions.map((version) => ({
    ...version,
    shots: version.shots.map((shot) => {
      if (shot.id !== node.shotId) return shot;
      return kind === "text2img"
        ? { ...shot, visualDesc: prompt, frame: { ...shot.frame, prompt } }
        : { ...shot, motionPrompt: prompt, durationSec };
    }),
  }));
  return { node, state: { ...nextState, versions, graphNodes: [...state.graphNodes, node] } };
}

/** 依据最长依赖路径分列，保留同列分支的顺序。 */
export function arrangeNodes(state: ProjectTvcState, start: CanvasPoint, ids?: Set<string>) {
  const columns = new Map<string, number>();
  const rows = new Map<number, number>();
  const visited = new Set<string>();
  function depth(id: string): number {
    if (columns.has(id)) return columns.get(id)!;
    if (visited.has(id)) return 0;
    visited.add(id);
    const parents = inputsFor(state, id).filter((input) => !ids || ids.has(input.id));
    const value = parents.length ? 1 + Math.max(...parents.map((parent) => depth(parent.id))) : 0;
    columns.set(id, value);
    return value;
  }
  return state.graphNodes.map((node) => {
    if (ids && !ids.has(node.id)) return node;
    const column = depth(node.id);
    const row = rows.get(column) ?? 0;
    rows.set(column, row + 1);
    return { ...node, x: start.x + column * columnGap, y: start.y + row * rowGap };
  });
}

export function appendPlan(
  state: ProjectTvcState, detail: ProjectDetail,
  nodes: NonNullable<import("../../api/schema").components["schemas"]["CanvasText"]["nodes"]>,
) {
  let next = state;
  const created: TvcGraphNode[] = [];
  for (const item of nodes) {
    const sources = item.inputs.map((index) => created[index]!);
    const first = sources.find(isImageNode) ?? sources[0];
    const result = createFreeNode(next, detail, item.kind, { x: 0, y: 0 }, first, item.prompt, item.durationSec);
    created.push(result.node);
    next = result.state;
    for (const source of sources) {
      if (source === first) continue;
      next.graphEdges.push({ id: crypto.randomUUID(), fromNodeId: source.id, toNodeId: result.node.id });
    }
  }
  const y = state.graphNodes.reduce((max, node) => Math.max(max, node.y + rowGap), 80);
  const ids = new Set(created.map((node) => node.id));
  return { ...next, graphNodes: arrangeNodes(next, { x: 100, y }, ids) };
}
