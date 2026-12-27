import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_BASE_URL } from "../../config/env";
import { api, unwrap } from "../client";
import { qk } from "../queryKeys";
import type { components } from "../schema.d.ts";

export type KnowledgeDocument = components["schemas"]["KnowledgeDocument"];
export type CreateKnowledgeDocumentInput = components["schemas"]["CreateKnowledgeDocumentInput"];
export type UpdateKnowledgeDocumentInput = components["schemas"]["UpdateKnowledgeDocumentInput"];
export type KnowledgeSearchInput = components["schemas"]["KnowledgeSearchInput"];
export type KnowledgeSearchResult = components["schemas"]["KnowledgeSearchResult"];

export function useKnowledgeDocuments(projectId: string | undefined) {
  return useQuery({
    queryKey: projectId ? qk.knowledgeDocuments(projectId) : ["knowledge", "none"],
    queryFn: () => unwrap(api.GET("/projects/{projectId}/knowledge-documents", { params: { path: { projectId: projectId! } } })),
    enabled: Boolean(projectId),
  });
}

export function useCreateKnowledgeDocument(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateKnowledgeDocumentInput) =>
      unwrap(api.POST("/projects/{projectId}/knowledge-documents", { params: { path: { projectId } }, body })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.knowledgeDocuments(projectId) });
    },
  });
}

export function useUploadKnowledgeFile(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      file: File;
      category: CreateKnowledgeDocumentInput["category"];
      sourceTitle?: string;
      productId?: string;
      brandId?: string;
      platform?: string;
    }): Promise<KnowledgeDocument> => {
      const form = new FormData();
      form.append("file", input.file);
      form.append("category", input.category);
      if (input.sourceTitle) form.append("sourceTitle", input.sourceTitle);
      if (input.productId) form.append("productId", input.productId);
      if (input.brandId) form.append("brandId", input.brandId);
      if (input.platform) form.append("platform", input.platform);
      const response = await fetch(`${API_BASE_URL}/projects/${projectId}/knowledge-documents`, {
        method: "POST",
        body: form,
      });
      if (!response.ok) {
        const err = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(err.error?.message ?? `资料导入失败（HTTP ${response.status}）`);
      }
      return (await response.json()) as KnowledgeDocument;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.knowledgeDocuments(projectId) });
    },
  });
}

export function useUpdateKnowledgeDocument(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ documentId, body }: { documentId: string; body: UpdateKnowledgeDocumentInput }) =>
      unwrap(api.PATCH("/knowledge-documents/{documentId}", { params: { path: { documentId } }, body })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.knowledgeDocuments(projectId) });
      void queryClient.invalidateQueries({ queryKey: qk.creativeRuns(projectId) });
    },
  });
}

export function useSearchKnowledge(projectId: string) {
  return useMutation({
    mutationFn: (body: KnowledgeSearchInput) =>
      unwrap(api.POST("/projects/{projectId}/knowledge-search", { params: { path: { projectId } }, body })),
  });
}

export function useReindexKnowledge(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { providerId: string; modelId: string }) =>
      unwrap(api.POST("/projects/{projectId}/knowledge-reindex", { params: { path: { projectId } }, body })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.knowledgeDocuments(projectId) });
    },
  });
}
