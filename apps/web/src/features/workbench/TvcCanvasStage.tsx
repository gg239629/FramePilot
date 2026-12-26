import { modelSpecSummary } from "@ecomgen/ecom-skill";
import { App, Button, Input, Modal, Select, Tooltip } from "antd";
import {
  ArrowRight,
  CheckCircle2,
  Film,
  Focus,
  GripVertical,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Link2,
  Mic,
  Minus,
  Package,
  Play,
  Plus,
  RefreshCw,
  ScanFace,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Type,
  Unlink,
  UserPlus,
  UserRound,
  WandSparkles,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { Link } from "react-router";

import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { useModels, type EcomModel } from "../../api/hooks/useModels";
import { useProviders } from "../../api/hooks/useProviders";
import { assetPreviewUrl } from "../../lib/assetUrl";
import { CanvasMaterial } from "./CanvasMaterial";
import { canConnect, expandScript, inputsFor, isImageNode } from "./canvasGraph";
import { canvasModels, videoSource, useCanvasRunner } from "./canvasRunner";
import { ModelDesigner } from "../models/ModelDesigner";
import {
  AUDIO_MODEL_PRESETS,
  CAMERA_STYLES,
  TVC_ASPECT_RATIOS,
  TVC_DURATIONS,
  TVC_PLATFORMS,
  TVC_TEMPLATE_PRESETS,
  addNodeToTapNowCanvas,
  aiFixComplianceIssues,
  aiSmartCastFromModels,
  autoLayoutTapNowNodes,
  characterFromEcomModel,
  checkTvcCompliance,
  resolveCharacterPortrait,
  resolveFrameUrl,
  shotLabel,
  totalTvcDuration,
  type MaterialRole,
  type CameraStyle,
  type CanvasPoint,
  type ProjectTvcState,
  type TvcAspectRatio,
  type TvcCanvasEdge,
  type TvcDuration,
  type TvcGraphNode,
  type TvcNodeKind,
  type TvcPlatform,
  type TvcShot,
  type TvcVersion,
} from "./tvcStore";
import styles from "./tvcCanvas.module.css";
import sharedStyles from "./tvcWorkbench.module.css";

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
}

const NODE_W = 266;

function nodeHeight(kind: TvcNodeKind): number {
  switch (kind) {
    case "material":
    case "text2img":
    case "img2vid":
      return 184;
    case "cast":
    case "product":
      return 160;
    case "output":
      return 176;
    default:
      return 146;
  }
}

