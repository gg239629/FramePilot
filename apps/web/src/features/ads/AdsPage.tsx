import { App, Button, Select } from "antd";
import { Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Navigate, useParams, useSearchParams } from "react-router";
import { useProject, useProjects } from "../../api/hooks/useProjects";
import { assetPreviewUrl, outputPreviewUrl } from "../../lib/assetUrl";
import { AppTopbar } from "../../components/AppTopbar";
import { ModelSettings } from "./ModelSettings";
import { Analysis } from "./Analysis";
import { Recommendation } from "./Recommendation";
import styles from "./AdsPage.module.css";

const titles = { analysis: "素材分析", recommendation: "投放推荐" };
export type Section = keyof typeof titles;
export const platforms = ["抖音", "小红书", "快手"] as const;
export type Platform = typeof platforms[number];
export interface Media {
  name: string;
  url: string;
  video: boolean;
  sample?: boolean;
}

const sample = { name: "山野越野跑鞋", url: "/trail.webp", video: false, sample: true };

export function AdsPage() {
  const { section } = useParams();
  const [params] = useSearchParams();
  if (section === "video") {
    const projectId = params.get("project");
    return <Navigate to={projectId ? `/projects/${encodeURIComponent(projectId)}?mode=tvc` : "/"} replace />;
  }
  if (section !== "analysis" && section !== "recommendation") return <Navigate to="/" replace />;
  return <Workspace section={section} />;
}

function Workspace({ section }: { section: Section }) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [params, setParams] = useSearchParams();
  const [platform, setPlatform] = useState<Platform>("抖音");
  const [upload, setUpload] = useState<Media>();
  const [source, setSource] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const { notification } = App.useApp();
  const projectId = params.get("project") ?? "";
  const projects = useProjects();
  const project = useProject(projectId || undefined);
  const choices: Media[] = [
    ...(project.data?.outputs.map((output, index) => ({
      name: "成图 " + (index + 1), url: outputPreviewUrl(output), video: false,
    })) ?? []),
    ...(project.data?.assets.map((asset) => ({
      name: asset.originalName ?? "商品素材", url: assetPreviewUrl(asset), video: false,
    })) ?? []),
    ...(projectId ? [] : [sample]),
    ...(upload ? [upload] : []),
  ];
  const media = choices.find((item) => item.url === source) ?? choices[0];

  useEffect(() => {
    if (upload) return () => URL.revokeObjectURL(upload.url);
  }, [upload]);

  function importMedia(file: File) {
    if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) {
      notification.warning({ title: "请选择图片或视频文件" });
      return;
    }
    const url = URL.createObjectURL(file);
    setUpload({ name: file.name, url, video: file.type.startsWith("video/") });
    setSource(url);
  }

  return (
    <div className={styles.page}>
      <AppTopbar current={section} settingsOpen={settingsOpen} onSettingsOpenChange={setSettingsOpen} />
      <main className={styles.main}>
        <div className={styles.head}>
          <div className={styles.title}>
            <h1>{titles[section]}</h1>
            <span className={styles.badge}>前端预览</span>
          </div>
          <div className={styles.channels} role="group" aria-label="投放平台">
            {platforms.map((item) => (
              <button key={item} type="button" aria-pressed={item === platform} onClick={() => setPlatform(item)}>
                {item}
              </button>
            ))}
          </div>
        </div>
        <div className={styles.layout}>
          <aside className={styles.sidebar}>
            <section className={styles.form}>
              <h2>项目与素材</h2>
              <label>商品项目
                <Select aria-label="商品项目" value={projectId} options={[
                  { value: "", label: "示例 · 山野越野跑鞋" },
                  ...(projects.data?.items.map((item) => ({ value: item.id, label: item.name })) ?? []),
                ]} onChange={(id) => {
                  setSource(undefined);
                  setUpload(undefined);
                  setParams(id ? { project: id } : {});
                }} />
              </label>
              <label>广告素材
                <Select aria-label="广告素材" value={media?.url}
                  placeholder={project.isFetching ? "正在读取项目" : "请先上传素材"}
                  options={choices.map((item) => ({ value: item.url, label: item.name }))}
                  onChange={setSource} />
              </label>
              <input ref={input} hidden type="file" accept="image/*,video/*" onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) importMedia(file);
                event.target.value = "";
              }} />
              <Button icon={<Upload size={15} />} onClick={() => input.current?.click()}>导入图片或视频</Button>
              {project.isError && <p className={styles.hint}>项目读取失败，请重新选择。</p>}
            </section>
            <ModelSettings section={section} project={project.data} />
            <p className={styles.hint}>当前为交互预览，模型调用与平台投放尚未接入。</p>
          </aside>
          <div className={styles.workspace}>
            {section === "analysis" && <Analysis key={media?.url} media={media} platform={platform} />}
            {section === "recommendation" && <Recommendation key={media?.url} media={media} platform={platform} />}
          </div>
        </div>
      </main>
    </div>
  );
}
