import { Button, Result, Skeleton, Tooltip } from "antd";
import { ArrowRight, BarChart3, Clapperboard, Images, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { useProjectEvents } from "../../api/hooks/useProjectEvents";
import { useProject } from "../../api/hooks/useProjects";
import { AppTopbar } from "../../components/AppTopbar";
import { StageBar } from "../../components/StageBar";
import {
  completedTvcViews,
  completedViews,
  deriveView,
  isTvcView,
  parseTvcView,
  parseView,
  type TvcWorkbenchView,
  type WorkbenchMode,
  type WorkbenchView,
} from "../../lib/stages";
import { errorText } from "../../lib/errorText";
import { loadSidebarCollapsed, saveSidebarCollapsed } from "../../lib/panelState";
import { ResultsWorkspace } from "./ResultsWorkspace";
import { AssetsStage } from "./AssetsStage";
import { SetupPanel } from "./SetupPanel";
import { StoryboardStage } from "./StoryboardStage";
import { TvcCanvasStage } from "./TvcCanvasStage";
import { TvcShotsStage } from "./TvcShotsStage";
import { TvcSynthesisStage } from "./TvcSynthesisStage";
import {
  createInitialTvcState,
  loadProjectTvcState,
  loadWorkbenchMode,
  saveProjectTvcState,
  saveWorkbenchMode,
  type ProjectTvcState,
} from "./tvcStore";
import styles from "./workbench.module.css";

export function WorkbenchPage() {
  const { projectId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(loadSidebarCollapsed);
  const [tvcStateByProject, setTvcStateByProject] = useState<{
    projectId: string;
    state: ProjectTvcState;
  } | null>(null);

  const toggleSidebar = () => {
    const next = !sidebarCollapsed;
    saveSidebarCollapsed(next);
    setSidebarCollapsed(next);
  };
  const sidebarToggleLabel = sidebarCollapsed ? "展开配置面板" : "收起配置面板";
  const project = useProject(projectId);
  useProjectEvents(projectId);

  const rawMode = searchParams.get("mode");
  const rawView = searchParams.get("view") ?? searchParams.get("stage");

  // 路由显式指定 mode 或传入 TVC 阶段名时优先切入对应模式，否则读取项目上次保存的模式（默认 kv）。
  const mode: WorkbenchMode =
    rawMode === "tvc" || rawMode === "kv"
      ? rawMode
      : isTvcView(rawView)
        ? "tvc"
        : rawView
          ? "kv"
          : projectId
            ? loadWorkbenchMode(projectId)
            : "kv";

  const derivedKv = project.data ? deriveView(project.data) : "setup";
  const kvView = parseView(rawView, derivedKv);
  const tvcView = parseTvcView(rawView, "canvas");

  const tvcState = useMemo(() => {
    if (!project.data) return null;
    if (tvcStateByProject && tvcStateByProject.projectId === project.data.id) {
      return tvcStateByProject.state;
    }
    return loadProjectTvcState(project.data);
  }, [project.data, tvcStateByProject]);

  useEffect(() => {
    if (!project.data) return;
    if (tvcStateByProject?.projectId !== project.data.id) {
      setTvcStateByProject({
        projectId: project.data.id,
        state: loadProjectTvcState(project.data),
      });
    }
  }, [project.data, tvcStateByProject?.projectId]);

  const updateTvcState = (next: ProjectTvcState) => {
    if (!project.data) return;
    setTvcStateByProject({ projectId: project.data.id, state: next });
    saveProjectTvcState(project.data.id, next);
  };

  const kvDone = useMemo(
    () => (project.data ? completedViews(project.data) : new Set<WorkbenchView>()),
    [project.data],
  );

  const tvcDone = useMemo(() => {
    if (!tvcState) return new Set<TvcWorkbenchView>();
    const active =
      tvcState.versions.find((v) => v.id === tvcState.activeVersionId) ?? tvcState.versions[0];
    if (!active) return new Set<TvcWorkbenchView>();
    const shotsReady =
      active.shots.length > 0 && active.shots.every((shot) => shot.frame.status === "READY");
    const synthesisReady =
      active.shots.length > 0 &&
      active.shots.every((shot) => Boolean(shot.videoUrl));
    return completedTvcViews({
      canvasReady: tvcState.graphNodes.length > 0 || active.shots.length > 0,
      shotsReady,
      synthesisReady: synthesisReady || Boolean(tvcState.lastExportedAt),
    });
  }, [tvcState]);

  const setKvView = (next: WorkbenchView) => {
    if (!projectId) return;
    saveWorkbenchMode(projectId, "kv");
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("mode", "kv");
    nextParams.set("view", next);
    nextParams.delete("stage");
    nextParams.delete("item");
    void navigate(`/projects/${projectId}?${nextParams.toString()}`, { replace: true });
  };

  const setTvcView = (next: TvcWorkbenchView) => {
    if (!projectId) return;
    saveWorkbenchMode(projectId, "tvc");
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("mode", "tvc");
    nextParams.set("view", next);
    nextParams.delete("stage");
    nextParams.delete("item");
    void navigate(`/projects/${projectId}?${nextParams.toString()}`, { replace: true });
  };

  const switchMode = (nextMode: WorkbenchMode) => {
    if (!projectId) return;
    saveWorkbenchMode(projectId, nextMode);
    if (nextMode === "tvc") {
      setTvcView(isTvcView(rawView) ? rawView : "canvas");
    } else {
      setKvView(derivedKv);
    }
  };

  const enterTvcWithSelectedOutputs = (selectedOutputIds: string[]) => {
    if (project.data && selectedOutputIds.length > 0) {
      updateTvcState(createInitialTvcState(project.data, selectedOutputIds));
    }
    setTvcView("canvas");
  };

  if (project.isPending) {
    return (
      <div className={styles.page}>
        <div className={styles.missing}>
          <Skeleton active paragraph={{ rows: 6 }} />
        </div>
      </div>
    );
  }

  if (project.isError || !project.data || !tvcState) {
    return (
      <Result
        status="error"
        title="项目加载失败"
        subTitle={errorText(project.error)}
        extra={
          <Link to="/">
            <Button>返回项目画廊</Button>
          </Link>
        }
      />
    );
  }

  const detail = project.data;

  return (
    <div className={styles.page}>
      <AppTopbar
        current="workbench"
        settingsOpen={settingsOpen}
        onSettingsOpenChange={setSettingsOpen}
      />
      <div className={styles.projectBar} data-tvc={mode === "tvc" ? "true" : undefined}>
        <Link to="/" className={styles.brandLink}>
          <span className={styles.projectName}>{detail.name}</span>
        </Link>
        {mode === "kv" ? (
          <Tooltip title={sidebarToggleLabel}>
            <button
              type="button"
              className={styles.panelToggle}
              aria-label={sidebarToggleLabel}
              aria-expanded={!sidebarCollapsed}
              aria-controls="config-sidebar"
              onClick={toggleSidebar}
            >
              {sidebarCollapsed
                ? <PanelLeftOpen size={16} strokeWidth={1.75} aria-hidden />
                : <PanelLeftClose size={16} strokeWidth={1.75} aria-hidden />}
            </button>
          </Tooltip>
        ) : null}

        <div className={styles.modeSwitch} role="group" aria-label="工作台模式">
          <button
            type="button"
            className={styles.modeSwitchBtn}
            data-active={mode === "kv"}
            aria-pressed={mode === "kv"}
            onClick={() => switchMode("kv")}
          >
            <Images size={13} strokeWidth={1.75} aria-hidden />
            电商套图
          </button>
          <button
            type="button"
            className={styles.modeSwitchBtn}
            data-active={mode === "tvc"}
            aria-pressed={mode === "tvc"}
            onClick={() => switchMode("tvc")}
          >
            <Clapperboard size={13} strokeWidth={1.75} aria-hidden />
            视频生成
          </button>
        </div>

        {mode === "tvc" ? (
          <StageBar mode="tvc" current={tvcView} completed={tvcDone} onChange={setTvcView} />
        ) : (
          <StageBar mode="kv" current={kvView} completed={kvDone} onChange={setKvView} />
        )}

        <Link to={"/ads/analysis?project=" + encodeURIComponent(detail.id)} className={styles.videoLink}>
          <BarChart3 size={14} strokeWidth={1.75} aria-hidden />
          分析与复盘
        </Link>
      </div>

      <div
        className={styles.shell}
        data-collapsed={mode === "kv" ? sidebarCollapsed : undefined}
        data-full={mode === "tvc" ? "true" : undefined}
      >
        {mode === "kv" ? (
          <aside id="config-sidebar" className={styles.left} data-collapsed={sidebarCollapsed}>
            {sidebarCollapsed ? (
              <div className={styles.rail}>
                <button
                  type="button"
                  className={styles.railExpand}
                  aria-label={sidebarToggleLabel}
                  onClick={toggleSidebar}
                >
                  <PanelLeftOpen size={16} strokeWidth={1.75} aria-hidden />
                </button>
                <span className={styles.railLabel}>配置面板</span>
              </div>
            ) : (
              <SetupPanel detail={detail} />
            )}
          </aside>
        ) : null}
        <main className={styles.preview}>
          {mode === "kv" ? (
            <>
              {kvView === "setup" ? (
                <div className={styles.setupPreview}>
                  <div className={styles.previewHeader}>
                    <p className={styles.eyebrow}>素材</p>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span className={styles.previewCount}>{detail.assets.length} 个素材</span>
                      <button
                        type="button"
                        className={styles.quickStepLink}
                        onClick={() => switchMode("tvc")}
                      >
                        用此商品生成视频
                        <ArrowRight size={12} aria-hidden />
                      </button>
                    </div>
                  </div>
                  <AssetsStage detail={detail} compact={false} />
                </div>
              ) : null}
              {kvView === "storyboard" ? (
                <StoryboardStage detail={detail} onGenerated={() => setKvView("results")} />
              ) : null}
              {kvView === "results" ? (
                <ResultsWorkspace
                  detail={detail}
                  onEnterTvcWithOutputs={enterTvcWithSelectedOutputs}
                />
              ) : null}
            </>
          ) : (
            <>
              {tvcView === "canvas" ? (
                <TvcCanvasStage
                  detail={detail}
                  state={tvcState}
                  onChange={updateTvcState}
                  onOpenShots={() => setTvcView("shots")}
                  onOpenSynthesis={() => setTvcView("synthesis")}
                />
              ) : null}
              {tvcView === "shots" ? (
                <TvcShotsStage
                  detail={detail}
                  state={tvcState}
                  onChange={updateTvcState}
                  onProceedToSynthesis={() => setTvcView("synthesis")}
                />
              ) : null}
              {tvcView === "synthesis" ? (
                <TvcSynthesisStage
                  detail={detail}
                  state={tvcState}
                  onChange={updateTvcState}
                  onBackToShots={() => setTvcView("shots")}
                />
              ) : null}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