function nodeKindBadge(kind: TvcNodeKind): { label: string; tone: "t2i" | "i2v" | "accent" } {
  switch (kind) {
    case "material":
      return { label: "素材", tone: "t2i" };
    case "text2img":
      return { label: "文生图", tone: "t2i" };
    case "img2vid":
      return { label: "图生视频", tone: "i2v" };
    case "prompt":
      return { label: "剧本词", tone: "accent" };
    case "cast":
      return { label: "模特库", tone: "accent" };
    case "product":
      return { label: "商品参考", tone: "accent" };
    case "audio":
      return { label: "配音配乐", tone: "accent" };
    case "output":
      return { label: "成片输出", tone: "accent" };
  }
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
}: TvcCanvasStageProps) {
  const { notification } = App.useApp();
  const modelsQuery = useModels();
  const providersQuery = useProviders();
  const models = modelsQuery.data?.items ?? [];
  const providers = providersQuery.data?.items ?? [];

  const activeVersion =
    state.versions.find((v) => v.id === state.activeVersionId) ?? state.versions[0]!;
  const graphNodes = state.graphNodes ?? [];
  const graphEdges = state.graphEdges ?? [];
  const shots = activeVersion.shots;

  const [directorInput, setDirectorInput] = useState(state.brief.directorPrompt);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [nodeAiInput, setNodeAiInput] = useState("");

  const [zoom, setZoom] = useState(0.92);
  const [pan, setPan] = useState({ x: 24, y: 12 });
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

  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const [creatingModel, setCreatingModel] = useState(false);

  const stateRef = useRef(state);
  stateRef.current = state;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  const { run, running: runningStep, commit } = useCanvasRunner(detail, state, onChange);

  const choices = canvasModels(providers, detail);
  const imageModelSelectOptions = choices.image;
  const videoModelSelectOptions = choices.video;
  const [scriptModel, setScriptModel] = useState("");
  useEffect(() => () => dragCleanupRef.current?.(), []);
  useEffect(() => setDirectorInput(state.brief.directorPrompt), [state.brief.directorPrompt]);

  const audioModelSelectOptions = useMemo(
    () => AUDIO_MODEL_PRESETS.map((m) => ({ value: m, label: m })),
    [],
  );


  const complianceIssues = useMemo(
    () => checkTvcCompliance(activeVersion, detail),
    [activeVersion, detail],
  );
  const blockingIssues = complianceIssues.filter((item) => item.severity === "error");
  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return models;
    return models.filter((m) => `${m.name} ${modelSpecSummary(m.spec)}`.toLowerCase().includes(q));
  }, [models, modelSearch]);

  const commitState = useCallback(
    (next: ProjectTvcState) => {
      stateRef.current = next;
      commit(next);
    },
    [commit],
  );

  const patchActiveVersion = useCallback(
    (updater: (version: TvcVersion) => TvcVersion) => {
      const latest = stateRef.current;
      commitState({
        ...latest,
        versions: latest.versions.map((v) =>
          v.id === latest.activeVersionId
            ? { ...updater(v), updatedAt: new Date().toISOString() }
            : v,
        ),
      });
    },
    [commitState],
  );

  const patchNode = useCallback(
    (nodeId: string, updater: (node: TvcGraphNode) => TvcGraphNode) => {
      const latest = stateRef.current;
      commitState({
        ...latest,
        graphNodes: latest.graphNodes.map((n) => (n.id === nodeId ? updater(n) : n)),
      });
    },
    [commitState],
  );

  const patchShotAndLinkedNode = useCallback(
    (
      shotId: string,
      shotUpdater: (shot: TvcShot) => TvcShot,
      nodePatch?: (node: TvcGraphNode) => TvcGraphNode,
    ) => {
      const latest = stateRef.current;
      commitState({
        ...latest,
        graphNodes: nodePatch
          ? latest.graphNodes.map((n) => (n.shotId === shotId ? nodePatch(n) : n))
          : latest.graphNodes,
        versions: latest.versions.map((v) =>
          v.id === latest.activeVersionId
            ? {
                ...v,
                shots: v.shots.map((s) => (s.id === shotId ? shotUpdater(s) : s)),
                updatedAt: new Date().toISOString(),
              }
            : v,
        ),
      });
    },
    [commitState],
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
        notification.warning({ title: "无法连接", description: "请检查是否形成循环、类型不兼容或视频已有首帧。" });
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

      commitState({
        ...latest,
        graphNodes: remainingNodes,
        graphEdges: remainingEdges,
        versions: shouldDropShot
          ? latest.versions.map((v) =>
              v.id === latest.activeVersionId
                ? {
                    ...v,
                    shots: v.shots.filter((s) => s.id !== target?.shotId),
                    updatedAt: new Date().toISOString(),
                  }
                : v,
            )
          : latest.versions,
      });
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
        currentX: Math.max(16, Math.round(active.originX + dx)),
        currentY: Math.max(16, Math.round(active.originY + dy)),
        moved: active.moved || Math.hypot(dx, dy) > 3,
      };
      dragRef.current = next;
      setDragState(next);
    };
    const handleUp = () => {
      cleanup();
      const finished = dragRef.current;
      dragRef.current = null;
      setDragState(null);
      if (finished && finished.moved) {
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
      if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null;
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
  }, [commitState]);

  /** 端口拖出连线：松手命中任意目标输入端口或目标节点时自动建立连接。 */
  useEffect(() => {
    if (!wireDraft) return;
    const handleMove = (event: PointerEvent) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return;
      const curX = (event.clientX - rect.left - panRef.current.x) / (zoomRef.current || 1);
      const curY = (event.clientY - rect.top - panRef.current.y) / (zoomRef.current || 1);
      setWireDraft((prev) => (prev ? { ...prev, curX, curY } : null));
    };
    const handleUp = (event: PointerEvent) => {
      const target = document.elementFromPoint?.(event.clientX, event.clientY) as HTMLElement | null;
      const portEl = target?.closest?.("[data-port-dir='in'][data-port-node]") as HTMLElement | null;
      const nodeEl = target?.closest?.("[data-node-id]") as HTMLElement | null;
      const toNodeId = portEl?.dataset.portNode || nodeEl?.dataset.nodeId;
      if (toNodeId && toNodeId !== wireDraft.fromNodeId) {
        addEdge(wireDraft.fromNodeId, toNodeId);
        setPendingWireFrom(null);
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
        setPendingWireFrom(null);
        setNodeMenu((prev) => ({ ...prev, open: false }));
        setSelectedNodeId(null);
      }
      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        selectedNodeId &&
        !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
      ) {
        deleteNode(selectedNodeId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedNodeId, deleteNode, runningStep]);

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
      const h = nodeHeight(node.kind);
      rects.set(node.id, { x: pos.x, y: pos.y, w: NODE_W, h });
      maxX = Math.max(maxX, pos.x + NODE_W + 160);
      maxY = Math.max(maxY, pos.y + h + 160);
    }

    return { rects, worldWidth: maxX, worldHeight: maxY };
  }, [graphNodes, dragState]);

  const spawnPositionForNewNode = (kind: TvcNodeKind): CanvasPoint => {
    if (nodeMenu.spawnWorld) return nodeMenu.spawnWorld;
    const count = graphNodes.length;
    if (count === 0) {
      return { x: 120, y: 120 };
    }
    const baseColX: Record<TvcNodeKind, number> = {
      material: 80,
      prompt: 80,
      cast: 80,
      product: 80,
      text2img: 380,
      img2vid: 700,
      audio: 700,
      output: 1020,
    };
    const sameKind = graphNodes.filter((n) => n.kind === kind).length;
    const bottom = graphNodes.reduce((max, node) => Math.max(max, node.y + 220), 0);
    return {
      x: baseColX[kind] + (sameKind % 2) * 28,
      y: bottom,
    };
  };

  const handleSpawnNode = (kind: TvcNodeKind, overridePos?: CanvasPoint, linkFrom?: string, materialRole?: MaterialRole) => {
    const pos = overridePos ?? spawnPositionForNewNode(kind);
    const { nextState, createdNode } = addNodeToTapNowCanvas(
      stateRef.current,
      detail,
      kind,
      pos,
      linkFrom,
      materialRole,
    );
    commitState(nextState);
    setSelectedNodeId(createdNode.id);
    const viewport = viewportRef.current;
    if (viewport && (pos.x * zoom + pan.x + NODE_W * zoom > viewport.clientWidth - 340 ||
        pos.y * zoom + pan.y > viewport.clientHeight - 220)) {
      setPan({ x: Math.max(84, viewport.clientWidth - 680) - pos.x * zoom, y: 100 - pos.y * zoom });
    }
    setNodeMenu((prev) => ({ ...prev, open: false, spawnWorld: undefined }));
  };

  /** TapNow 快捷下游接链：从当前节点右侧一键派生下一节点并自动连线。 */
  const handleQuickChainNext = (source: TvcGraphNode) => {
    const rect = layout.rects.get(source.id);
    const nextX = (rect?.x ?? source.x) + NODE_W + 76;
    const nextY = rect?.y ?? source.y;

    if (source.kind === "material") {
      handleSpawnNode("prompt", { x: nextX, y: nextY }, source.id);
      return;
    }
    if (source.kind === "text2img") {
      handleSpawnNode("img2vid", { x: nextX, y: nextY }, source.id);
      return;
    }
    if (source.kind === "img2vid" || source.kind === "audio") {
      const existingOutput = graphNodes.find((n) => n.kind === "output");
      if (existingOutput) {
        addEdge(source.id, existingOutput.id);
      } else {
        handleSpawnNode("output", { x: nextX, y: nextY }, source.id);
      }
      return;
    }
    handleSpawnNode("text2img", { x: nextX, y: nextY }, source.id);
  };

  const showExpandedGraph = (node: TvcGraphNode) => {
    setZoom(0.62);
    setPan({ x: 48 - node.x * 0.62, y: 150 - node.y * 0.62 });
    setSelectedNodeId(null);
  };

  const generateScript = (node: TvcGraphNode, templateId?: string) => {
    if (runningStep) return;
    const template = TVC_TEMPLATE_PRESETS.find((item) => item.id === templateId);
    const latest = stateRef.current;
    const brief = template ? { ...latest.brief, templateId,
      targetDurationSec: template.durationSec, aspectRatio: template.aspectRatio, style: template.style } : latest.brief;
    commitState({ ...latest, brief, graphNodes: latest.graphNodes.map((item) => item.id === node.id ? node : item) });
    setSelectedNodeId(node.id);
    void run("script", node, choices.scriptKey(node.model), undefined, undefined, Boolean(template)).then((ok) => {
      if (ok && template) showExpandedGraph(node);
    });
  };

  const runFullAiPipeline = (templateId?: string, overridePrompt?: string) => {
    const prompt = (overridePrompt ?? directorInput).trim();
    if (!prompt) {
      notification.warning({ title: "请先输入创意描述" });
      return;
    }
    const { nextState, createdNode } = addNodeToTapNowCanvas(state, detail, "prompt", spawnPositionForNewNode("prompt"));
    commitState(nextState);
    generateScript({ ...createdNode, prompt, model: scriptModel || createdNode.model }, templateId);
  };

  const runSingleNode = (node: TvcGraphNode) => {
    if (node.kind === "prompt") {
      generateScript(node);
      return;
    }
    if (node.kind === "material") {
      void run("image", node, choices.imageKey(node.model));
      return;
    }
    const shot = shots.find((s) => s.id === node.shotId);
    if (!shot || shot.locked) return;
    if (node.kind === "text2img") {
      void run("image", node, choices.imageKey(shot.frame.imageModel ?? ""), shot);
    } else if (node.kind === "img2vid") {
      void run("video", node, choices.videoKey(shot.videoModel), shot, videoSource(state, detail, shot));
    }
  };

  const handleSmartCast = () => {
    if (models.length === 0) {
      notification.info({ title: "模特库暂无模特，可现场新建一位" });
      setModelPickerOpen(true);
      return;
    }
    const cast = aiSmartCastFromModels(models, state.characters, state.brief);
    commitState({
      ...state,
      characters: cast,
      graphNodes: state.graphNodes.map((n) => (n.kind === "cast" ? { ...n, status: "READY" } : n)),
    });
    notification.success({ title: `AI 已匹配演员「${cast[0]?.modelName || cast[0]?.name}」` });
  };

  const handleAutoLayout = () => {
    commitState({
      ...state,
      graphNodes: autoLayoutTapNowNodes(graphNodes),
    });
    setZoom(0.88);
    setPan({ x: 46, y: 12 });
    notification.success({ title: "已整理画布布局" });
  };

  const handleClearCanvas = () => {
    if (runningStep) return;
    setSelectedNodeId(null);
    setPendingWireFrom(null);
    commitState({
      ...state,
      graphNodes: [],
      graphEdges: [],
      versions: state.versions.map((v) =>
        v.id === activeVersion.id
          ? { ...v, shots: [], updatedAt: new Date().toISOString() }
          : v,
      ),
    });
    notification.info({ title: "已清空画布，回到空白创作状态" });
  };

  const handleNodeAiCommand = (node: TvcGraphNode, instruction: string) => {
    const note = instruction.trim();
    if (!note) return;
    const prompt = node.prompt + "\n" + note;
    if (node.kind === "text2img" && node.shotId) {
      patchShotAndLinkedNode(node.shotId, (shot) => ({ ...shot, frame: { ...shot.frame, prompt } }),
        (item) => item.id === node.id ? { ...item, prompt, status: "IDLE" } : item);
    } else {
      patchNode(node.id, (item) => ({ ...item, prompt, status: "IDLE" }));
    }
    setNodeAiInput("");
  };

  const handleAiFixCompliance = () => {
    const { version, fixedCount } = aiFixComplianceIssues(activeVersion, detail);
    patchActiveVersion(() => version);
    notification.success({
      title: fixedCount > 0 ? `AI 已自动合规改写 ${fixedCount} 处表述` : "当前无违规表述",
    });
  };

  const startDragNode = (event: ReactPointerEvent<HTMLElement>, nodeId: string) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest("button, input, textarea, select, a, .ant-select, [data-port='true']")) {
      return;
    }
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
    setWireDraft({ fromNodeId, startX, startY, curX: startX + 24, curY: startY });
  };

  const handleOutputPortClick = (
    event: ReactMouseEvent<HTMLButtonElement>,
    fromNodeId: string,
  ) => {
    event.stopPropagation();
    setPendingWireFrom((prev) => (prev === fromNodeId ? null : fromNodeId));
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

  const openMenuAtClientPoint = (clientX: number, clientY: number) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const localX = Math.max(64, Math.min(rect.width - 280, clientX - rect.left));
    const localY = Math.max(16, Math.min(rect.height - 340, clientY - rect.top));
    const worldX = Math.max(24, Math.round((clientX - rect.left - pan.x) / zoom));
    const worldY = Math.max(24, Math.round((clientY - rect.top - pan.y) / zoom));
    setNodeMenu({
      open: true,
      screenX: localX,
      screenY: localY,
      spawnWorld: { x: worldX, y: worldY },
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
    if ((event.target as HTMLElement).closest(".ant-select-dropdown, [data-canvas-ui]")) return;
    const delta = event.deltaY < 0 ? 0.06 : -0.06;
    setZoom((z) => Math.min(1.4, Math.max(0.45, Number((z + delta).toFixed(2)))));
  };

  const onCanvasContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-node='true'], [data-canvas-ui='true']")) return;
    event.preventDefault();
    openMenuAtClientPoint(event.clientX, event.clientY);
  };

  const onCanvasDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-node='true'], [data-canvas-ui='true']")) return;
    openMenuAtClientPoint(event.clientX, event.clientY);
  };

  const selectedNode = selectedNodeId
    ? graphNodes.find((n) => n.id === selectedNodeId) ?? null
    : null;
  const scriptInput = selectedNode && inputsFor(state, selectedNode.id).find((node) => node.kind === "prompt" && node.script);
  const selectedShot = selectedNode?.shotId
    ? shots.find((s) => s.id === selectedNode.shotId)
    : undefined;
  const selectedShotIndex = selectedNode?.shotId
    ? shots.findIndex((s) => s.id === selectedNode.shotId)
    : -1;
  const relatedEdges = selectedNode
    ? graphEdges.filter(
        (e) => e.fromNodeId === selectedNode.id || e.toNodeId === selectedNode.id,
      )
    : [];

  const nodeTitleMap = useMemo(
    () => new Map(graphNodes.map((n) => [n.id, n.title])),
    [graphNodes],
  );
  const shotMap = useMemo(() => new Map(shots.map((s) => [s.id, s])), [shots]);
  const productThumb = detail.assets.find((a) => a.mimeType.startsWith("image/"));
  const readyCount = shots.filter((s) => s.videoUrl).length;
  const totalSec = totalTvcDuration(shots);

  return (
    <div className={styles.shell}>
      <div
        ref={viewportRef}
        className={styles.canvasViewport}
        data-busy={Boolean(runningStep)}
        data-panning={panning}
        data-connecting={Boolean(wireDraft || pendingWireFrom)}
        aria-label="视频生成节点画布"
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onCanvasPointerMove}
        onPointerUp={onCanvasPointerUp}
        onWheel={onCanvasWheel}
        onContextMenu={onCanvasContextMenu}
        onDoubleClick={onCanvasDoubleClick}
      >
        {/* 左侧 TapNow 悬浮竖排工具坞 */}
        <div className={styles.leftDock} data-canvas-ui="true" aria-label="节点工具栏">
          <Tooltip title="新增节点（或双击/右键空白处）" placement="right">
            <button
              type="button"
              className={styles.dockBtn}
              data-primary="true"
              aria-label="新增节点"
              onClick={() =>
                setNodeMenu((prev) => ({
                  open: !prev.open,
                  screenX: 62,
                  screenY: 88,
                  spawnWorld: undefined,
                }))
              }
            >
              <Plus size={16} />
            </button>
          </Tooltip>
          <div className={styles.dockDivider} />
          <Tooltip title="添加文生图节点" placement="right">
            <button
              type="button"
              className={styles.dockBtn}
              aria-label="快捷添加文生图"
              onClick={() => handleSpawnNode("text2img")}
            >
              <ImageIcon size={15} color="#c4b5fd" />
            </button>
          </Tooltip>
          <Tooltip title="添加图生视频节点" placement="right">
            <button
              type="button"
              className={styles.dockBtn}
              aria-label="快捷添加图生视频"
              onClick={() => handleSpawnNode("img2vid")}
            >
              <Film size={15} color="#6ee7b7" />
            </button>
          </Tooltip>
          <Tooltip title="添加剧本 / 提示词节点" placement="right">
            <button
              type="button"
              className={styles.dockBtn}
              aria-label="快捷添加提示词"
              onClick={() => handleSpawnNode("prompt")}
            >
              <Type size={15} />
            </button>
          </Tooltip>
          <Tooltip title="添加演员（模特库）节点" placement="right">
            <button
              type="button"
              className={styles.dockBtn}
              aria-label="快捷添加演员"
              onClick={() => handleSpawnNode("material", undefined, undefined, "actor")}
            >
              <UserRound size={15} color="#7dd3fc" />
            </button>
          </Tooltip>
          <Tooltip title="添加商品参考图节点" placement="right">
            <button
              type="button"
              className={styles.dockBtn}
              aria-label="快捷添加商品参考"
              onClick={() => handleSpawnNode("material", undefined, undefined, "product")}
            >
              <Package size={15} color="#7dd3fc" />
            </button>
          </Tooltip>
          <Tooltip title="添加配音 / 配乐节点" placement="right">
            <button
              type="button"
              className={styles.dockBtn}
              aria-label="快捷添加配音"
              onClick={() => handleSpawnNode("audio")}
            >
              <Mic size={15} color="#fcd34d" />
            </button>
          </Tooltip>
          <Tooltip title="添加成片合成节点" placement="right">
            <button
              type="button"
              className={styles.dockBtn}
              aria-label="快捷添加成片合成"
              onClick={() => handleSpawnNode("output")}
            >
              <Layers size={15} />
            </button>
          </Tooltip>
          <div className={styles.dockDivider} />
          <Tooltip title="整理布局" placement="right">
            <button
              type="button"
              className={styles.dockBtn}
              aria-label="整理布局"
              onClick={handleAutoLayout}
            >
              <LayoutGrid size={15} />
            </button>
          </Tooltip>
          {graphNodes.length > 0 ? (
            <Tooltip title="清空画布" placement="right">
              <button
                type="button"
                className={styles.dockBtn}
                data-danger="true"
                aria-label="清空画布"
                onClick={handleClearCanvas}
              >
                <Trash2 size={15} />
              </button>
            </Tooltip>
          ) : null}
        </div>

        {/* 右上角极简状态与下一步跳转 */}
        <div
          className={styles.topRightBar}
          data-canvas-ui="true"
          data-shifted={Boolean(selectedNode)}
        >
          <span className={sharedStyles.pill}>
            {runningStep ? "生成中…" : shots.length > 0 ? `${shots.length} 镜头 · ${totalSec}s` : "空白画布"}
          </span>
          {shots.length > 0 ? (
            <>
              <Button size="small" onClick={onOpenShots}>
                镜头与画面
              </Button>
              <Button
                size="small"
                type="primary"
                icon={<ArrowRight size={13} />}
                onClick={onOpenSynthesis}
              >
                成片导出
              </Button>
            </>
          ) : null}
        </div>

        {runningStep && <div className={styles.runningNotice} role="status">正在生成，请留在当前页面</div>}
        {/* 连线提示条 */}
        {pendingWireFrom ? (
          <div className={styles.wireBanner} data-canvas-ui="true">
            <Link2 size={13} aria-hidden />
            <span>
              正在从「{nodeTitleMap.get(pendingWireFrom) ?? "节点"}」连线，点击目标节点左侧圆点
            </span>
            <Button size="small" type="text" onClick={() => setPendingWireFrom(null)}>
              取消
            </Button>
          </div>
        ) : null}

        {/* ComfyUI / TapNow 弹出新增节点菜单 */}
        {nodeMenu.open ? (
          <div
            className={styles.nodeMenu}
            data-canvas-ui="true"
            role="menu"
            aria-label="新增节点菜单"
            style={{ left: nodeMenu.screenX, top: nodeMenu.screenY }}
          >
            <div className={styles.nodeMenuGroup}>核心生成节点</div>
            <button type="button" role="menuitem" className={styles.nodeMenuItem} onClick={() => handleSpawnNode("material")}>
              <span className={styles.nodeMenuIcon}><ImageIcon size={13} /></span>
              <span className={styles.nodeMenuText}>
                <strong>图片素材</strong>
                <span>上传、选择已有图片或生成参考图</span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.nodeMenuItem}
              onClick={() => handleSpawnNode("text2img")}
            >
              <span className={styles.nodeMenuIcon} data-kind="text2img">
                <ImageIcon size={13} />
              </span>
              <span className={styles.nodeMenuText}>
                <strong>文生图节点</strong>
                <span>使用已配置的生图模型</span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.nodeMenuItem}
              onClick={() => handleSpawnNode("img2vid")}
            >
              <span className={styles.nodeMenuIcon} data-kind="img2vid">
                <Film size={13} />
              </span>
              <span className={styles.nodeMenuText}>
                <strong>图生视频节点</strong>
                <span>连接图片，选择已配置的方舟模型</span>
              </span>
            </button>

            <div className={styles.nodeMenuGroup}>剧本 · 演员 · 素材 · 输出</div>
            <button
              type="button"
              role="menuitem"
              className={styles.nodeMenuItem}
              onClick={() => handleSpawnNode("prompt")}
            >
              <span className={styles.nodeMenuIcon}>
                <Type size={13} />
              </span>
              <span className={styles.nodeMenuText}>
                <strong>剧本 / 提示词</strong>
                <span>输入剧情或画面描述，连线驱动文生图</span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.nodeMenuItem}
              onClick={() => handleSpawnNode("material", undefined, undefined, "actor")}
            >
              <span className={styles.nodeMenuIcon} data-kind="cast">
                <UserRound size={13} />
              </span>
              <span className={styles.nodeMenuText}>
                <strong>演员（模特库）</strong>
                <span>生成定妆照或选择模特库照片</span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.nodeMenuItem}
              onClick={() => handleSpawnNode("material", undefined, undefined, "product")}
            >
              <span className={styles.nodeMenuIcon} data-kind="product">
                <Package size={13} />
              </span>
              <span className={styles.nodeMenuText}>
                <strong>商品参考图</strong>
                <span>选择项目商品图、上传或生成素材</span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.nodeMenuItem}
              onClick={() => handleSpawnNode("audio")}
            >
              <span className={styles.nodeMenuIcon} data-kind="audio">
                <Mic size={13} />
              </span>
              <span className={styles.nodeMenuText}>
                <strong>配音 / 配乐</strong>
                <span>可选 CosyVoice / Fish Audio / Suno</span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.nodeMenuItem}
              onClick={() => handleSpawnNode("output")}
            >
              <span className={styles.nodeMenuIcon}>
                <Layers size={13} />
              </span>
              <span className={styles.nodeMenuText}>
                <strong>成片合成</strong>
                <span>串联视频镜头与音轨，预览并导出</span>
              </span>
            </button>
          </div>
        ) : null}

        {/* 新建项目默认纯空白引导（0 节点时显示） */}
        {graphNodes.length === 0 ? (
          <div className={styles.emptyStage}>
            <div className={styles.emptyCard} data-canvas-ui="true">
              <span className={styles.emptyIcon} aria-hidden>
                <Sparkles size={19} />
              </span>
              <h2 className={styles.emptyTitle}>空白创作画布</h2>
              <p className={styles.emptySub}>
                任选节点开始创作，拖动端口连接上下游。点击节点可编辑提示词、选择模型或上传图片。
              </p>
              <div className={styles.emptyQuickRow}>
                <button type="button" className={styles.emptyQuickBtn}
                  onClick={() => handleSpawnNode("material", { x: 160, y: 150 }, undefined, "product")}>
                  <Package size={14} color="#7dd3fc" /> + 商品素材
                </button>
                <button type="button" className={styles.emptyQuickBtn}
                  onClick={() => handleSpawnNode("material", { x: 160, y: 150 })}>
                  <ImageIcon size={14} color="#7dd3fc" /> + 场景图片
                </button>
                <button
                  type="button"
                  className={styles.emptyQuickBtn}
                  onClick={() => handleSpawnNode("text2img", { x: 220, y: 150 })}
                >
                  <ImageIcon size={14} color="#c4b5fd" /> + 文生图
                </button>
                <button
                  type="button"
                  className={styles.emptyQuickBtn}
                  onClick={() => handleSpawnNode("img2vid", { x: 220, y: 150 })}
                >
                  <Film size={14} color="#6ee7b7" /> + 图生视频
                </button>
                <button
                  type="button"
                  className={styles.emptyQuickBtn}
                  onClick={() => handleSpawnNode("prompt", { x: 160, y: 150 })}
                >
                  <Type size={14} color="var(--accent)" /> + 剧本 / 提示词
                </button>
                <button
                  type="button"
                  className={styles.emptyQuickBtn}
                  onClick={() => handleSpawnNode("material", { x: 160, y: 150 }, undefined, "actor")}
                >
                  <UserRound size={14} color="#7dd3fc" /> + 人物形象
                </button>
              </div>
              <div className={styles.emptyTemplateRow}>
                <span>从模板开始</span>
                {TVC_TEMPLATE_PRESETS.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className={styles.templateChip}
                    onClick={() => runFullAiPipeline(tpl.id, tpl.directorPrompt)}
                  >
                    <WandSparkles size={11} />
                    {tpl.name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {/* 无限画布世界层：SVG 贝塞尔连线 + 全部自由拖拽节点 */}
        <div
          className={styles.canvasWorld}
          style={{
            width: layout.worldWidth,
            height: layout.worldHeight,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }}
        >
          <svg className={styles.edgesSvg} width={layout.worldWidth} height={layout.worldHeight}>
            {graphEdges.map((edge) => {
              const fromRect = layout.rects.get(edge.fromNodeId);
              const toRect = layout.rects.get(edge.toNodeId);
              if (!fromRect || !toRect) return null;
              const d = bezier(
                fromRect.x + fromRect.w,
                fromRect.y + fromRect.h / 2,
                toRect.x,
                toRect.y + toRect.h / 2,
              );
              const isActive =
                selectedNodeId === edge.fromNodeId || selectedNodeId === edge.toNodeId;
              const isFlowing =
                runningStep === edge.fromNodeId ||
                runningStep === edge.toNodeId;

              return (
                <g key={edge.id}>
                  <path
                    d={d}
                    className={
                      isFlowing
                        ? styles.edgeFlow
                        : isActive
                          ? styles.edgeActive
                          : styles.edgeBase
                    }
                  />
                  <path
                    d={d}
                    className={styles.edgeHit}
                    onClick={(event) => {
                      event.stopPropagation();
                      removeEdge(edge.id);
                      notification.info({ title: "已断开节点连线" });
                    }}
                  >
                    <title>点击断开连线</title>
                  </path>
                </g>
              );
            })}
            {wireDraft ? (
              <path
                d={bezier(wireDraft.startX, wireDraft.startY, wireDraft.curX, wireDraft.curY)}
                className={styles.edgeDraft}
              />
            ) : null}
          </svg>

          {graphNodes.map((node) => {
            const rect = layout.rects.get(node.id)!;
            const badge = nodeKindBadge(node.kind);
            const linkedShot = node.shotId ? shotMap.get(node.shotId) : undefined;
            const isSelected = selectedNodeId === node.id;
            const isReady =
              node.kind === "img2vid"
                ? linkedShot
                  ? Boolean(linkedShot.videoUrl)
                  : node.status === "READY"
                : node.status === "READY";
            const framePreviewUrl =
              node.kind === "text2img"
                ? (linkedShot
                    ? resolveFrameUrl(linkedShot.frame, detail, state.characters, models)
                    : undefined) ?? node.previewUrl
                : node.kind === "product"
                  ? node.previewUrl ?? (productThumb ? assetPreviewUrl(productThumb) : undefined)
                  : undefined;

            return (
              <article
                key={node.id}
                data-node="true"
                data-node-id={node.id}
                data-category={node.kind}
                className={styles.node}
                data-selected={isSelected}
                data-dragging={dragState?.nodeId === node.id && dragState.moved}
                data-running={runningStep === node.id}
                style={{ left: rect.x, top: rect.y, width: rect.w, minHeight: rect.h }}
                onPointerDown={(e) => startDragNode(e, node.id)}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedNodeId(node.id);
                }}
              >
                {node.kind !== "cast" && node.kind !== "product" ? (
                  <button
                    type="button"
                    data-port="true"
                    data-port-dir="in"
                    data-port-node={node.id}
                    data-ptype={node.kind}
                    className={styles.portIn}
                    aria-label={`连接到${node.title}`}
                    onClick={(e) => handleInputPortClick(e, node.id)}
                  />
                ) : null}

                <div className={styles.nodeHead}>
                  <span className={styles.nodeTitle}>
                    <GripVertical size={12} className={styles.dragGrip} aria-hidden />
                    {node.kind === "text2img" || node.kind === "material" ? (
                      <ImageIcon size={12} color="#c4b5fd" aria-hidden />
                    ) : node.kind === "img2vid" ? (
                      <Film size={12} color="#6ee7b7" aria-hidden />
                    ) : node.kind === "cast" ? (
                      <UserRound size={12} color="#7dd3fc" aria-hidden />
                    ) : node.kind === "product" ? (
                      <Package size={12} color="#7dd3fc" aria-hidden />
                    ) : node.kind === "audio" ? (
                      <Mic size={12} color="#fcd34d" aria-hidden />
                    ) : node.kind === "output" ? (
                      <Layers size={12} color="var(--accent)" aria-hidden />
                    ) : (
                      <Type size={12} color="var(--accent)" aria-hidden />
                    )}
                    {node.title}
                  </span>
                  <div className={styles.nodeHeadRight}>
                    <span
                      className={styles.nodeBadge}
                      data-tone={isReady && node.kind === "img2vid" ? "success" : badge.tone}
                    >
                      {isReady && node.kind === "img2vid" ? "已完成" : badge.label}
                    </span>
                    <button
                      type="button"
                      className={styles.nodeIconBtn}
                      aria-label={`删除节点 ${node.title}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        deleteNode(node.id);
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>

                {/* 文生图节点：内联模型选择 + 单帧预览 */}
                {node.kind === "text2img" || node.kind === "material" ? (
                  <>
                    <div
                      className={styles.nodeModelRow}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className={styles.nodeModelTag}>{node.kind === "material" ? "生图模型" : "文生图"}</span>
                      <Select
                        size="small"
                        className={styles.nodeModelSelect}
                        aria-label={`${node.title} 文生图模型`}
                        value={choices.imageKey(linkedShot?.frame.imageModel || node.model)}
                        options={imageModelSelectOptions}
                        placeholder="配置生图模型"
                        onChange={(imageModel) => {
                          if (node.shotId) {
                            patchShotAndLinkedNode(
                              node.shotId,
                              (shot) => ({ ...shot, frame: { ...shot.frame, imageModel } }),
                              (n) => (n.id === node.id ? { ...n, model: imageModel } : n),
                            );
                          } else {
                            patchNode(node.id, (n) => ({ ...n, model: imageModel }));
                          }
                        }}
                      />
                    </div>
                    <div className={styles.kfSingle}>
                      {framePreviewUrl || node.previewUrl ? (
                        <img src={framePreviewUrl || node.previewUrl} alt={node.title} />
                      ) : (
                        <span>{(linkedShot?.visualDesc || node.prompt).slice(0, 26) || "点击生成画面"}</span>
                      )}
                    </div>
                  </>
                ) : null}

                {/* 图生视频节点：内联模型选择 + 进度条 */}
                {node.kind === "img2vid" ? (
                  <>
                    <div
                      className={styles.nodeModelRow}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className={styles.nodeModelTag}>图生视频</span>
                      <Select<string>
                        size="small"
                        className={styles.nodeModelSelect}
                        aria-label={`${node.title} 图生视频模型`}
                        value={choices.videoKey(linkedShot?.videoModel ?? node.model)}
                        options={videoModelSelectOptions}
                        placeholder="配置视频模型"
                        notFoundContent="设置 → 添加方舟视频模型"
                        onChange={(videoModel) => {
                          if (node.shotId) {
                            patchShotAndLinkedNode(
                              node.shotId,
                              (shot) => ({ ...shot, videoModel }),
                              (n) => (n.id === node.id ? { ...n, model: videoModel } : n),
                            );
                          } else {
                            patchNode(node.id, (n) => ({ ...n, model: videoModel }));
                          }
                        }}
                      />
                    </div>
                    <p className={styles.nodeBodyText}>
                      {node.prompt}
                    </p>
                    {linkedShot?.videoUrl && <video src={linkedShot.videoUrl} muted playsInline preload="metadata" style={{ width: "100%", height: 72, objectFit: "contain" }} />}
                    <div className={styles.miniProgress}>
                      <div
                        className={styles.miniProgressFill}
                        data-done={isReady}
                        style={{
                          width: `${isReady ? 100 : linkedShot?.videoProgress ?? node.progress ?? 0}%`,
                        }}
                      />
                    </div>
                  </>
                ) : null}

                {/* 配音 / 配乐节点：内联音频模型选择 */}
                {node.kind === "audio" ? (
                  <>
                    <div
                      className={styles.nodeModelRow}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className={styles.nodeModelTag}>音频模型</span>
                      <Select
                        size="small"
                        className={styles.nodeModelSelect}
                        aria-label={`${node.title} 音频模型`}
                        value={node.model}
                        options={audioModelSelectOptions}
                        onChange={(model) => patchNode(node.id, (n) => ({ ...n, model }))}
                      />
                    </div>
                    <p className={styles.nodeBodyText}>{node.prompt}</p>
                  </>
                ) : null}

                {/* 演员（模特库）节点 */}
                {node.kind === "cast" ? (
                  <div className={styles.castStrip}>
                    <div className={styles.castAvatar}>
                      {state.characters[0] &&
                      resolveCharacterPortrait(state.characters[0], models) ? (
                        <img
                          src={resolveCharacterPortrait(state.characters[0], models)}
                          alt={state.characters[0].name}
                        />
                      ) : (
                        <UserRound size={16} aria-hidden />
                      )}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 12, fontWeight: 600 }}>
                        {state.characters[0]?.name || "主角"}
                      </div>
                      <p className={styles.nodeBodyText}>
                        {state.characters[0]?.modelName
                          ? `模特库 · ${state.characters[0].modelName}`
                          : "点击下方 AI 智能选角或换模特"}
                      </p>
                    </div>
                  </div>
                ) : null}

                {/* 商品参考图节点 */}
                {node.kind === "product" ? (
                  <div className={styles.castStrip}>
                    <div className={styles.castAvatar}>
                      {framePreviewUrl ? (
                        <img src={framePreviewUrl} alt={detail.name} />
                      ) : (
                        <Package size={16} aria-hidden />
                      )}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 12, fontWeight: 600 }}>{detail.name}</div>
                      <p className={styles.nodeBodyText}>
                        {(detail.verifiedFacts ?? []).slice(0, 2).join(" · ") ||
                          `${detail.assets.length} 张商品参考素材`}
                      </p>
                    </div>
                  </div>
                ) : null}

                {/* 剧本 / 提示词节点 */}
                {node.kind === "prompt" ? (
                    <>
                    <div className={styles.nodeModelRow} onPointerDown={(event) => event.stopPropagation()}>
                      <Select className={styles.nodeModelSelect} size="small" aria-label="剧本模型"
                        options={choices.script} value={choices.scriptKey(node.model)} placeholder="选择推理模型"
                        onChange={(model) => patchNode(node.id, (item) => ({ ...item, model }))} />
                    </div>
                    <p className={styles.nodeBodyText}>{node.script?.summary ?? node.prompt}</p>
                  </>

                ) : null}

                {/* 成片合成节点 */}
                {node.kind === "output" ? (
                  <>
                    <div className={styles.beatDots}>
                      <span className={styles.beatPill}>画面轨</span>
                      <span className={styles.beatPill}>配音字幕</span>
                      <span className={styles.beatPill}>音效配乐</span>
                    </div>
                    <Button
                      size="small"
                      type="primary"
                      icon={<ArrowRight size={12} />}
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpenSynthesis();
                      }}
                    >
                      预览与导出成片（{readyCount}/{shots.length}）
                    </Button>
                  </>
                ) : null}

                {/* 底部快捷动作与 TapNow 下游派生按钮 */}
                {node.kind !== "output" ? (
                  <div className={styles.nodeFooter}>
                    {node.kind === "cast" ? (
                      <>
                        <button
                          type="button"
                          className={styles.nodeActionBtn}
                          onClick={(event) => {
                            event.stopPropagation();
                            handleSmartCast();
                          }}
                        >
                          <Sparkles size={10} /> AI 智能选角
                        </button>
                        <div className={styles.nodeFooterActions}>
                          <button
                            type="button"
                            className={styles.nodeActionBtn}
                            onClick={(event) => {
                              event.stopPropagation();
                              setModelPickerOpen(true);
                            }}
                          >
                            换模特
                          </button>
                          <button
                            type="button"
                            className={styles.nodeActionBtn}
                            onClick={(event) => {
                              event.stopPropagation();
                              handleQuickChainNext(node);
                            }}
                          >
                            + 接文生图
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <span>
                          {node.kind === "img2vid"
                            ? `${linkedShot?.durationSec ?? node.durationSec ?? 5}s`
                            : node.kind === "text2img"
                              ? node.aspectRatio ?? state.brief.aspectRatio
                              : "可连线"}
                        </span>
                        <div className={styles.nodeFooterActions}>
                          {node.kind === "material" || node.kind === "text2img" ||
                          node.kind === "img2vid" ||
                          node.kind === "prompt" ? (
                            <button
                              type="button"
                              className={styles.nodeActionBtn}
                              aria-label={`运行${node.title}`}
                              disabled={Boolean(runningStep)}
                              onClick={(event) => {
                                event.stopPropagation();
                                runSingleNode(node);
                              }}
                            >
                              {node.kind === "text2img" ? (
                                <>
                                  <RefreshCw size={10} /> {isReady ? "重画" : "生成"}
                                </>
                              ) : (
                                <>
                                  <Play size={10} /> {isReady ? "重跑" : "生成"}
                                </>
                              )}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className={styles.nodeActionBtn}
                            onClick={(event) => {
                              event.stopPropagation();
                              handleQuickChainNext(node);
                            }}
                          >
                            {node.kind === "material" ? "+ 接剧本" : node.kind === "text2img"
                              ? "+ 接图生视频"
                              : node.kind === "img2vid" || node.kind === "audio"
                                ? "+ 接成片"
                                : "+ 接文生图"}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ) : null}

                {node.kind !== "output" ? (
                  <button
                    type="button"
                    data-port="true"
                    data-port-dir="out"
                    data-port-node={node.id}
                    data-ptype={node.kind}
                    data-active={pendingWireFrom === node.id}
                    className={styles.portOut}
                    aria-label={`从${node.title}拖出连线`}
                    title="拖拽或点击连线"
                    onPointerDown={(e) => handleOutputPortPointerDown(e, node.id)}
                    onClick={(e) => handleOutputPortClick(e, node.id)}
                  />
                ) : null}
              </article>
            );
          })}
        </div>

        {/* 左下角缩放与节点计数 */}
        <div
          className={styles.canvasControls}
          data-canvas-ui="true"
          role="group"
          aria-label="画布缩放控制"
        >
          <Button
            size="small"
            type="text"
            aria-label="缩小画布"
            icon={<Minus size={12} />}
            onClick={() => setZoom((z) => Math.max(0.45, Number((z - 0.1).toFixed(2))))}
          />
          <span>{Math.round(zoom * 100)}%</span>
          <Button
            size="small"
            type="text"
            aria-label="放大画布"
            icon={<Plus size={12} />}
            onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))}
          />
          <Tooltip title="复位视野">
            <Button
              size="small"
              type="text"
              aria-label="复位画布"
              icon={<Focus size={12} />}
              onClick={() => {
                setZoom(0.92);
                setPan({ x: 24, y: 12 });
              }}
            />
          </Tooltip>
          <span className={styles.canvasStats}>
            {graphNodes.length} 节点 · {graphEdges.length} 连线
          </span>
        </div>

        {/* TapNow 底部居中悬浮 AI 导演指令栏 */}
        <section
          className={styles.bottomAiDock}
          data-canvas-ui="true"
          aria-label="AI 导演指令栏"
        >
          <WandSparkles size={16} color="var(--accent)" aria-hidden />
          <input
            aria-label="AI 导演一句话指令"
            placeholder="输入创意，新建剧本节点"
            value={directorInput}
            onChange={(event) => setDirectorInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) runFullAiPipeline();
            }}
          />
          <Select size="small" aria-label="导演模型" showSearch optionFilterProp="label" style={{ width: 138 }}
            value={choices.scriptKey(scriptModel)} options={choices.script} placeholder="选择剧本模型" onChange={setScriptModel} />
          <Select<TvcPlatform>
            size="small"
            variant="borderless"
            aria-label="目标渠道"
            value={state.brief.platform}
            style={{ width: 84 }}
            options={TVC_PLATFORMS.map((v) => ({ value: v, label: v }))}
            onChange={(platform) =>
              commitState({ ...state, brief: { ...state.brief, platform } })
            }
          />
          <Select<TvcDuration>
            size="small"
            variant="borderless"
            aria-label="目标时长"
            value={state.brief.targetDurationSec}
            style={{ width: 62 }}
            options={TVC_DURATIONS.map((v) => ({ value: v, label: `${v}s` }))}
            onChange={(targetDurationSec) =>
              commitState({ ...state, brief: { ...state.brief, targetDurationSec } })
            }
          />
          <Select<TvcAspectRatio>
            size="small"
            variant="borderless"
            aria-label="成片画幅"
            value={state.brief.aspectRatio}
            style={{ width: 62 }}
            options={TVC_ASPECT_RATIOS.map((v) => ({ value: v, label: v }))}
            onChange={(aspectRatio) =>
              commitState({ ...state, brief: { ...state.brief, aspectRatio } })
            }
          />
          <Button
            size="small"
            type="primary"
            icon={<Sparkles size={13} />}
            loading={Boolean(runningStep)}
            onClick={() => runFullAiPipeline()}
          >
            新建剧本
          </Button>
        </section>

        {/* 仅选中节点时浮出的右侧节点属性面板 */}
        {selectedNode ? (
          <aside
            className={styles.inspectorDrawer}
            data-canvas-ui="true"
            aria-label="节点检视器"
          >
            <div className={styles.inspectorHead}>
              <h3 className={styles.inspectorTitle}>{selectedNode.title}</h3>
              <div className={styles.nodeHeadRight}>
                <span className={styles.nodeBadge} data-tone={nodeKindBadge(selectedNode.kind).tone}>
                  {nodeKindBadge(selectedNode.kind).label}
                </span>
                <button
                  type="button"
                  className={styles.nodeIconBtn}
                  aria-label="关闭检视器"
                  onClick={() => setSelectedNodeId(null)}
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            {selectedNode.kind !== "material" && selectedNode.kind !== "product" && selectedNode.kind !== "output" ? (
              <div className={styles.aiBox}>
                <span className={styles.aiBoxTitle}>
                  <Sparkles size={13} aria-hidden />
                  调整提示词
                </span>
                <Input.TextArea
                  rows={2}
                  size="small"
                  aria-label="节点 AI 改稿指令"
                  placeholder="补充画面风格、运镜或节奏"
                  value={nodeAiInput}
                  onChange={(event) => setNodeAiInput(event.target.value)}
                />
                <div className={styles.quickAiRow}>
                  {["改为微距特写", "温暖电影光", "加快节奏"].map((cmd) => (
                    <button
                      key={cmd}
                      type="button"
                      className={styles.quickAiBtn}
                      onClick={() => handleNodeAiCommand(selectedNode, cmd)}
                    >
                      {cmd}
                    </button>
                  ))}
                </div>
                <Button
                  size="small"
                  type="primary"
                  icon={<WandSparkles size={12} />}
                  onClick={() => handleNodeAiCommand(selectedNode, nodeAiInput || "优化当前节点")}
                >
                  追加到提示词
                </Button>
              </div>
            ) : null}

            <div className={styles.section}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>节点名称</span>
                <Input
                  size="small"
                  aria-label="节点名称"
                  value={selectedNode.title}
                  onChange={(event) =>
                    patchNode(selectedNode.id, (n) => ({ ...n, title: event.target.value }))
                  }
                />
              </label>

              {selectedNode.kind === "prompt" && (
                <label className={styles.field}>剧本模型
                  <Select aria-label="检视器剧本模型" showSearch optionFilterProp="label" options={choices.script}
                    value={choices.scriptKey(selectedNode.model)} placeholder="选择推理模型"
                    onChange={(model) => patchNode(selectedNode.id, (item) => ({ ...item, model }))} />
                  {choices.script.find((item) => item.value === choices.scriptKey(selectedNode.model))?.vision
                    ? <span className={sharedStyles.muted}>视觉模型读取上游图片和素材描述</span>
                    : <span className={sharedStyles.muted}>纯文本模型只读取素材描述，请写明人物、商品或场景特征</span>}
                </label>
              )}
              {selectedNode.kind === "material" && (
                <CanvasMaterial node={selectedNode} detail={detail} models={models}
                  onChange={(patch) => patchNode(selectedNode.id, (item) => ({ ...item, ...patch }))} />
              )}
              {(selectedNode.kind === "text2img" || selectedNode.kind === "material") ? (
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>文生图模型</span>
                  <Select
                    size="small"
                    aria-label="检视器文生图模型"
                    value={choices.imageKey(selectedShot?.frame.imageModel || selectedNode.model)}
                    options={imageModelSelectOptions}
                        placeholder="配置生图模型"
                    onChange={(imageModel) => {
                      if (selectedNode.shotId) {
                        patchShotAndLinkedNode(
                          selectedNode.shotId,
                          (s) => ({ ...s, frame: { ...s.frame, imageModel } }),
                          (n) => (n.id === selectedNode.id ? { ...n, model: imageModel } : n),
                        );
                      } else {
                        patchNode(selectedNode.id, (n) => ({ ...n, model: imageModel }));
                      }
                    }}
                  />
                </label>
              ) : null}

              {selectedNode.kind === "img2vid" ? (
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>图生视频模型</span>
                  <Select<string>
                    size="small"
                    aria-label="检视器图生视频模型"
                    value={choices.videoKey(selectedShot?.videoModel ?? selectedNode.model)}
                    options={videoModelSelectOptions}
                        placeholder="配置视频模型"
                        notFoundContent="设置 → 添加方舟视频模型"
                    onChange={(videoModel) => {
                      if (selectedNode.shotId) {
                        patchShotAndLinkedNode(
                          selectedNode.shotId,
                          (s) => ({ ...s, videoModel }),
                          (n) => (n.id === selectedNode.id ? { ...n, model: videoModel } : n),
                        );
                      } else {
                        patchNode(selectedNode.id, (n) => ({ ...n, model: videoModel }));
                      }
                    }}
                  />
                </label>
              ) : null}

              {selectedNode.kind === "audio" ? (
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>音频模型</span>
                  <Select
                    size="small"
                    aria-label="检视器音频模型"
                    value={selectedNode.model}
                    options={audioModelSelectOptions}
                    onChange={(model) => patchNode(selectedNode.id, (n) => ({ ...n, model }))}
                  />
                </label>
              ) : null}

              {selectedNode.kind === "cast" ? (
                <>
                  <div className={styles.quickAiRow}>
                    <Button
                      size="small"
                      type="primary"
                      icon={<Sparkles size={12} />}
                      onClick={handleSmartCast}
                    >
                      AI 智能选角
                    </Button>
                    <Button
                      size="small"
                      icon={<UserPlus size={12} />}
                      onClick={() => setModelPickerOpen(true)}
                    >
                      从模特库选角
                    </Button>
                  </div>
                  {state.characters.map((char) => (
                    <div key={char.id} className={styles.summaryCard}>
                      <div className={styles.nodeHead}>
                        <strong>{char.name}</strong>
                        {char.hasReferenceFace ? (
                          <span className={styles.nodeBadge} data-tone="success">
                            <ScanFace size={10} /> 参考脸
                          </span>
                        ) : null}
                      </div>
                      <span>{char.modelName ? `关联模特：${char.modelName}` : "默认角色"}</span>
                      <span>
                        造型：{char.wardrobe} · 音色：{char.voiceProfile}
                      </span>
                    </div>
                  ))}
                </>
              ) : null}

              {selectedNode.kind === "product" ? (
                <div className={styles.summaryCard}>
                  <strong>{detail.name}</strong>
                  <span>已核实卖点：{(detail.verifiedFacts ?? []).join("、") || "暂未填写"}</span>
                  <span>禁用红线：{(detail.prohibitedClaims ?? []).join("、") || "无"}</span>
                </div>
              ) : null}

              {selectedNode.kind !== "cast" &&
              selectedNode.kind !== "product" &&
              selectedNode.kind !== "output" ? (
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>
                    {selectedNode.kind === "material" ? "素材描述 / 生图提示词" : selectedNode.kind === "text2img"
                      ? "画面提示词"
                      : selectedNode.kind === "img2vid"
                        ? "运镜 / 动作描述"
                        : "节点内容"}
                  </span>
                  <Input.TextArea
                    rows={3}
                    size="small"
                    aria-label="节点提示词"
                    value={
                      selectedNode.kind === "text2img" && selectedShot
                        ? selectedShot.frame.prompt
                        : selectedNode.prompt
                    }
                    onChange={(event) => {
                      const val = event.target.value;
                      if (selectedNode.kind === "text2img" && selectedNode.shotId) {
                        patchShotAndLinkedNode(
                          selectedNode.shotId,
                          (s) => ({ ...s, frame: { ...s.frame, prompt: val } }),
                          (n) => (n.id === selectedNode.id ? { ...n, prompt: val } : n),
                        );
                      } else {
                        patchNode(selectedNode.id, (n) => ({ ...n, prompt: val }));
                        if (selectedNode.kind === "img2vid" && selectedNode.shotId) {
                          patchShotAndLinkedNode(selectedNode.shotId, (shot) => ({ ...shot, motionPrompt: val }));
                        }
                      }
                    }}
                  />
                </label>
              ) : null}

              {selectedNode.kind === "img2vid" && selectedShot && (
                <label className={styles.field}>首帧来源
                  <Select aria-label="首帧来源" placeholder="选择项目图片或连接文生图节点"
                    value={inputsFor(state, selectedNode.id).find(isImageNode)?.id ?? selectedShot.frame.sourceId}
                    options={[
                      ...graphNodes.filter((item) => isImageNode(item) && item.kind !== "cast" && item.reference?.kind !== "portrait" && item.reference?.kind !== "face")
                        .map((item) => ({ value: item.id, label: item.title })),
                      ...detail.outputs.map((item, i) => ({ value: item.id, label: "项目成图 " + (i + 1) })),
                      ...detail.assets.filter((item) => item.mimeType.startsWith("image/"))
                        .map((item) => ({ value: item.id, label: item.originalName ?? "商品图片" })),
                    ]}
                    onChange={(id) => {
                      const latest = stateRef.current;
                      const imageIds = inputsFor(latest, selectedNode.id).filter(isImageNode).map((item) => item.id);
                      commitState({ ...latest, graphEdges: latest.graphEdges.filter((edge) => edge.toNodeId !== selectedNode.id || !imageIds.includes(edge.fromNodeId)) });
                      if (graphNodes.some((n) => n.id === id)) {
                        addEdge(id, selectedNode.id);
                        return;
                      }
                      const output = detail.outputs.find((item) => item.id === id);

                      patchShotAndLinkedNode(selectedShot.id, (shot) => ({
                        ...shot, videoUrl: undefined, videoStatus: "IDLE", videoProgress: 0,
                        frame: { ...shot.frame, localUrl: undefined, sourceKind: output ? "OUTPUT" : "ASSET", sourceId: id,
                          label: output ? "项目成图" : "商品图片", status: "READY" },
                      }));
                    }} />
                </label>
              )}
              {selectedNode.error && <p role="alert" style={{ color: "var(--danger)" }}>{selectedNode.error}</p>}
              {scriptInput?.script && selectedNode.kind !== "prompt" && (
                <label className={styles.field}>引用分镜
                  <Select aria-label="引用分镜" value={selectedNode.scriptShotIndex ?? 0}
                    options={scriptInput.script.shots.map((part, index) => ({ value: index, label: shotLabel(index) + " · " + part.visual }))}
                    onChange={(index) => {
                      const part = scriptInput.script!.shots[index]!;
                      patchNode(selectedNode.id, (item) => ({ ...item, scriptShotIndex: index, prompt: item.kind === "img2vid" ? part.motion : part.visual }));
                      if (selectedShot) patchShotAndLinkedNode(selectedShot.id, (shot) => ({
                        ...shot, dialogue: part.dialogue, durationSec: part.seconds, motionPrompt: part.motion,
                        frame: { ...shot.frame, prompt: part.visual },
                      }));
                    }} />
                </label>
              )}
              {selectedNode.script && <div className={styles.summaryCard}>
                <Button type="primary" size="small" onClick={() => {
                  commitState(expandScript(state, detail, selectedNode));
                  showExpandedGraph(selectedNode);
                }}>展开分镜</Button>
                <strong>{selectedNode.script.summary}</strong>
                {selectedNode.script.shots.map((part, index) => (
                  <span key={index}>{shotLabel(index)} · {part.seconds}s · {part.visual} {part.dialogue}</span>
                ))}
              </div>}
              {selectedNode.kind === "img2vid" && selectedShot?.videoUrl && (
                <video src={selectedShot.videoUrl} controls playsInline style={{ width: "100%", maxHeight: 240 }} />
              )}
              {selectedShot && (selectedNode.kind === "text2img" || selectedNode.kind === "img2vid") ? (
                <>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>
                      {shotLabel(Math.max(0, selectedShotIndex))} 镜头风格
                    </span>
                    <Select<CameraStyle>
                      size="small"
                      aria-label="微调镜头风格"
                      value={selectedShot.cameraStyle}
                      options={CAMERA_STYLES.map((v) => ({ value: v, label: v }))}
                      onChange={(cameraStyle) =>
                        patchShotAndLinkedNode(selectedShot.id, (s) => ({ ...s, cameraStyle }))
                      }
                    />
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>台词 / 旁白</span>
                    <Input
                      size="small"
                      aria-label="微调台词"
                      value={selectedShot.dialogue}
                      placeholder="留空则该镜头为纯画面"
                      onChange={(event) =>
                        patchShotAndLinkedNode(selectedShot.id, (s) => ({
                          ...s,
                          dialogue: event.target.value,
                        }))
                      }
                    />
                  </label>
                </>
              ) : null}

              {selectedNode.kind === "prompt" && blockingIssues.length > 0 ? (
                <div className={styles.summaryCard}>
                  <span style={{ color: "var(--danger)" }}>
                    <ShieldAlert size={12} /> {blockingIssues[0]?.message}
                  </span>
                  <Button size="small" danger onClick={handleAiFixCompliance}>
                    AI 一键合规改写
                  </Button>
                </div>
              ) : selectedNode.kind === "prompt" && shots.length > 0 ? (
                <div className={styles.summaryCard}>
                  <span style={{ color: "var(--success)" }}>
                    <CheckCircle2 size={12} /> 全部关联镜头台词合规
                  </span>
                </div>
              ) : null}

              {selectedNode.kind === "output" ? (
                <div className={styles.summaryCard}>
                  <strong>成片概览</strong>
                  <span>
                    共 {shots.length} 镜头 · 总时长 {totalSec}s · 已就绪 {readyCount}/{shots.length}
                  </span>
                  <Button type="primary" size="small" onClick={onOpenSynthesis}>
                    进入成片预览与导出
                  </Button>
                </div>
              ) : null}

              <div className={styles.quickAiRow}>
                {isImageNode(selectedNode) && selectedNode.kind !== "material" && (
                  <Button size="small" onClick={() => handleSpawnNode("prompt", undefined, selectedNode.id)}>接剧本</Button>
                )}
                {selectedNode.kind === "prompt" && (
                  <Button size="small" onClick={() => handleSpawnNode("img2vid", undefined, selectedNode.id)}>接图生视频</Button>
                )}
                {selectedNode.kind === "material" && selectedNode.reference?.kind !== "portrait" && selectedNode.reference?.kind !== "face" && (
                  <Button size="small" onClick={() => handleSpawnNode("img2vid", undefined, selectedNode.id)}>接图生视频</Button>
                )}
                {selectedNode.kind === "material" && (
                  <Button size="small" onClick={() => handleSpawnNode("text2img", undefined, selectedNode.id)}>接文生图</Button>
                )}
                {selectedNode.kind === "material" || selectedNode.kind === "text2img" ||
                selectedNode.kind === "img2vid" ||
                selectedNode.kind === "prompt" ? (
                  <Button
                    size="small"
                    type="primary"
                    icon={<Play size={12} />}
                    loading={runningStep === selectedNode.id}
                    disabled={Boolean(runningStep)}
                    onClick={() => runSingleNode(selectedNode)}
                  >
                    {selectedNode.kind === "prompt" ? "生成剧本" : selectedNode.kind === "material" ? "生成图片" : "运行该节点"}
                  </Button>
                ) : null}
                {selectedNode.kind !== "output" ? (
                  <Button
                    size="small"
                    icon={<Plus size={12} />}
                    onClick={() => handleQuickChainNext(selectedNode)}
                  >
                    {selectedNode.kind === "material" ? "接剧本" : selectedNode.kind === "text2img"
                      ? "接图生视频"
                      : selectedNode.kind === "img2vid" || selectedNode.kind === "audio"
                        ? "接成片合成"
                        : "接文生图"}
                  </Button>
                ) : null}
                <Button
                  size="small"
                  danger
                  type="text"
                  icon={<Trash2 size={12} />}
                  onClick={() => deleteNode(selectedNode.id)}
                >
                  删除
                </Button>
              </div>
            </div>

            {selectedNode.kind !== "product" && selectedNode.kind !== "cast" && graphNodes.length > 1 && (
              <label className={styles.field}>添加上游
                <Select aria-label="添加上游" placeholder="选择节点建立连线" showSearch optionFilterProp="label"
                  options={graphNodes.filter((item) =>
                    !relatedEdges.some((edge) => edge.fromNodeId === item.id) && canConnect(state, item, selectedNode)
                  ).map((item) => ({ label: item.title, value: item.id }))}
                  notFoundContent="暂无可连接的节点"
                  onChange={(id) => addEdge(id, selectedNode.id)} />
              </label>
            )}
            {relatedEdges.length > 0 ? (
              <div className={styles.summaryCard}>
                <strong>已连接端口（{relatedEdges.length}）</strong>
                <div className={styles.wireList}>
                  {relatedEdges.map((edge) => (
                    <div key={edge.id} className={styles.wireRow}>
                      <span>
                        {nodeTitleMap.get(edge.fromNodeId) ?? "节点"} →{" "}
                        {nodeTitleMap.get(edge.toNodeId) ?? "节点"}
                      </span>
                      <Button
                        size="small"
                        type="text"
                        danger
                        icon={<Unlink size={11} />}
                        aria-label="断开连线"
                        onClick={() => removeEdge(edge.id)}
                      />
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </aside>
        ) : null}
      </div>

      <Modal
        title="从模特库选角"
        open={modelPickerOpen}
        footer={null}
        onCancel={() => setModelPickerOpen(false)}
        width={660}
        destroyOnHidden
      >
        <div className={sharedStyles.colStack}>
          <div className={sharedStyles.panelHead}>
            <Input
              allowClear
              prefix={<Search size={14} />}
              placeholder="搜索模特姓名或特征"
              aria-label="搜索模特库"
              style={{ maxWidth: 280 }}
              value={modelSearch}
              onChange={(event) => setModelSearch(event.target.value)}
            />
            <div className={sharedStyles.actions}>
              <Button
                size="small"
                type="primary"
                icon={<Plus size={13} />}
                onClick={() => {
                  setModelPickerOpen(false);
                  setCreatingModel(true);
                }}
              >
                现场新建模特
              </Button>
              <Link to="/models">
                <Button size="small">打开模特库</Button>
              </Link>
            </div>
          </div>

          {filteredModels.length === 0 ? (
            <div className={sharedStyles.banner}>
              <span>模特库暂无可选项，可点右上角「现场新建模特」。</span>
            </div>
          ) : (
            <div className={sharedStyles.pickerGrid}>
              {filteredModels.map((model: EcomModel) => {
                const url = model.selectedPortrait?.url ?? model.referenceFaceUrl;
                const linked = state.characters.some((c) => c.modelId === model.id);
                return (
                  <button
                    key={model.id}
                    type="button"
                    className={sharedStyles.pickerCard}
                    data-selected={linked}
                    onClick={() => {
                      const nextChar = characterFromEcomModel(model);
                      commitState({
                        ...state,
                        characters: [nextChar],
                        graphNodes: state.graphNodes.map((n) =>
                          n.kind === "cast" ? { ...n, status: "READY" } : n,
                        ),
                      });
                      setModelPickerOpen(false);
                      notification.success({ title: `已绑定演员「${model.name}」` });
                    }}
                  >
                    <div className={sharedStyles.pickerThumb}>
                      {url ? <img src={url} alt={model.name} /> : <UserRound size={22} />}
                    </div>
                    <strong style={{ fontSize: 13 }}>{model.name}</strong>
                    <span className={sharedStyles.muted}>{modelSpecSummary(model.spec)}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </Modal>

      {creatingModel ? <ModelDesigner open onClose={() => setCreatingModel(false)} /> : null}
    </div>
  );
}
