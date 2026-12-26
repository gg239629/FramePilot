import { Input } from "antd";
import { useState } from "react";
import { Link, useLocation } from "react-router";
import { ArrowRight, ScanLine } from "lucide-react";
import type { Media, Platform } from "./AdsPage";
import styles from "./AdsPage.module.css";

const sample = [
  { label: "视觉焦点", text: "橙色鞋身位于画面右侧，逆光强调轮廓。" },
  { label: "商品卖点", text: "近景展示鞋面纹理和鞋底结构，适合补充细节实拍。" },
  { label: "文案与口播", text: "画面无文字。可在左侧暗部添加短标题。" },
  { label: "行动引导", text: "结尾展示商品正面和购买入口。" },
];

const ideas = {
  抖音: "测试运动场景开场与鞋面特写开场，比较商品点击率。",
  小红书: "测试实拍体验标题与选鞋指南标题，比较收藏成本。",
  快手: "测试鞋底细节演示与穿搭展示，比较成交成本。",
};

export function Analysis({ media, platform }: { media?: Media; platform: Platform }) {
  const { search } = useLocation();
  const [notes, setNotes] = useState(() => sample.map((item) => media?.sample ? item.text : ""));
  return (
    <>
      <section className={styles.panel}>
        <div className={styles.panelHeading}>
          <h2>素材预览</h2>
          <span className={styles.hint}>{media?.name}</span>
        </div>
        <div className={styles.stage}>
          {media?.video ? <video className={styles.media} controls src={media.url} />
            : media ? <img className={styles.media} alt={media.name} src={media.url} /> : "请选择素材"}
        </div>
      </section>
      <section className={styles.panel}>
        <div className={styles.panelHeading}>
          <h2>创意拆解</h2>
          <span className={styles.hint}>{media?.sample ? "示例分析 · 可编辑" : "手动标注"}</span>
        </div>
        <div className={styles.notes}>
          {sample.map(({ label }, index) => (
            <label key={label}>
              {label}
              <Input.TextArea rows={2} value={notes[index]} placeholder={"记录" + label}
                onChange={(event) => setNotes(notes.map((value, i) => index === i ? event.target.value : value))} />
            </label>
          ))}
        </div>
        {media?.sample && <p className={styles.idea}><ScanLine size={18} />{ideas[platform]}</p>}
        <Link className={styles.next} to={"/ads/recommendation" + search}>查看投放推荐 <ArrowRight size={16} /></Link>
      </section>
    </>
  );
}
