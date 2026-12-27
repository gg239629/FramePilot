import type { Creative } from "./delivery";
import styles from "./Automation.module.css";

export function Poster({ creative, copy, index, version }: {
  creative?: Creative; copy?: string; index: number; version: number;
}) {
  return <div className={styles.poster} data-variant={index} data-revised={version > 1}>
    {creative?.video ? <video src={creative.url} muted playsInline controls preload="metadata" /> :
      creative ? <div className={styles.photo} style={{
        backgroundImage: 'url("' + creative.url + '")',
        backgroundPosition: (creative.position ?? "center") + " center",
        backgroundSize: creative.url === "/creative-tools.webp" ? "300% auto" : "cover",
      }} /> : <span>素材不可用</span>}
    <div className={styles.caption}>
      <small>{index === 0 ? "A" : "B"} · V{version}</small>
      <strong>{copy || "待填写文案"}</strong>
    </div>
  </div>;
}


