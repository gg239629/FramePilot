import { InputNumber } from "antd";
import { useState } from "react";
import { Link, useLocation } from "react-router";
import { ArrowRight } from "lucide-react";
import type { Media, Platform } from "./AdsPage";
import styles from "./AdsPage.module.css";

const scenarios = {
  抖音: { goal: "商品点击", metric: "点击率", names: ["通勤开场", "鞋面特写"], values: [3.2, 4.1], action: "固定后续镜头，对照两种开场，观察点击与成交是否同步变化。" },
  小红书: { goal: "笔记收藏", metric: "收藏成本", names: ["穿搭分享", "选鞋指南"], values: [3.8, 2.6], action: "固定封面和正文，测试体验分享与选购指南两种标题。" },
  快手: { goal: "商品成交", metric: "成交成本", names: ["实拍演示", "商品特写"], values: [28, 34], action: "固定商品和价格，比较两种展示方式的成交成本。" },
};

export function Recommendation({ platform, media }: { platform: Platform; media?: Media }) {
  const [budget, setBudget] = useState(600);
  const { search } = useLocation();
  const projectId = new URLSearchParams(search).get("project");
  const nextTarget = projectId
    ? `/projects/${encodeURIComponent(projectId)}?mode=tvc&view=shots`
    : "/";
  const scenario = scenarios[platform];
  const first = Math.floor(budget * 50) / 100;
  return (
    <>
      <section className={styles.panel}>
        <div className={styles.panelHeading}>
          <h2>{platform} · {scenario.goal}</h2>
          <span className={styles.hint}>{media?.sample ? "模拟投放数据" : "暂无投放数据"}</span>
        </div>
        {media?.sample ? (
          <div className={styles.chart}>
            <h3>{scenario.metric}</h3>
            {scenario.values.map((value, i) => (
              <div key={i} className={styles.bar}>
                <span>{scenario.names[i]}</span>
                <div><span style={{ width: (value / Math.max(...scenario.values) * 100) + "%" }} /></div>
                <strong>{value}{platform === "抖音" ? "%" : " 元"}</strong>
              </div>
            ))}
            <p className={styles.idea}>{scenario.action}</p>
          </div>
        ) : <p className={styles.hint}>当前素材尚无可对比的报表。可以先设置测试预算。</p>}
      </section>
      <section className={styles.panel}>
        <div className={styles.panelHeading}>
          <h2>对照测试预算</h2>
          <span className={styles.hint}>两版均分 · 仅用于规划</span>
        </div>
        <div className={styles.budget}>
          <label>总预算（元）
            <InputNumber aria-label="总预算（元）" min={0} max={10000000} precision={2} value={budget}
              onChange={(value) => setBudget(value ?? 0)} />
          </label>
          <div><span>A 版 · {media?.sample ? scenario.names[0] : "原素材"}</span><strong>¥ {first.toFixed(2)}</strong></div>
          <div><span>B 版 · {media?.sample ? scenario.names[1] : "新素材"}</span><strong>¥ {(budget - first).toFixed(2)}</strong></div>
        </div>
        <p className={styles.hint}>固定受众、版位和测试时段。达到预算上限后复盘，样本不足时继续观察。</p>
        <Link className={styles.next} to={nextTarget}>
          {projectId ? "回工作台生成下一版视频" : "前往工作台生成视频"} <ArrowRight size={16} />
        </Link>
      </section>
    </>
  );
}
