import type { ProjectDetail } from "../../api/adapters/projectDetail";
import {
  buildTapNowGraphForShots, createEmptyShot, type MaterialReference, type ProjectTvcState,
  type TvcGraphNode, type TvcShot,
} from "./tvcStore";

export function inputsFor(state: ProjectTvcState, id: string) {
  const ids = new Set(state.graphEdges.filter((edge) => edge.toNodeId === id).map((edge) => edge.fromNodeId));
  return state.graphNodes.filter((node) => ids.has(node.id));
}

export function isImageNode(node: TvcGraphNode) {
  return node.kind === "text2img" || node.kind === "material" || node.kind === "product" || node.kind === "cast";
}

export function canConnect(state: ProjectTvcState, from: TvcGraphNode, to: TvcGraphNode) {
  if (from.kind === "output" || from.id === to.id) return false;
  if (to.kind === "output") return from.kind === "img2vid" || from.kind === "audio";
  if (to.kind === "audio") return from.kind === "prompt" || from.kind === "img2vid";
  if (to.kind === "cast" || to.kind === "product" || from.kind === "audio") return false;
  if (to.kind === "img2vid" && isImageNode(from)) {
    if (inputsFor(state, to.id).some(isImageNode)) return false;
    if (from.kind === "cast" || from.reference?.kind === "portrait" || from.reference?.kind === "face") return false;
  }
  // 反向遍历上游，拒绝形成循环的连线。
  const pending = [from.id];
  const seen = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (id === to.id) return false;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const input of inputsFor(state, id)) pending.push(input.id);
  }
  return true;
}

export function imageReference(state: ProjectTvcState, detail: ProjectDetail, node: TvcGraphNode): MaterialReference | undefined {
  const role = node.materialRole ?? (node.kind === "product" ? "product" : "scene");
  const description = node.prompt.slice(0, 2000);
  if (node.reference) return { ...node.reference, role, description };
  if (node.kind === "product") {
    const asset = detail.assets.find((item) => item.mimeType.startsWith("image/"));
    return asset && { kind: "asset", id: asset.id, role, description };
  }
  const version = state.versions.find((item) => item.id === state.activeVersionId);
  const frame = version?.shots.find((shot) => shot.id === node.shotId)?.frame;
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
      if (node.kind !== "img2vid") inputsFor(state, input.id).forEach((parent) => collect(parent, false));
    } else if (input.kind === "img2vid" && direct) {
      texts.push(input.prompt);
    }
  }
  upstream.forEach((input) => collect(input, true));
  if (references.size > 6) throw new Error("单个节点最多使用 6 张参考图，请减少上游素材");
  const prompt = [node.kind === "text2img" ? shot?.frame.prompt : node.prompt, ...texts].filter(Boolean).join("\n");
  return { prompt, references: references.size ? [...references.values()] : undefined };
}

export function expandScript(state: ProjectTvcState, detail: ProjectDetail, node: TvcGraphNode) {
  const script = node.script;
  if (!script) return state;
  const version = state.versions.find((item) => item.id === state.activeVersionId)!;
  const shots = script.shots.map((part, index) => {
    const shot = createEmptyShot(version.shots.length + index, state, detail);
    return {
      ...shot, durationSec: part.seconds, visualDesc: part.visual, dialogue: part.dialogue,
      motionPrompt: part.motion, frame: { ...shot.frame, prompt: part.visual },
    };
  });
  const graph = buildTapNowGraphForShots(shots, state.brief, detail, false);
  const root = graph.graphNodes[0]!;
  const bottom = state.graphNodes.reduce((max, item) => item.x > node.x ? Math.max(max, item.y + 220) : max, 0);
  const graphNodes = graph.graphNodes.slice(1).map((item) => ({
    ...item, x: item.x + node.x - root.x - 250, y: item.y + bottom,
    title: item.shotId ? item.title.replace(/^镜头 (\d+)/, (_, index) => "镜头 " + (Number(index) + version.shots.length)) : item.title,
  }));
  const graphEdges = graph.graphEdges.map((edge) => edge.fromNodeId === root.id
    ? { ...edge, fromNodeId: node.id } : edge);
  return {
    ...state, graphNodes: [...state.graphNodes, ...graphNodes], graphEdges: [...state.graphEdges, ...graphEdges],
    lastExportedAt: undefined,
    versions: state.versions.map((item) => item.id === version.id ? { ...item, shots: [...item.shots, ...shots] } : item),
  };
}
