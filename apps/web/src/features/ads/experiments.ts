import { samePeriod, samePlacement, type Plan } from "./delivery";
import { sameAdvertiser } from "@ecomgen/contracts";

/** 每组受众各自做一次不放回随机分桶，记录完整分配清单，刷新时不重抽。 */
function shuffle() {
  const buckets = Array.from({ length: 100 }, (_, i) => i);
  for (let i = buckets.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [buckets[i], buckets[j]] = [buckets[j]!, buckets[i]!];
  }
  return buckets;
}

/** 以一个计划为母版，四格只改变素材和受众，不继承报表或审核结果。 */
export function crossDrafts(base: Plan, other: string, first: string, second: string): Plan[] {
  const audiences = [first.trim(), second.trim()];
  if (other === base.creativeId || !other || !separate(audiences)) throw Error("请选择不同素材并填写两组互斥受众");
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  return audiences.flatMap((audience, i) => {
    const buckets = shuffle();
    return (["A", "B"] as const).map((arm, j): Plan => ({
      ...base, id: crypto.randomUUID(), status: "草稿", audience, name: base.name + " · " + arm + (i+1) + " " + audience,
      creativeId: j ? other : base.creativeId, clipJobId: undefined, annotations: j ? undefined : base.annotations,
      report: undefined, automation: undefined, note: undefined, material: undefined, iterations: undefined,
      experiment: { id, createdAt, arm, group: i === 0 ? 1 : 2, checked: false,
        buckets: buckets.slice(j*50, j*50+50).sort((a,b) => a-b) },
    }));
  });
}

function separate(audiences: string[]) {
  const [left, right] = audiences.map(a => a.split(/[，,、;；|]/).map(t => t.trim().toLowerCase()));
  return audiences.every(a => !!a && !/不限|全人群|全部人群|智能拓展/.test(a)) && !left!.some(t => right!.includes(t));
}

/** 先检验四格设计，再按各层方向判断。两组方向相反不能合并成素材或受众结论。 */
export function crossResult(plan: Plan, plans: Plan[]) {
  const cells = plans.filter(p => p.experiment && p.experiment.id === plan.experiment?.id)
    .sort((a,b) => a.experiment!.group - b.experiment!.group || a.experiment!.arm.localeCompare(b.experiment!.arm));
  const stop = (reason: string) => ({ cells, ready: false, mixed: false, reason });
  if (cells.length !== 4 || cells.map(p => p.experiment!.arm + p.experiment!.group).join() !== "A1,B1,A2,B2") {
    return stop("组合缺失或重复，请补齐两条素材 × 两组受众");
  }
  const [a,b,c,d] = cells as [Plan,Plan,Plan,Plan];
  if (a.creativeId === b.creativeId || a.creativeId !== c.creativeId || b.creativeId !== d.creativeId ||
    a.audience !== b.audience || c.audience !== d.audience || !separate([a.audience,c.audience])) {
    return stop("素材错配或受众混杂，请拆分后补测");
  }
  if (!a.business?.product.trim() || !a.business.destination.trim() || !a.placement || cells.some(p =>
    !sameAdvertiser(p, a) || p.copy !== a.copy || p.goal !== a.goal || p.budget !== a.budget ||
    p.startDate !== a.startDate || p.endDate !== a.endDate || !samePlacement(a.placement,p.placement) ||
    p.business?.product !== a.business?.product || p.business?.destination !== a.business?.destination ||
    p.business?.price !== a.business?.price)) return stop("请补齐并统一商品、价格、落地页、文案、账户、预算、日期与版位");
  for (const pair of [[a,b],[c,d]]) {
    if (new Set(pair.flatMap(p => p.experiment!.buckets)).size !== 100) return stop("随机分桶有重叠，重新分组补测");
  }
  if (cells.some(p => !p.experiment!.checked)) return stop("受众可能混杂，需核实互斥和实际随机分流");
  if (cells.some(p => !p.report?.daily || !a.report || !samePeriod(p.report, a.report))) return stop("请补齐四格同日期、同归因口径的日报");
  if (cells.some(p => p.report!.views < 1000)) return stop("样本稀疏，每格至少补足 1000 次曝光");
  const rate = (p: Plan) => 100 * p.report!.clicks / p.report!.views;
  const direction = (x: number) => Math.abs(x) >= 0.5 - 1e-9 ? Math.sign(x) : 0;
  const creative = [direction(rate(b)-rate(a)), direction(rate(d)-rate(c))];
  const audience = [direction(rate(c)-rate(a)), direction(rate(d)-rate(b))];
  const signals = [];
  if (creative[0] && creative[0] === creative[1]) signals.push("两组受众均为素材 " + (creative[0] > 0 ? "B" : "A") + " 点击率较高");
  if (audience[0] && audience[0] === audience[1]) signals.push("两条素材均为受众 " + (audience[0] > 0 ? "2" : "1") + " 点击率较高");
  const mixed = creative[0]! * creative[1]! < 0 || audience[0]! * audience[1]! < 0;
  return { cells, ready: true, mixed, reason: mixed ? "分层方向相反，优先复测素材与人群匹配" :
    signals.join("，") || "未发现跨层一致且相差至少 0.5 个百分点的信号，继续补测" };
}
