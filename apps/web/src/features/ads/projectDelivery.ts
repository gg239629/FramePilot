import { useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../../api/client";
import type { components } from "../../api/schema";
import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { API_BASE_URL } from "../../config/env";
import { loadProjectTvcState } from "../workbench/tvcStore";
import { readPlans, type Creative, type Plan } from "./delivery";

export type Workspace = components["schemas"]["DeliveryWorkspace"];
export type Film = components["schemas"]["FilmList"]["items"][number];
const pending = new Map<string, Promise<Workspace>>();

/** 只使用 API 文件引用。浏览器临时地址不进入 Worker。 */
export function videoSource(url?: string) {
  const match = url?.match(/\/files\/(assets|canvas)\/([a-f0-9-]{36})(?:[?#].*)?$/i);
  if (!match) return;
  return { kind: match[1] === "assets" ? "asset" as const : "canvas" as const, id: match[2]! };
}

export function useFilms(projectId?: string) {
  return useQuery({
    queryKey: ["films", projectId],
    enabled: !!projectId,
    queryFn: () => unwrap(api.GET("/projects/{projectId}/films", { params: { path: { projectId: projectId! } } })),
    refetchInterval: query => query.state.data?.items.some(item => ["QUEUED", "RUNNING"].includes(item.status)) ? 1500 : false,
  });
}

/** 用任务 ID 固定版本，另一台浏览器无需原画布即可回看。 */
export function mediaForPlans(live: Creative[], films: Film[]) {
  const result: Creative[] = films.filter(f => f.status === "SUCCEEDED" && f.hash).map(f => ({
    id: "film:" + f.id, name: f.name + " · 成片 " + f.hash!.slice(0, 8),
    video: true, url: API_BASE_URL + "/files/canvas/" + f.id,
  }));
  for (const item of live) {
    const source = item.shotId && videoSource(item.url);
    if (source && source.kind === "asset") continue;
    const id = source && source.kind === "canvas" ? item.id + "@" + source.id : item.id;
    result.push({ ...item, id });
  }
  return result;
}

/** 历史镜头仅供回看，不能绕过当前评审重新开投。 */
export function historicalClip(plan: Plan): Creative | undefined {
  if (!plan.clipJobId) return;
  return { id: plan.creativeId, name: "历史镜头 · " + plan.clipJobId.slice(0, 8), video: true,
    url: API_BASE_URL + "/files/canvas/" + plan.clipJobId };
}

export function pinMedia(plans: Plan[], creatives: Creative[]) {
  const byId = new Map(creatives.map(item => [item.id, item]));
  const pinned = plans.map(plan => {
    const item = byId.get(plan.creativeId);
    const clipJobId = plan.creativeId.startsWith("clip:") ? videoSource(item?.url)?.id ?? plan.clipJobId : undefined;
    return clipJobId === plan.clipJobId ? plan : { ...plan, clipJobId };
  });
  return pinned.every((plan, index) => plan === plans[index]) ? plans : pinned;
}

/** 写请求按当前编辑会话串行提交，跳回策划页后先等待在途写入。 */
export function persistDelivery(projectId: string, previous: Promise<Workspace>, plans: Plan[], source: "edit" | "csv" | "migration") {
  const saving = previous.then(({ revision }) => unwrap(api.PUT("/projects/{projectId}/delivery", {
    params: { path: { projectId } }, body: { revision, plans, source },
  })));
  pending.set(projectId, saving);
  const clear = () => { if (pending.get(projectId) === saving) pending.delete(projectId); };
  void saving.then(clear, clear);
  return saving;
}

export function useProjectDelivery(project?: ProjectDetail) {
  const projectId = project?.id;
  return useQuery({
    queryKey: ["project-delivery", projectId], enabled: !!projectId,
    gcTime: 0, retry: false, refetchOnWindowFocus: false,
    queryFn: async () => {
      if (!project || !projectId) throw Error("项目未加载");
      await pending.get(projectId);
      const snapshot = await unwrap(api.GET("/projects/{projectId}/delivery", { params: { path: { projectId } } }));
      if (snapshot.revision) return snapshot;
      const legacy = readPlans(projectId);
      if (!legacy.length) return snapshot;
      const clips = new Map<string, string>();
      for (const version of loadProjectTvcState(project).versions) {
        for (const shot of version.shots) {
          const ref = videoSource(shot.videoUrl);
          if (ref?.kind === "canvas") clips.set("clip:" + version.id + ":" + shot.id, ref.id);
        }
      }
      const plans = legacy.map(plan => ({ ...plan, clipJobId: plan.clipJobId ?? clips.get(plan.creativeId) }));
      return persistDelivery(projectId, Promise.resolve(snapshot), plans, "migration");
    },
  });
}
