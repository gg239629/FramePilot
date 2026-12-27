import { useState } from "react";
import { Navigate, useParams, useSearchParams } from "react-router";
import { useProject } from "../../api/hooks/useProjects";
import { AppTopbar } from "../../components/AppTopbar";
import { Recommendation } from "./Recommendation";
import styles from "./AdsPage.module.css";

export function AdsPage() {
  const { section } = useParams();
  const [params] = useSearchParams();
  if (section === "video") {
    const projectId = params.get("project");
    return <Navigate to={projectId ? `/projects/${encodeURIComponent(projectId)}?mode=tvc` : "/"} replace />;
  }
  if (section !== "recommendation") return <Navigate to="/" replace />;
  return <DeliveryWorkspace key={params.get("project") ?? ""} />;
}

function DeliveryWorkspace() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [params] = useSearchParams();
  const projectId = params.get("project") ?? "";
  const project = useProject(projectId || undefined);

  return (
    <div className={styles.page}>
      <AppTopbar current="recommendation" settingsOpen={settingsOpen} onSettingsOpenChange={setSettingsOpen} />
      <main className={styles.main}>
        {(params.get("tab") === "plans" || params.has("media") || params.has("review")) && <div className={styles.head} data-section="recommendation">
          <div className={styles.title}>
            <h1>广告投放</h1>
            <span className={styles.badge}>前端预览</span>
          </div>
        </div>}
        <Recommendation project={project.data} loading={project.isPending && Boolean(projectId)} />
      </main>
    </div>
  );
}
