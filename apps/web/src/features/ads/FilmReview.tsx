import { useState, type RefObject } from "react";
import { Button, Input, Select } from "antd";
import type { FilmInput } from "@ecomgen/contracts";
import { api, unwrap } from "../../api/client";
import { API_BASE_URL } from "../../config/env";
import { curveOf } from "./diagnosis";
import type { Creative, Plan } from "./delivery";
import { useFilms, videoSource } from "./projectDelivery";
import styles from "./Delivery.module.css";

type Reference = FilmInput["shots"][number]["video"];
type Mark = NonNullable<Plan["annotations"]>[number];
type Variable = "字幕" | "画面" | "音轨";
interface Props {
  projectId: string; plan: Plan; player: RefObject<HTMLVideoElement | null>; creatives: Creative[];
  segment?: { from: number; to?: number }; change: (plan: Plan) => void;
}

/** 按 Worker 实际逐镜取整后的帧数累计时间，避免逐镜秒数四舍五入漂移。 */
export function marksFor(timeline: FilmInput) {
  let frames = 0;
  return timeline.shots.map(shot => {
    const from = frames / 30;
    frames += Math.round(shot.seconds * 30);
    return { from, to: frames / 30, speech: shot.speech ?? "", subtitle: shot.subtitle, sellingPoint: shot.sellingPoint ?? "" };
  });
}

/** 只替换一镜的一条轨道。换画面时须显式固定原声，否则 Worker 默认使用新视频的声音。 */
export function varyShot(input: FilmInput, index: number, variable: Variable, text: string, ref?: Reference): FilmInput {
  const shot = input.shots[index]!;
  const original = variable === "音轨" ? shot.audio ?? shot.video : shot.video;
  if (variable === "字幕") {
    if (text.trim() === shot.subtitle.trim()) throw Error("请输入与原片不同的字幕");
  } else if (!ref || (original.kind === ref.kind && original.id === ref.id)) throw Error("请选择另一条视频来源");
  const update = variable === "字幕" ? { subtitle: text.trim() } : variable === "画面" ?
    { video: ref!, audio: shot.audio ?? shot.video, sellingPoint: "" } : { audio: ref!, requireAudio: true, speech: "" };
  return { ...input, name: input.name.slice(0,480) + " · 第" + (index+1) + "镜仅换" + variable,
    shots: input.shots.map((s,i) => i === index ? { ...s, ...update } : s) };
}

/** 将非插值观看点、标注和受控合成放在同一条可跳转时间轴。 */
export function FilmReview(props: Props) {
  const films = useFilms(props.projectId);
  const film = films.data?.items.find(f => "film:" + f.id === props.plan.creativeId);
  if (!film?.timeline) return <p>等待可用的成片时间轴</p>;
  return <Timeline key={film.id} {...props} input={film.timeline} />;
}

