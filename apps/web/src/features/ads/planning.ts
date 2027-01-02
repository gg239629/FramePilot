import { accountFor, money, type Account, type BusinessGoal, type Placement, type Report } from "./delivery";

/** 价格、成本、利润按分计算，避免小数误差影响可用广告费。 */
export function economics(goal: BusinessGoal) {
  if (goal.price === null || goal.cost === null || goal.profit === null) return undefined;
  const cents = (amount: number) => Math.round(amount * 100);
  const margin = (cents(goal.price) - cents(goal.cost)) / 100;
  const allowance = (cents(margin) - cents(goal.profit)) / 100;
  return { margin, allowance, roas: allowance > 0 ? goal.price / allowance : undefined };
}

export function estimatedProfit(goal: BusinessGoal, report: Report) {
  if (goal.cost === null || report.orders === null || report.sales === null || report.refund == null ||
      report.daily?.some(day => !day.attributed)) return undefined;
  const cents = (value: number) => Math.round(value * 100);
  return (cents(report.sales) - cents(report.refund) - report.orders * cents(goal.cost) - cents(report.spend)) / 100;
}

export function recommend(product: string, account: Account, channel: Placement["channel"], target: number | null, goal: string) {
  const platform = accountFor(account).platform;
  const category = /耳机|音箱/.test(product) ? "audio" : /鞋|跑步/.test(product) ? "sport" :
    /相机|微单/.test(product) ? "camera" : /香水|香氛/.test(product) ? "scent" : "other";
  const audiences = {
    audio: "通勤族、播客听众、办公人群", sport: "跑步爱好者、户外运动人群",
    camera: "街头摄影、旅行记录爱好者", scent: "香氛爱好者、礼物选购人群",
    other: product + "相关兴趣人群",
  };
  const keywords = { audio: "通勤耳机、办公耳机", sport: "越野跑鞋、户外跑步",
    camera: "街拍相机、旅行微单", scent: "日常香水、送礼香水", other: product + "推荐、" + product + "测评" };
  const audience = channel === "智能投放" ? "平台智能定向" : audiences[category];
  const time = channel === "智能投放" ? "全天" : category === "audio" ? "07:00–10:00、17:00–21:00" : "18:00–23:00";
  const terms = channel === "搜索" ? keywords[category] : "";
  const bidding = goal === "获取点击" ? "最大点击" : goal === "品牌曝光" ? "按曝光出价" : target ? "目标成本" : "最大转化";
  const reason = channel === "智能投放" ? "先让平台探索受众，积累成交数据后再缩小范围。" :
    channel === "搜索" ? "先测试品类词和使用场景词，再按成交成本筛选。" :
    "用商品使用场景匹配人群，优先测试相关时段，再对比全天表现。";
  return { audience, time, keywords: terms, bidding, reason: goal === "商品成交" ? reason : "先按" + goal + "目标测试素材和时段，再比较单位成本。",
    caption: platform + " · " + channel + (target ? " · 每单目标 " + money(target) : "") };
}
