import { App, Button, Checkbox } from "antd";
import { useState } from "react";
import { Link } from "react-router";
import { api, unwrap } from "../../api/client";
import type { CreativeRun } from "../../api/hooks/useCreativeRuns";
import { API_BASE_URL } from "../../config/env";
import { useFilms, videoSource } from "../ads/projectDelivery";
import { assessClipForDelivery } from "./clipDelivery";
import { versionSpecs, type ProjectTvcState, type TvcVersion } from "./tvcStore";
import styles from "./tvcWorkbench.module.css";

interface Props {
  projectId: string;
  state: ProjectTvcState;
  version: TvcVersion;
  master: TvcVersion;
  runs?: CreativeRun[];
}

/** A/B 对照只取变体首镜画面，使用母版时间轴、字幕、原声和全部后段。 */
function timeline({ state, version, master, runs }: Props, lock: boolean) {
  if (!runs) throw Error("等待项目评审记录");
  const reviews = runs;
  const base = lock ? master : version;
  if (!base.shots.length) throw Error("请先添加分镜");
  function source(v: TvcVersion, index: number) {
    const shot = v.shots[index];
    if (!shot) throw Error("缺少开场镜头");
    const clip = assessClipForDelivery(v, shot, index, reviews, state);
    const label = v.name + " · 镜头 " + (index + 1);
    const saved = reviews.find(r => r.branchId === v.branchId)?.snapshot.shots.find(s => s.shotId === shot.id);
    if (saved?.reviewRequired || saved?.staleVideo) throw Error(label + " 需复核或重新生成");
    if (!clip.selectable) throw Error(label + " · " + (clip.blockedReason ?? "缺少视频"));
    const ref = videoSource(shot.videoUrl);
    if (!ref) throw Error(label + " 需要项目内的视频文件");
    return ref;
  }
  const shots = base.shots.map((shot, i) => {
    const original = source(base, i);
    const replace = lock && i === 0;
    const video = replace ? source(version, i) : original;
    const prefix = shot.speaker && !["旁白", "无"].includes(shot.speaker) ? "[" + shot.speaker + "] " : "";
    const text = (shot.dialogue || shot.subtitleOverlay || "").trim();
    return {
      shotId: replace ? version.shots[0]!.id : shot.id, seconds: shot.durationSec,
      video, audio: replace ? original : undefined,
      speech: shot.dialogue, sellingPoint: shot.productFeatured ? shot.subtitleOverlay : "",
      subtitle: text ? prefix + text : "",
    };
  });
  return { name: version.name, versionId: version.id, ratio: versionSpecs(state, base).aspectRatio, shots };
}

/** 展示项目下所有已提交版本，刷新后按任务状态继续追踪。 */
export function FilmPanel(props: Props) {
  const { projectId, version, master } = props;
  const { notification } = App.useApp();
  const films = useFilms(projectId);
  const [working, setWorking] = useState(false);
  const [lock, setLock] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const variant = master.id !== version.id;
  let input: ReturnType<typeof timeline> | undefined;
  let issue = "";
  try {
    input = timeline(props, variant && lock);
  } catch (error) {
    issue = error instanceof Error ? error.message : "请检查镜头";
  }
  async function compose() {
    if (!input || working) return;
    setWorking(true);
    try {
      const job = await unwrap(api.POST("/projects/{projectId}/films", { params: { path: { projectId } }, body: input }));
      await films.refetch();
      notification.success({ title: job.status === "SUCCEEDED" ? "已复用同一版成片" : "已提交合成任务" });
    } catch (error) {
      notification.error({ title: "提交失败", description: error instanceof Error ? error.message : "请重试" });
    } finally {
      setWorking(false);
    }
  }
  const params = new URLSearchParams({ mode: "tvc", view: "synthesis", delivery: "1" });
  selected.forEach(id => params.append("media", "film:" + id));
  return <section className={styles.panel} aria-label="整片合成">
    <div className={styles.panelHead}>
      <div>
        <h2 className={styles.panelTitle}>整片合成</h2>
        <p className={styles.panelSub}>{issue || version.name + " · " + input?.ratio + " · " +
          input?.shots.reduce((sum, shot) => sum + shot.seconds, 0) + " 秒 · 原声与字幕，短镜头定格补齐"}</p>
      </div>
      <div className={styles.actions}>
        {variant && <Checkbox checked={lock} onChange={e => setLock(e.target.checked)}>只换开场画面，锁定母版声音、字幕与后段</Checkbox>}
        <Button type="primary" aria-label="合成当前版本 MP4" loading={working} disabled={!input} onClick={compose}>合成当前版本 MP4</Button>
      </div>
    </div>
    {films.isError && <Button onClick={() => void films.refetch()}>成片列表加载失败，重新读取</Button>}
    {films.data?.items.map(film => {
      const url = API_BASE_URL + "/files/canvas/" + film.id;
      const complete = film.status === "SUCCEEDED" && film.hash;
      return <div className={styles.row} key={film.id} style={{ gap: 14, flexWrap: "wrap", padding: "8px 0" }}>
        {complete && <Checkbox checked={selected.includes(film.id)} aria-label={"选择成片 " + film.name}
          onChange={e => setSelected(e.target.checked ? [...selected, film.id] : selected.filter(id => id !== film.id))} />}
        <strong>{film.name} · {film.seconds} 秒</strong>
        {complete ? <>
          <code title={film.hash}>{film.hash?.slice(0, 10)}</code>
          <video aria-label={film.name + " 成片预览"} controls preload="metadata" src={url}
            style={{ width: 220, maxHeight: 250, background: "#111", borderRadius: 8 }} />
          <a href={url} download={film.name + "-" + film.hash?.slice(0, 8) + ".mp4"}>下载完整 MP4</a>
        </> : <span>{film.error ?? (film.status === "CANCELLED" ? "已取消" : "合成进度 " + film.progress + "%")}</span>}
      </div>;
    })}
    {selected.length > 0 && <Link to={"?" + params.toString()}><Button type="primary">用所选 {selected.length} 条成片建计划</Button></Link>}
  </section>;
}
