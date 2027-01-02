import { imageParamSupportFor } from "@ecomgen/contracts";
import { App, Select } from "antd";
import {
  ArrowUp, ArrowLeftRight, AudioLines, Clapperboard, Focus, Image as ImageIcon, LayoutGrid,
  List, Minus, PanelRight, Plus, Settings, Text, Trash2, X,
} from "lucide-react";
import {
  useCallback, useEffect, useMemo, useRef, useState,
  type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { useProviders } from "../../api/hooks/useProviders";
import { API_BASE_URL } from "../../config/env";
import { CanvasAudio } from "./CanvasAudio";
import { CanvasLibrary, type CanvasMedia, type MediaDrop } from "./CanvasLibrary";
import { syncMasterBodyToLockedVariants, syncTvcStateToCanvasGraph } from "./adFlowEngine";
import {
  appendPlan, arrangeNodes, canConnect, canvasKinds, columnGap, createFreeNode, expandScript,
  inputsFor, isImageNode, nodeHeight, nodeWidth, rowGap, videoFramesFor,
} from "./canvasGraph";
import { canvasModels, useCanvasRunner } from "./canvasRunner";
import {
  TVC_ASPECT_RATIOS, TVC_TEMPLATE_PRESETS, resolveFrameUrl,
  type CanvasPoint, type ProjectTvcState, type TvcCanvasEdge, type TvcGraphNode, type TvcNodeKind,
} from "./tvcStore";
import styles from "./tvcCanvas.module.css";

const kinds = {
  prompt: { label: "文字", icon: Text },
  text2img: { label: "图片", icon: ImageIcon },
  img2vid: { label: "视频", icon: Clapperboard },
  audio: { label: "音频", icon: AudioLines },
};

interface DragState {
  nodeId: string;
  startClientX: number;
  startClientY: number;
  originX: number;
  originY: number;
  currentX: number;
  currentY: number;
  moved: boolean;
}

interface WireDraft {
  fromNodeId: string;
  startX: number;
  startY: number;
  curX: number;
  curY: number;
}

interface NodeMenuState {
  open: boolean;
  source?: string;
  screenX: number;
  screenY: number;
  spawnWorld?: CanvasPoint;
}

interface TvcCanvasStageProps {
  detail: ProjectDetail;
  state: ProjectTvcState;
  onChange: (next: ProjectTvcState) => void;
  onOpenShots: () => void;
  onOpenSynthesis: () => void;
  onOpenSynthesisVersion?: (versionId: string) => void;
  onBackToFlow?: () => void;
  onOpenSettings?: () => void;
}

function bezier(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(46, Math.abs(x2 - x1) * 0.45);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

export function TvcCanvasStage({
  detail,
  state,
  onChange,
  onOpenShots,
  onOpenSynthesis,
  onOpenSynthesisVersion,
  onBackToFlow,
  onOpenSettings,
}: TvcCanvasStageProps) {
  const { notification } = App.useApp();
  const providersQuery = useProviders();
  const providers = providersQuery.data?.items ?? [];

  const activeVersion =
    state.versions.find((v) => v.id === state.activeVersionId) ?? state.versions[0]!;
  const graphNodes = state.graphNodes ?? [];
  const graphEdges = state.graphEdges ?? [];
  const [directorInput, setDirectorInput] = useState("");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(0.85);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const panOriginRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);

  const [dragState, setDragState] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const [wireDraft, setWireDraft] = useState<WireDraft | null>(null);
  const [pendingWireFrom, setPendingWireFrom] = useState<string | null>(null);
  const [nodeMenu, setNodeMenu] = useState<NodeMenuState>({
    open: false,
    screenX: 64,
    screenY: 96,
  });

  const stateRef = useRef(state);
  stateRef.current = state;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  const choices = canvasModels(providers, detail);
  const { run, running: runningStep, commit, plan } = useCanvasRunner(detail, state, onChange, choices.video);

  const [scriptModel, setScriptModel] = useState("");
  useEffect(() => () => dragCleanupRef.current?.(), []);
  const [assetsOpen, setAssetsOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [assetTarget, setAssetTarget] = useState<string>();
  const mediaDrag = useRef<((drop: MediaDrop) => void) | undefined>(undefined);
  const [dropTarget, setDropTarget] = useState<string>();
  const [selectedEdge, setSelectedEdge] = useState<string>();
  const wireMoved = useRef(false);
  const commitState = useCallback(
    (next: ProjectTvcState) => {
      stateRef.current = next;
      commit(next);
    },
    [commit],
  );

  const addEdge = useCallback(
    (fromNodeId: string, toNodeId: string) => {
      if (!fromNodeId || !toNodeId || fromNodeId === toNodeId) return;
      const latest = stateRef.current;
      if (latest.graphEdges.some((e) => e.fromNodeId === fromNodeId && e.toNodeId === toNodeId)) {
        notification.info({ title: "这两个节点已经相连" });
        return;
      }
      const from = latest.graphNodes.find((n) => n.id === fromNodeId);
      const to = latest.graphNodes.find((n) => n.id === toNodeId);
      if (!from || !to || !canConnect(latest, from, to)) {
        const full = from && to?.kind === "img2vid" && isImageNode(from) && videoFramesFor(latest, to.id).length >= 2;
        notification.warning({ title: "无法连接", description: full
          ? "首帧和尾帧已占用，请先移除要替换的图片。"
          : "请检查节点类型和连线方向，避免循环引用。" });
        return;
      }
      const nextEdge: TvcCanvasEdge = {
        id: `edge-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        fromNodeId,
        toNodeId,
      };
      commitState({ ...latest, graphEdges: [...latest.graphEdges, nextEdge] });
      notification.success({ title: "节点已连线" });
    },
    [commitState, notification],
  );

  const removeEdge = useCallback(
    (edgeId: string) => {
      const latest = stateRef.current;
      commitState({
        ...latest,
        graphEdges: latest.graphEdges.filter((e) => e.id !== edgeId),
      });
    },
    [commitState],
  );

  const deleteNode = useCallback(
    (nodeId: string) => {
      const latest = stateRef.current;
      const target = latest.graphNodes.find((n) => n.id === nodeId);
      const remainingNodes = latest.graphNodes.filter((n) => n.id !== nodeId);
      const remainingEdges = latest.graphEdges.filter(
        (e) => e.fromNodeId !== nodeId && e.toNodeId !== nodeId,
      );

      // 若该镜头不再被任何文生图/图生视频节点引用，则同步从镜头列表清理
      const shouldDropShot =
        Boolean(target?.shotId) && !remainingNodes.some((n) => n.shotId === target?.shotId);

      commitState(
        syncMasterBodyToLockedVariants({
          ...latest,
          graphNodes: remainingNodes,
          graphEdges: remainingEdges,
          versions: shouldDropShot
            ? latest.versions.map((v) =>
                v.shots.some((s) => s.id === target?.shotId)
                  ? {
                      ...v,
                      shots: v.shots.filter((s) => s.id !== target?.shotId),
                      updatedAt: new Date().toISOString(),
                    }
                  : v,
              )
            : latest.versions,
        }),
      );
      setSelectedNodeId((prev) => (prev === nodeId ? null : prev));
    },
    [commitState],
  );

  /** 立即绑定 window 拖拽监听，保证首帧响应且拖拽过程中连线实时跟随。 */
  const attachNodeDragListeners = useCallback(() => {
    dragCleanupRef.current?.();
    const handleMove = (event: PointerEvent) => {
      const active = dragRef.current;
      if (!active || !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
      const z = zoomRef.current || 1;
      const dx = (event.clientX - active.startClientX) / z;
      const dy = (event.clientY - active.startClientY) / z;
      const next: DragState = {
        ...active,
        currentX: Math.round(active.originX + dx),
        currentY: Math.round(active.originY + dy),
        moved: active.moved || Math.hypot(dx, dy) > 3,
      };
      dragRef.current = next;
      setDragState(next);
    };
    const handleUp = (event: PointerEvent) => {
      cleanup();
      const finished = dragRef.current;
      dragRef.current = null;
      setDragState(null);
      if (finished && finished.moved && event.type !== "pointercancel") {
        const latest = stateRef.current;
        commitState({
          ...latest,
          graphNodes: latest.graphNodes.map((n) =>
            n.id === finished.nodeId ? { ...n, x: finished.currentX, y: finished.currentY } : n,
          ),
        });
      }
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
      if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null;
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
  }, [commitState]);

  /** 端口拖出连线：松手命中任意目标输入端口或目标节点时自动建立连接。 */
  useEffect(() => {
    if (!wireDraft) return;
    const handleMove = (event: PointerEvent) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return;
      const curX = (event.clientX - rect.left - panRef.current.x) / (zoomRef.current || 1);
      const curY = (event.clientY - rect.top - panRef.current.y) / (zoomRef.current || 1);
      if (Math.hypot(curX - wireDraft.startX, curY - wireDraft.startY) > 16) wireMoved.current = true;
      setWireDraft((prev) => (prev ? { ...prev, curX, curY } : null));
    };
    const handleUp = (event: PointerEvent) => {
      const target = document.elementFromPoint?.(event.clientX, event.clientY) as HTMLElement | null;
      const portEl = target?.closest?.("[data-port-dir='in'][data-port-node]") as HTMLElement | null;
      const nodeEl = target?.closest?.("[data-node-id]") as HTMLElement | null;
      const toNodeId = portEl?.dataset.portNode || nodeEl?.dataset.nodeId;
      if (toNodeId && toNodeId !== wireDraft.fromNodeId) {
        setSelectedNodeId(toNodeId);
        wireMoved.current = true;
        addEdge(wireDraft.fromNodeId, toNodeId);
        setPendingWireFrom(null);
      } else if (!toNodeId && wireMoved.current && !target?.closest("[data-canvas-ui]")) {
        openMenuAtClientPoint(event.clientX, event.clientY, wireDraft.fromNodeId);
      }
      setWireDraft(null);
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
  }, [wireDraft !== null, wireDraft?.fromNodeId, addEdge]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (runningStep) return;
      if (event.key === "Escape") {
        setClearOpen(false);
        setTemplatesOpen(false);
        setAssetsOpen(false);
        setWireDraft(null);
        setSelectedEdge(undefined);
        setPendingWireFrom(null);
        setNodeMenu((prev) => ({ ...prev, open: false }));
        setSelectedNodeId(null);
      }
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement) return;
      if ((event.key === "Delete" || event.key === "Backspace") && selectedEdge) {
        removeEdge(selectedEdge);
        setSelectedEdge(undefined);
        return;
      }
      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        selectedNodeId && !stateRef.current.versions.some((version) => version.shots.some((shot) =>
          shot.locked && stateRef.current.graphNodes.find((node) => node.id === selectedNodeId)?.shotId === shot.id))
      ) {
        deleteNode(selectedNodeId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedNodeId, deleteNode, runningStep, selectedEdge, removeEdge]);

  /** 实时节点矩形表，供拖拽与 SVG 贝塞尔连线共享。 */
  const layout = useMemo(() => {
    const rects = new Map<string, { x: number; y: number; w: number; h: number }>();
    let maxX = 1280;
    let maxY = 720;

    for (const node of graphNodes) {
      const pos =
        dragState && dragState.nodeId === node.id
          ? { x: dragState.currentX, y: dragState.currentY }
          : { x: node.x, y: node.y };
      const h = nodeHeight;
      rects.set(node.id, { x: pos.x, y: pos.y, w: nodeWidth, h });
      maxX = Math.max(maxX, pos.x + nodeWidth + 160);
      maxY = Math.max(maxY, pos.y + h + 160);
    }

    return { rects, worldWidth: maxX, worldHeight: maxY };
  }, [graphNodes, dragState]);

  const handleClearCanvas = () => {
    setClearOpen(false);
    if (runningStep) return;
    setSelectedNodeId(null);
    setPendingWireFrom(null);
    commitState(
      syncMasterBodyToLockedVariants({
        ...state,
        canvasClearedByUser: true,
        graphNodes: [],
        graphEdges: [],
        versions: state.versions.map((v) =>
          v.id === activeVersion.id
            ? { ...v, shots: [], updatedAt: new Date().toISOString() }
            : v,
        ),
      }),
    );
    notification.info({ title: "已清空画布，回到空白创作状态" });
  };

  const startDragNode = (event: ReactPointerEvent<HTMLElement>, node: TvcGraphNode) => {
    const nodeId = node.id;
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest("button, input, select, a, audio, video, .ant-select, [data-port='true']")) {
      return;
    }
    // 未选中的图片可从空白提示区拖动，选中后保留文本编辑与选区操作。
    if (target instanceof HTMLTextAreaElement) {
      if (selectedNodeId === nodeId || !isImageNode(node)) return;
      target.focus();
    }
    event.preventDefault();
    event.stopPropagation();
    setSelectedNodeId(nodeId);
    setNodeMenu((prev) => ({ ...prev, open: false }));
    const rect = layout.rects.get(nodeId);
    if (!rect) return;
    const nextDrag: DragState = {
      nodeId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: rect.x,
      originY: rect.y,
      currentX: rect.x,
      currentY: rect.y,
      moved: false,
    };
    dragRef.current = nextDrag;
    setDragState(nextDrag);
    attachNodeDragListeners();
  };

  const handleOutputPortPointerDown = (
    event: ReactPointerEvent<HTMLButtonElement>,
    fromNodeId: string,
  ) => {
    event.stopPropagation();
    const rect = layout.rects.get(fromNodeId);
    if (!rect) return;
    const startX = rect.x + rect.w;
    const startY = rect.y + rect.h / 2;
    wireMoved.current = false;
    setWireDraft({ fromNodeId, startX, startY, curX: startX + 24, curY: startY });
  };

  const handleInputPortClick = (
    event: ReactMouseEvent<HTMLButtonElement>,
    toNodeId: string,
  ) => {
    event.stopPropagation();
    if (pendingWireFrom && pendingWireFrom !== toNodeId) {
      addEdge(pendingWireFrom, toNodeId);
      setPendingWireFrom(null);
    }
  };

  const openMenuAtClientPoint = (clientX: number, clientY: number, source?: string) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const localX = Math.max(12, Math.min(rect.width - 204, clientX - rect.left));
    const localY = Math.max(16, Math.min(rect.height - 228, clientY - rect.top));
    const worldX = Math.round((clientX - rect.left - pan.x) / zoom);
    const worldY = Math.round((clientY - rect.top - pan.y) / zoom);
    setNodeMenu({
      open: true,
      source,
      screenX: localX,
      screenY: localY,
      spawnWorld: { x: worldX, y: source ? worldY - nodeHeight / 2 : worldY },
    });
  };

  const onCanvasPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (
      target.closest(
        "[data-node='true'], [data-canvas-ui='true'], button, input, select, .ant-select",
      )
    ) {
      return;
    }
    setNodeMenu((prev) => ({ ...prev, open: false }));
    setPendingWireFrom(null);
    setSelectedNodeId(null);
    setSelectedEdge(undefined);
    setTemplatesOpen(false);
    setClearOpen(false);
    setPanning(true);
    panOriginRef.current = { x: event.clientX, y: event.clientY, px: pan.x, py: pan.y };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 忽略无指针捕获环境
    }
  };

  const onCanvasPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!panning || !panOriginRef.current) return;
    const origin = panOriginRef.current;
    setPan({
      x: origin.px + (event.clientX - origin.x),
      y: origin.py + (event.clientY - origin.y),
    });
  };

  const onCanvasPointerUp = () => {
    setPanning(false);
    panOriginRef.current = null;
  };

  const onCanvasWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest(".ant-select-dropdown, [data-canvas-ui], textarea, select, audio, video")) return;
    const delta = event.deltaY < 0 ? 0.06 : -0.06;
    const rect = event.currentTarget.getBoundingClientRect();
    const next = Math.min(1.6, Math.max(0.25, Number((zoom + delta).toFixed(2))));
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    setPan({ x: x - (x - pan.x) * next / zoom, y: y - (y - pan.y) * next / zoom });
    setZoom(next);
  };

  const onCanvasContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (busy || target.closest("[data-node='true'], [data-canvas-ui='true']")) return;
    event.preventDefault();
    openMenuAtClientPoint(event.clientX, event.clientY);
  };

  const onCanvasDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (busy || target.closest("[data-node='true'], [data-canvas-ui='true']")) return;
    openMenuAtClientPoint(event.clientX, event.clientY);
  };

  const allShots = state.versions.flatMap((version) => version.shots);
  const shotFor = (node: TvcGraphNode) => allShots.find((shot) => shot.id === node.shotId);
  const nodeFor = (id?: string) => graphNodes.find((node) => node.id === id);
  const agentModel = choices.scriptKey(scriptModel);
  const busy = Boolean(runningStep);

  function fit(nodes = graphNodes) {
    const viewport = viewportRef.current;
    if (!viewport || !nodes.length) return;
    const left = Math.min(...nodes.map((node) => node.x));
    const top = Math.min(...nodes.map((node) => node.y));
    const width = Math.max(...nodes.map((node) => node.x)) + nodeWidth - left;
    const height = Math.max(...nodes.map((node) => node.y)) + nodeHeight - top;
    const usableWidth = viewport.clientWidth - (assetsOpen ? 390 : 160);
    const usableHeight = viewport.clientHeight - 190;
    const scale = Math.max(0.25, Math.min(1, usableWidth / width, usableHeight / height));
    setZoom(scale);
    setPan({ x: 85 + (usableWidth - width * scale) / 2 - left * scale, y: 80 + (usableHeight - height * scale) / 2 - top * scale });
  }

  function reveal(node: TvcGraphNode) {
    setSelectedNodeId(node.id);
    const viewport = viewportRef.current;
    if (!viewport) return;
    const x = node.x * zoom + pan.x;
    const y = node.y * zoom + pan.y;
    if (x < 65 || x + nodeWidth * zoom > viewport.clientWidth - 35 || y < 60 || y + nodeHeight * zoom > viewport.clientHeight - 105) {
      setPan({ x: Math.max(85, (viewport.clientWidth - nodeWidth * zoom) / 2) - node.x * zoom,
        y: Math.max(75, (viewport.clientHeight - nodeHeight * zoom - 70) / 2) - node.y * zoom });
    }
  }

  function freePosition(position?: CanvasPoint) {
    const point = position ? { ...position } : { x: (105 - pan.x) / zoom, y: (100 - pan.y) / zoom };
    while (stateRef.current.graphNodes.some((node) => Math.abs(node.x - point.x) < nodeWidth + 30 && Math.abs(node.y - point.y) < nodeHeight + 38)) {
      point.y += rowGap;
    }
    return point;
  }

  function spawn(kind: TvcNodeKind, position?: CanvasPoint, source?: TvcGraphNode, prompt = "") {
    const point = freePosition(position ?? (source ? { x: source.x + columnGap, y: source.y } : undefined));
    const result = createFreeNode(stateRef.current, detail, kind, point, source, prompt);
    commitState(result.state);
    setNodeMenu({ open: false, screenX: 0, screenY: 0 });
    setPendingWireFrom(null);
    reveal(result.node);
    return result;
  }

  function edit(node: TvcGraphNode, fields: Partial<TvcGraphNode>) {
    const latest = stateRef.current;
    const graphNodes = latest.graphNodes.map((item) => item.id === node.id ? { ...item, ...fields } : item);
    if (!node.shotId) return commitState({ ...latest, graphNodes });
    const versions = latest.versions.map((version) => ({
      ...version,
      shots: version.shots.map((shot) => {
        if (shot.id !== node.shotId) return shot;
        if (node.kind === "img2vid") return { ...shot, motionPrompt: fields.prompt ?? shot.motionPrompt,
          videoModel: fields.model ?? shot.videoModel, durationSec: fields.durationSec ?? shot.durationSec };
        const frame = { ...shot.frame, prompt: fields.prompt ?? shot.frame.prompt, imageModel: fields.model ?? shot.frame.imageModel };
        if (!fields.jobId) return { ...shot, frame };
        return { ...shot, frame: { ...frame, sourceKind: "CANVAS" as const, sourceId: fields.jobId, localUrl: fields.previewUrl, status: "READY" as const },
          staleVideo: Boolean(shot.videoUrl) };
      }),
    }));
    commitState(syncMasterBodyToLockedVariants({ ...latest, graphNodes, versions }));
  }

  function runNode(node: TvcGraphNode) {
    const shot = shotFor(node);
    setEditing(undefined);
    if (node.kind === "prompt") {
      const vision = node.free && inputsFor(state, node.id).some(isImageNode);
      const model = vision ? choices.visionKey(node.model) : choices.scriptKey(node.model);
      if (vision && !model) {
        notification.warning({ title: "请先选择视觉模型", description: "看图问答需要在推理模型设置中开启「视觉」。" });
        return;
      }
      void run(node.free ? "text" : "script", node, model);
    } else if (node.kind === "img2vid") {
      void run("video", node, choices.videoKey(node.model), shot);
    } else {
      void run("image", node, choices.imageKey(node.model), shot);
    }
  }

  async function runAgent() {
    const result = await plan(directorInput.trim(), agentModel);
    if (!result?.nodes) return;
    const latest = stateRef.current;
    const next = appendPlan(latest, detail, result.nodes);
    commitState(next);
    setDirectorInput("");
    fit(next.graphNodes.slice(latest.graphNodes.length));
  }

  function openAssets(target?: string) {
    setAssetTarget(target);
    setAssetsOpen(true);
  }

  function mediaDropPoint(event: ReactDragEvent<HTMLDivElement>): MediaDrop | undefined {
    if (!mediaDrag.current || busy) return;
    const element = event.target as HTMLElement;
    if (element.closest("[data-canvas-ui]")) return;
    const targetId = element.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId;
    const target = nodeFor(targetId);
    if (target && (shotFor(target)?.locked || !["img2vid", "text2img", "prompt"].includes(target.kind))) return;
    if (target?.kind === "img2vid" && videoFramesFor(state, target.id).length >= 2) return;
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      targetId,
      position: {
        x: (event.clientX - rect.left - pan.x) / zoom - nodeWidth / 2,
        y: (event.clientY - rect.top - pan.y) / zoom - nodeHeight / 2,
      },
    };
  }

  function placeMedia(media: CanvasMedia, drop?: MediaDrop) {
    const latest = stateRef.current;
    const targetId = drop ? drop.targetId : assetTarget;
    const target = latest.graphNodes.find((node) => node.id === targetId);
    const position = target ? freePosition({ x: target.x - columnGap, y: target.y }) : drop?.position ?? freePosition();
    const result = createFreeNode(latest, detail, "material", position);
    const material = { ...result.node, ...media, prompt: media.title, status: "READY" as const };
    const graphEdges = latest.graphEdges.slice();
    if (target && !canConnect(latest, material, target)) {
      notification.warning({ title: "无法添加图片，请检查目标节点的引用" });
      return;
    }
    if (target) {
      graphEdges.push({ id: crypto.randomUUID(), fromNodeId: material.id, toNodeId: target.id });
    }
    commitState({ ...latest, graphNodes: [...latest.graphNodes, material], graphEdges });
    setSelectedNodeId(target?.id ?? material.id);
    if (!drop) {
      reveal(target ?? material);
      setAssetsOpen(false);
    }
  }

  function modelSelect(node: TvcGraphNode, vision: boolean) {
    const video = node.kind === "img2vid";
    if (video && !choices.video.length) {
      return <button className={styles.videoSetup} title="在模型设置中添加 Muse 或方舟视频模型" onClick={onOpenSettings}>配置视频模型</button>;
    }
    if (vision && !choices.vision.length) {
      return <button className={styles.videoSetup} title="在支持看图的推理模型中开启「视觉」" onClick={onOpenSettings}>配置视觉模型</button>;
    }
    const text = node.kind === "prompt";
    const options = vision ? choices.vision : text ? choices.script : video ? choices.video : choices.image;
    const value = vision ? choices.visionKey(node.model) : text ? choices.scriptKey(node.model) : video ? choices.videoKey(node.model) : choices.imageKey(node.model);
    return <Select aria-label={node.title + (text ? " 文字模型" : video ? " 图生视频模型" : " 文生图模型")}
      variant="borderless" disabled={busy} value={value} placeholder={vision ? "选择视觉模型" : "选择模型"}
      options={options.map(({ value, label }) => ({ value, label }))}
      labelRender={({ label }) => String(label).split(" / ").at(-1)} popupMatchSelectWidth={260}
      onChange={(model) => edit(node, {
        model, imageResolution: text || video ? undefined : "1K",
        ...(video && choices.video.find((item) => item.value === model)?.protocol === "ark" && (node.durationSec ?? 5) > 15
          ? { durationSec: 15 } : {}),
      })}/>;
  }

  function mediaSettings(node: TvcGraphNode) {
    const video = node.kind === "img2vid";
    const muse = video && choices.video.some((option) => option.value === choices.videoKey(node.model) && option.protocol === "muse");
    const key = choices.imageKey(node.model);
    const model = providers.flatMap((provider) => provider.models.filter((item) => provider.id + "::" + item.id === key))[0];
    const tiers = imageParamSupportFor(model?.id ?? "", model?.imageApiKind ?? null).resolutionTiers;
    return <>
      <select aria-label="画面比例" value={node.aspectRatio ?? state.brief.aspectRatio} onChange={(event) => edit(node, { aspectRatio: event.target.value as TvcGraphNode["aspectRatio"] })}>
        {TVC_ASPECT_RATIOS.map((value) => <option key={value}>{value}</option>)}
      </select>
      {video ? <>
        {!muse && <select aria-label="视频分辨率" value={node.videoResolution ?? "720p"} onChange={(event) => edit(node, { videoResolution: event.target.value as TvcGraphNode["videoResolution"] })}>
          {["480p", "720p", "1080p"].map((value) => <option key={value}>{value}</option>)}
        </select>}
        <select aria-label="视频时长" value={node.durationSec ?? 5} onChange={(event) => edit(node, { durationSec: Number(event.target.value) })}>
          {Array.from({ length: muse ? 27 : 12 }, (_, index) => index + 4).map((value) => <option key={value} value={value}>{value}s</option>)}
        </select>
      </> : <>
        <select aria-label="图片分辨率" value={node.imageResolution ?? "1K"} onChange={(event) => edit(node, { imageResolution: event.target.value as TvcGraphNode["imageResolution"] })}>
          {tiers.map((value) => <option key={value}>{value}</option>)}
        </select>
        <select aria-label="生成张数" value={node.count ?? 1} onChange={(event) => edit(node, { count: Number(event.target.value) })}>
          {[1, 2, 3, 4].map((value) => <option key={value} value={value}>×{value}</option>)}
        </select>
      </>}
    </>;
  }

  function preview(node: TvcGraphNode) {
    if (node.kind === "img2vid") return shotFor(node)?.videoUrl;
    const frame = shotFor(node)?.frame;
    return frame && resolveFrameUrl(frame, detail, state.characters) || node.previewUrl;
  }

  function frameSlots(node: TvcGraphNode, locked: boolean) {
    const frames = videoFramesFor(state, node.id);
    const edges = frames.map((frame) => graphEdges.find((edge) => edge.toNodeId === node.id && edge.fromNodeId === frame.id)!);
    return <div className={styles.frames}>
      {["首帧", "尾帧"].map((label, index) => {
        const frame = frames[index];
        const url = frame && preview(frame);
        return <div key={label} className={styles.frame} data-filled={Boolean(frame)}>
          <button disabled={!frame && (locked || index > frames.length)}
            title={frame ? frame.title : index > frames.length ? "请先添加首帧" : "选择" + label}
            onClick={() => frame ? reveal(frame) : openAssets(node.id)}>
            {url ? <img draggable={false} src={url} alt=""/> : !frame && <Plus size={15}/>}
            {label}
          </button>
          {frame && <button aria-label={"移除" + label} disabled={locked} onClick={() => removeEdge(edges[index]!.id)}><X size={13}/></button>}
        </div>;
      })}
      {edges.length === 2 && <button title="交换首尾帧" disabled={locked} onClick={() => {
        const [first, last] = edges;
        commitState({ ...state, graphEdges: graphEdges.map((edge) => edge === first ? last! : edge === last ? first! : edge) });
      }}><ArrowLeftRight size={16}/></button>}
    </div>;
  }

  function card(node: TvcGraphNode) {
    const rect = layout.rects.get(node.id)!;
    const selected = node.id === selectedNodeId;
    const inputs = inputsFor(state, node.id).filter((input) => node.kind !== "img2vid" || !isImageNode(input));
    const text = node.kind === "prompt";
    const video = node.kind === "img2vid";
    const audio = node.kind === "audio";
    const image = isImageNode(node);
    const plain = text && node.free && !inputs.length;
    const rewrite = text && node.free && inputs.length > 0;
    const vision = Boolean(rewrite && inputs.some(isImageNode));
    const instructionLabel = vision ? "看图提问" : "改写要求";
    const instructionHint = vision ? "想了解图片中的什么？" : "改写要求，留空则润色";
    const url = preview(node);
    const showMedia = url && editing !== node.id && (video || image);
    const Icon = node.kind === "output" ? List : image ? ImageIcon : kinds[node.kind as keyof typeof kinds].icon;
    const locked = busy || Boolean(shotFor(node)?.locked);
    const upstreamText = inputs.map((item) => item.kind === "img2vid" ? shotFor(item)?.dialogue
      : item.script?.shots.map((part) => part.dialogue).join("\n") ?? item.prompt).join("\n");
    return <article key={node.id} className={styles.node} data-node="true" data-node-id={node.id}
      data-category={node.kind} data-selected={selected} data-drop-target={dropTarget === node.id}
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
      onPointerDown={(event) => {
        setSelectedNodeId(node.id);
        setSelectedEdge(undefined);
        setNodeMenu((menu) => ({ ...menu, open: false }));
        if (!busy) startDragNode(event, node);
      }}>
      <header>
        <Icon size={16}/><h3>{node.title}</h3>
        {selected && <button title="删除节点" disabled={locked} onClick={() => deleteNode(node.id)}><Trash2 size={15}/></button>}
      </header>
      {node.kind !== "cast" && node.kind !== "product" && <button className={styles.inputPort}
        data-port-dir="in" data-port-node={node.id} aria-label={"连接到" + node.title}
        onClick={(event) => {
          handleInputPortClick(event, node.id);
          setNodeMenu((menu) => ({ ...menu, open: false }));
        }}/>}
      {node.kind !== "output" && <button className={styles.outputPort} disabled={busy}
        aria-label={"从" + node.title + "拖出连线"} onPointerDown={(event) => handleOutputPortPointerDown(event, node.id)}
        onClick={(event) => {
          if (wireMoved.current && event.detail) return;
          setPendingWireFrom(node.id);
          const bounds = event.currentTarget.getBoundingClientRect();
          openMenuAtClientPoint(bounds.right + 6, bounds.top, node.id);
          setNodeMenu((menu) => ({ ...menu, spawnWorld: undefined }));
        }}><Plus size={18}/></button>}
      {node.kind === "output" ? <button onClick={() => {
        const owner = state.versions.find((version) => version.branchId === node.branchId);
        if (owner && onOpenSynthesisVersion) onOpenSynthesisVersion(owner.id);
        else onOpenSynthesis();
      }}>打开成片与导出</button> : <>
        {showMedia ? <div className={styles.preview}>
          {video ? <video controls src={url}/> : <img draggable={false} src={url} alt={node.title}/>}
          {node.kind !== "product" && node.kind !== "cast" && <button onClick={() => setEditing(node.id)}>编辑提示词</button>}
          {(node.imageJobs?.length ?? 0) > 1 && <div className={styles.variants}>
            {node.imageJobs!.map((id, index) => <button key={id} disabled={locked} aria-label={"选择第" + (index + 1) + "张"}
              data-active={url.endsWith(id)} onClick={() => edit(node, { jobId: id, previewUrl: API_BASE_URL + "/files/canvas/" + id })}>
              <img draggable={false} src={API_BASE_URL + "/files/canvas/" + id} alt=""/>
            </button>)}
          </div>}
        </div> : <>
          <textarea aria-label={rewrite && !node.prompt ? instructionLabel : node.title + "内容"} disabled={locked}
            value={rewrite && !node.prompt ? node.instruction ?? "" : node.prompt}
            placeholder={rewrite && !node.prompt ? instructionHint : text ? "输入文字、剧本或广告文案" : audio ? "输入要朗读的文字" : video ? "描述画面和镜头运动" : "描述想生成的图片"}
            onChange={(event) => edit(node, rewrite && !node.prompt
              ? { instruction: event.target.value } : { prompt: event.target.value })}/>
          {node.script && <button onClick={() => {
            const next = expandScript(state, detail, node);
            commitState(next);
            fit(next.graphNodes.filter((item) => item.branchId === next.graphNodes.find((item) => item.id === node.id)?.branchId));
          }}>{node.script.summary} · 展开分镜</button>}
          {video && frameSlots(node, locked)}
          {inputs.length > 0 && <div className={styles.refs}>
            {inputs.map((input) => {
              const thumb = isImageNode(input) && preview(input);
              const edge = graphEdges.find((item) => item.fromNodeId === input.id && item.toNodeId === node.id)!;
              return <div key={input.id}>
                <button title={input.prompt} onClick={() => reveal(input)}>
                  {thumb && <img draggable={false} src={thumb} alt=""/>}
                  @{input.script?.summary || input.prompt || input.title}
                </button>
                <button aria-label="断开连线" disabled={locked} onClick={() => removeEdge(edge.id)}><X size={12}/></button>
              </div>;
            })}
          </div>}
          {rewrite && node.prompt && <input aria-label={instructionLabel} value={node.instruction ?? ""} disabled={locked}
            placeholder={instructionHint} onChange={(event) => edit(node, { instruction: event.target.value })}/>}
          {audio ? <CanvasAudio node={node} text={[upstreamText, node.prompt].filter(Boolean).join("\n")} disabled={locked} onChange={(fields) => edit(node, fields)}/>
            : !plain && <fieldset className={styles.controls} disabled={locked}>
              {image && <button title="添加参考图" onClick={() => openAssets(node.id)}><Plus size={16}/></button>}
              {(video || image) && mediaSettings(node)}
              {modelSelect(node, vision)}
              {url && <button title="查看结果" onClick={() => setEditing(undefined)}><ImageIcon size={15}/></button>}
              <button className={styles.go} aria-label={"运行" + node.title} title={vision ? "看图回答" : text ? "AI 改写" : "生成"} onClick={() => void runNode(node)}>
                <ArrowUp size={18}/>
              </button>
            </fieldset>}
        </>}
        {runningStep === node.id && <div className={styles.status}>生成中 {node.progress ?? 0}%</div>}
        {node.error && <div className={styles.error} title={node.error}>{node.error}</div>}
      </>}
    </article>;
  }


  const source = nodeFor(nodeMenu.source);
  const menuKinds = canvasKinds.filter((kind) => !source || canConnect(state, source, { ...source, id: "new", kind }));
  return <div className={styles.shell}>
    <div ref={viewportRef} className={styles.canvasViewport} aria-label="视频生成节点画布"
      data-panning={panning} data-connecting={Boolean(wireDraft)}
      onDragOver={(event) => {
        const drop = mediaDropPoint(event);
        setDropTarget(drop?.targetId);
        if (!drop) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={() => setDropTarget(undefined)}
      onDrop={(event) => {
        if (!mediaDrag.current) return;
        event.preventDefault();
        const drop = mediaDropPoint(event);
        if (drop) mediaDrag.current(drop);
        mediaDrag.current = undefined;
        setDropTarget(undefined);
      }}
      style={{ backgroundPosition: pan.x + "px " + pan.y + "px", backgroundSize: 24 * zoom + "px " + 24 * zoom + "px" }}
      onPointerDown={onCanvasPointerDown} onPointerMove={onCanvasPointerMove} onPointerUp={onCanvasPointerUp}
      onPointerCancel={onCanvasPointerUp} onWheel={onCanvasWheel} onContextMenu={onCanvasContextMenu} onDoubleClick={onCanvasDoubleClick}>
      <div className={styles.world} style={{ transform: "translate(" + pan.x + "px," + pan.y + "px) scale(" + zoom + ")" }}>
        <svg className={styles.wires} width={layout.worldWidth} height={layout.worldHeight}>
          {graphEdges.map((edge) => {
            const from = layout.rects.get(edge.fromNodeId);
            const to = layout.rects.get(edge.toNodeId);
            if (!from || !to) return null;
            return <path key={edge.id} d={bezier(from.x + from.w, from.y + from.h / 2, to.x, to.y + to.h / 2)}
              data-active={selectedEdge === edge.id || selectedNodeId === edge.toNodeId || selectedNodeId === edge.fromNodeId}
              onPointerDown={(event) => {
                event.stopPropagation();
                setSelectedEdge(edge.id);
                setSelectedNodeId(null);
              }}/>;
          })}
          {wireDraft && <path className={styles.draft} d={bezier(wireDraft.startX, wireDraft.startY, wireDraft.curX, wireDraft.curY)}/>}
        </svg>
        {graphNodes.map(card)}
      </div>
      {!graphNodes.length && <div className={styles.empty} data-canvas-ui="true">
        <h2>空白创作画布</h2>
        {state.canvasClearedByUser && allShots.length > 0 && <button onClick={() => {
          const next = syncTvcStateToCanvasGraph(state, detail, "replace", { force: true });
          commitState(next);
          fit(next.graphNodes);
        }}>从分镜重新同步画布</button>}
        <div>{canvasKinds.map((kind) => {
          const Icon = kinds[kind].icon;
          return <button key={kind} disabled={busy} onClick={() => spawn(kind)}><Icon size={19}/>{kinds[kind].label}</button>;
        })}</div>
      </div>}
      <nav className={styles.dock} data-canvas-ui="true">
        <button className={styles.go} aria-label="新增节点" disabled={busy} onClick={() => {
          setPendingWireFrom(null);
          setNodeMenu({ open: !nodeMenu.open, screenX: 68, screenY: 70 });
        }}><Plus size={20}/></button>
        {canvasKinds.map((kind) => {
          const Icon = kinds[kind].icon;
          return <button key={kind} title={"添加" + kinds[kind].label} disabled={busy} onClick={() => spawn(kind)}><Icon size={18}/></button>;
        })}
        <button title="自动布局" disabled={busy} onClick={() => {
          const nodes = arrangeNodes(state, { x: 90, y: 80 });
          commitState({ ...state, graphNodes: nodes });
          fit(nodes);
        }}><LayoutGrid size={18}/></button>
      </nav>
      <div className={styles.top} data-canvas-ui="true">
        <button onClick={onBackToFlow}>返回广告流</button>
        <button disabled={busy} onClick={() => setTemplatesOpen(!templatesOpen)}>模板</button>
        <button onClick={onOpenShots}>镜头</button>
        <button onClick={onOpenSynthesis}>成片</button>

        <button aria-label="模型设置" onClick={onOpenSettings}><Settings size={16}/></button>
        <button data-active={assetsOpen} onClick={() => assetsOpen ? setAssetsOpen(false) : openAssets()}><PanelRight size={16}/>素材</button>
      </div>
      {templatesOpen && <div className={styles.templates} data-canvas-ui="true">
        {TVC_TEMPLATE_PRESETS.map((template) => <button key={template.id} disabled={busy} onClick={() => {
          setTemplatesOpen(false);
          const result = spawn("prompt", undefined, undefined, template.directorPrompt);
          const node = { ...result.node, free: false, model: agentModel ?? "" };
          commitState({ ...result.state, brief: { ...state.brief, templateId: template.id, style: template.style,
            targetDurationSec: template.durationSec, aspectRatio: template.aspectRatio },
            graphNodes: result.state.graphNodes.map((item) => item.id === node.id ? node : item) });
          void run("script", node, agentModel, undefined, true).then((ok) => {
            if (ok) fit(stateRef.current.graphNodes);
          });
        }}>{template.name}</button>)}
      </div>}
      {nodeMenu.open && <div className={styles.menu} role="menu" data-canvas-ui="true" style={{ left: nodeMenu.screenX, top: nodeMenu.screenY }}>
        <span>{source ? "引用该节点生成" : "新建节点"}</span>
        {menuKinds.map((kind) => {
          const Icon = kinds[kind].icon;
          return <button role="menuitem" key={kind} disabled={busy} onClick={() => spawn(kind, nodeMenu.spawnWorld, source)}>
            <Icon size={17}/>{kinds[kind].label}{source ? "生成" : ""}
          </button>;
        })}
        {!menuKinds.length && <span>当前节点可用于成片</span>}
      </div>}
      <div className={styles.bottom} data-canvas-ui="true">
        <button title="缩小" onClick={() => setZoom(Math.max(0.25, zoom - 0.1))}><Minus size={15}/></button>
        <span>{Math.round(zoom * 100)}%</span>
        <button title="放大" onClick={() => setZoom(Math.min(1.6, zoom + 0.1))}><Plus size={15}/></button>
        <button title="适应画布" onClick={() => fit()}><Focus size={16}/></button>
        <span>{graphNodes.length} 节点 · {graphEdges.length} 连线</span>
        <button aria-label="清空画布" disabled={busy || !graphNodes.length} onClick={() => setClearOpen(!clearOpen)}><Trash2 size={15}/></button>
        {clearOpen && <div className={styles.confirm}>
          <span>清空节点和当前版本镜头？</span>
          <button onClick={() => setClearOpen(false)}>取消</button>
          <button onClick={handleClearCanvas}>确认清空</button>
        </div>}
      </div>
      <form className={styles.agent} data-canvas-ui="true" onSubmit={(event) => {
        event.preventDefault();
        void runAgent();
      }}>
        <textarea aria-label="Agent 需求" placeholder="告诉 Agent 你想做什么，自动编排节点…" rows={2}
          disabled={busy} value={directorInput} onChange={(event) => setDirectorInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void runAgent();
            }
          }}/>
        <Select aria-label="导演模型" variant="borderless" options={choices.script} value={agentModel} disabled={busy}
          placeholder="选择模型" onChange={setScriptModel}/>
        <button className={styles.go} aria-label="Agent 编排" type="submit" disabled={busy || !directorInput.trim() || !agentModel}>
          {runningStep === "agent" ? "…" : <ArrowUp size={18}/>}
        </button>
      </form>
      {assetsOpen && <CanvasLibrary detail={detail} nodes={graphNodes} onClose={() => setAssetsOpen(false)}
        onPick={placeMedia} onDrag={(place) => {
          mediaDrag.current = place;
          setDropTarget(undefined);
        }}/>}
    </div>
  </div>;
}