function Timeline({ input, player, plan, projectId, creatives, segment, change }: Props & { input: FilmInput }) {
  const films = useFilms(projectId);
  const original = marksFor(input);
  const [marks, edit] = useState(plan.annotations ?? original);
  const [index, select] = useState(Math.max(0, original.findIndex(m => segment && m.to > segment.from)));
  const [variable, choose] = useState<Variable>("字幕");
  const [text, write] = useState("");
  const [refId, pick] = useState<string>();
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const [job, track] = useState<string>();
  const next = films.data?.items.find(f => f.id === job);
  const duration = original.at(-1)!.to;
  const points = plan.report && curveOf(plan.report, duration);
  const start = points?.[0]?.viewers ?? 0;
  const selected = marks[index]!;
  const sources = creatives.flatMap(c => {
    const source = c.video && videoSource(c.url);
    return source && !c.id.startsWith("film:") ? [{ value: c.id, label: c.name, source }] : [];
  });
  function seek(t: number) {
    const i = original.findIndex(s => s.to > t);
    select(i < 0 ? marks.length-1 : i);
    write(""); pick(undefined); warn("");
    if (player.current) {
      player.current.currentTime = t;
      player.current.scrollIntoView({ block: "nearest" });
    }
  }
  function update(key: keyof Pick<Mark, "speech" | "subtitle" | "sellingPoint">, value: string) {
    edit(marks.map((m,i) => i === index ? { ...m, [key]: value } : m));
  }
  async function compose() {
    wait(true); warn(""); track(undefined);
    try {
      const body = varyShot(input, index, variable, text, sources.find(s => s.value === refId)?.source);
      const task = await unwrap(api.POST("/projects/{projectId}/films", { params: { path: { projectId } }, body }));
      track(task.id);
      await films.refetch();
    } catch (e) { warn((e as Error).message); }
    finally { wait(false); }
  }
  return <details className={styles.lab} open={!!segment}>
    <summary>成片时间轴 · 标注与单变量改版</summary>
    <div className={styles.stack}>
      {points && start > 0 ? <>
        <small>观看人数 / 起播人数 · 点击时间点回看原片</small>
        <svg viewBox="0 0 360 96" role="img" aria-label="累计留存曲线">
          {segment && <rect x={4+352*segment.from/duration} width={352*((segment.to ?? duration)-segment.from)/duration}
            height="96" fill="var(--accent-subtle)" />}
          {[8,48,88].map(y => <path key={y} d={"M4 "+y+" H356"} stroke="var(--line-1)"/>)}
          <polyline stroke="var(--accent)" strokeWidth="2.5" fill="none"
            points={points.map(p => (4+352*p.second/duration)+","+(88-80*p.viewers/start)).join(" ")} />
          {points.map(p => <circle key={p.second} cx={4+352*p.second/duration} cy={88-80*p.viewers/start}
            r="3.5" fill="var(--accent)" onClick={() => seek(p.second)}><title>{p.second} 秒 · {p.viewers} 人</title></circle>)}
        </svg>
        <div className={styles.ticks}>{points.map(p => <Button size="small" key={p.second} onClick={() => seek(p.second)}>
          {p.second}s · {(100*p.viewers/start).toFixed(1)}%</Button>)}</div>
      </> : <small>请导入各日同一时间点的观看人数，包含起播与完播。</small>}
      {segment && <Button type="primary" onClick={() => seek(segment.from)}>回看异常段 {segment.from}–{segment.to ?? duration} 秒</Button>}
      <Select aria-label="回看镜头" value={index} onChange={i => seek(original[i]!.from)} options={marks.map((m,i) => ({
        value:i, label: "镜头 " + (i+1) + " · " + Number(m.from.toFixed(3)) + "–" + Number(m.to.toFixed(3)) + " 秒" +
        (segment && m.to > segment.from && m.from < (segment.to ?? duration) ? " · 异常段" : ""),
      }))} />
      <small>标注来自脚本，可按原片校正，仅保存到本计划。</small>
      {(["speech","subtitle","sellingPoint"] as const).map((k,i) => <label key={k}>{["口播","字幕","卖点"][i]}
        <Input value={selected[k]} maxLength={1000} onChange={e => update(k,e.target.value)} /></label>)}
      <Button onClick={() => change({ ...plan, annotations: marks })}>保存时间轴标注</Button>
      <strong>只替换第 {index+1} 镜，锁定时长和其他轨道</strong>
      <Select aria-label="改版变量" value={variable} onChange={v => { choose(v); warn(""); }}
        options={["字幕","画面","音轨"].map(value => ({value,label:"只改"+value}))} />
      {variable === "字幕" ? <Input aria-label="新字幕" placeholder="输入替换字幕" value={text} maxLength={1000} onChange={e => write(e.target.value)} /> :
        <Select aria-label="替换视频来源" placeholder="选择项目视频，截取相同时长" value={refId} options={sources} onChange={pick} />}
      {variable === "音轨" && <small>替换该镜整条声音，包含背景声。请选用已录好口播且背景一致的视频。</small>}
      {variable === "字幕" && selected.sellingPoint && <small>可围绕「{selected.sellingPoint}」测试新的卖点表达。</small>}
      <Button loading={busy} disabled={variable === "字幕" ? !text.trim() : !refId} onClick={compose}>生成单变量 MP4</Button>
      {error && <span role="alert">{error}</span>}
      {job && (next?.status === "SUCCEEDED" && next.hash ?
        <><video style={{ width:"100%",maxHeight:180 }} controls src={API_BASE_URL+"/files/canvas/"+job} />
          <a href={API_BASE_URL+"/files/canvas/"+job} download={next.name+".mp4"}>下载新版 · {next.name}</a>
          <small>可从本计划的交叉试验中选择新版作为素材 B。</small></> :
        <span>{next?.error ?? (next?.status === "CANCELLED" ? "合成已取消" : "正在合成 · " + (next?.progress ?? 0) + "%")}</span>)}
    </div>
  </details>;
}
