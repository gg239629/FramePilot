import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../client";
import { qk } from "../queryKeys";
import type { components } from "../schema.d.ts";

export type CreativeRun = components["schemas"]["CreativeRun"];
export type CreativeSnapshot = components["schemas"]["CreativeSnapshot"];
export type CreateCreativeRunInput = components["schemas"]["CreateCreativeRunInput"];
export type ConfirmCreativeRunInput = components["schemas"]["ConfirmCreativeRunInput"];
export type RepairCreativeRunInput = components["schemas"]["RepairCreativeRunInput"];
export type PatchCreativeRunShotInput = components["schemas"]["PatchCreativeRunShotInput"];

export function useCreativeRuns(projectId: string | undefined) {
  return useQuery({
    queryKey: projectId ? qk.creativeRuns(projectId) : ["creative-runs", "none"],
    queryFn: () => unwrap(api.GET("/projects/{projectId}/creative-runs", { params: { path: { projectId: projectId! } } })),
    enabled: Boolean(projectId),
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      return items.some((run) => run.status === "QUEUED" || run.status === "RUNNING") ? 2000 : false;
    },
  });
}

export function useCreativeRun(runId: string | undefined) {
  return useQuery({
    queryKey: runId ? qk.creativeRun(runId) : ["creative-run", "none"],
    queryFn: () => unwrap(api.GET("/creative-runs/{runId}", { params: { path: { runId: runId! } } })),
    enabled: Boolean(runId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "QUEUED" || status === "RUNNING" ? 2000 : false;
    },
  });
}

export function useCreateCreativeRun(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateCreativeRunInput) =>
      unwrap(api.POST("/projects/{projectId}/creative-runs", { params: { path: { projectId } }, body })),
    onSuccess: (run) => {
      void queryClient.invalidateQueries({ queryKey: qk.creativeRuns(projectId) });
      queryClient.setQueryData(qk.creativeRun(run.id), run);
    },
  });
}

export function useConfirmCreativeRun(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ runId, body }: { runId: string; body: ConfirmCreativeRunInput }) =>
      unwrap(api.POST("/creative-runs/{runId}/confirm", { params: { path: { runId } }, body })),
    onSuccess: (run) => {
      void queryClient.invalidateQueries({ queryKey: qk.creativeRuns(projectId) });
      queryClient.setQueryData(qk.creativeRun(run.id), run);
    },
  });
}

export function usePauseCreativeRun(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) =>
      unwrap(api.POST("/creative-runs/{runId}/pause", { params: { path: { runId } } })),
    onSuccess: (run) => {
      void queryClient.invalidateQueries({ queryKey: qk.creativeRuns(projectId) });
      queryClient.setQueryData(qk.creativeRun(run.id), run);
    },
  });
}

export function useResumeCreativeRun(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) =>
      unwrap(api.POST("/creative-runs/{runId}/resume", { params: { path: { runId } } })),
    onSuccess: (run) => {
      void queryClient.invalidateQueries({ queryKey: qk.creativeRuns(projectId) });
      queryClient.setQueryData(qk.creativeRun(run.id), run);
    },
  });
}

export function useCancelCreativeRun(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) =>
      unwrap(api.POST("/creative-runs/{runId}/cancel", { params: { path: { runId } } })),
    onSuccess: (run) => {
      void queryClient.invalidateQueries({ queryKey: qk.creativeRuns(projectId) });
      queryClient.setQueryData(qk.creativeRun(run.id), run);
    },
  });
}

export function useRepairCreativeRun(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ runId, body }: { runId: string; body: RepairCreativeRunInput }) =>
      unwrap(api.POST("/creative-runs/{runId}/repair", { params: { path: { runId } }, body })),
    onSuccess: (run) => {
      void queryClient.invalidateQueries({ queryKey: qk.creativeRuns(projectId) });
      queryClient.setQueryData(qk.creativeRun(run.id), run);
    },
  });
}

export function usePatchCreativeRunShot(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ runId, shotId, body }: { runId: string; shotId: string; body: PatchCreativeRunShotInput }) =>
      unwrap(api.PATCH("/creative-runs/{runId}/shots/{shotId}", { params: { path: { runId, shotId } }, body })),
    onSuccess: (run) => {
      void queryClient.invalidateQueries({ queryKey: qk.creativeRuns(projectId) });
      queryClient.setQueryData(qk.creativeRun(run.id), run);
    },
  });
}
