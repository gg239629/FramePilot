import { requestSignal } from "./abort.js";
import { ProviderError, type ProviderConnection } from "./openai-compatible.js";

export interface EmbeddingRequest {
  model: string;
  texts: string[];
  dimensions?: number;
  signal?: AbortSignal;
}

export interface EmbeddingResult {
  model: string;
  dimensions: number;
  vectors: number[][];
}

/**
 * OpenAI 兼容 Embeddings 适配器：POST {baseUrl}/embeddings。
 * 探测只调用零费用 GET {baseUrl}/models，不触发计费向量计算。
 */
export class OpenAiCompatibleEmbeddingProvider {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  public constructor(connection: ProviderConnection & { fetchImpl?: typeof fetch }) {
    this.baseUrl = connection.baseUrl.replace(/\/+$/, "");
    this.apiKey = connection.apiKey;
    this.fetchImpl = connection.fetchImpl ?? fetch;
  }

  public async embed(input: EmbeddingRequest): Promise<EmbeddingResult> {
    if (input.texts.length === 0) {
      return { model: input.model, dimensions: input.dimensions ?? 0, vectors: [] };
    }
    const payload: Record<string, unknown> = {
      model: input.model,
      input: input.texts,
    };
    if (input.dimensions && input.dimensions > 0) {
      payload.dimensions = input.dimensions;
    }
    const response = await this.fetchImpl(`${this.baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: requestSignal(input.signal, 30_000),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new ProviderError(`Embedding 服务返回 HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}`, response.status);
    }
    const body = (await response.json()) as { data?: Array<{ index?: number; embedding?: number[] }> };
    const rows = Array.isArray(body.data) ? [...body.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)) : [];
    if (rows.length !== input.texts.length) {
      throw new ProviderError(`Embedding 返回向量数量与输入不匹配（期望 ${input.texts.length}，实际 ${rows.length}）`, 502);
    }
    const vectors: number[][] = [];
    let resolvedDimensions = input.dimensions ?? 0;
    for (const row of rows) {
      if (!Array.isArray(row.embedding) || row.embedding.length === 0 || row.embedding.some((n) => typeof n !== "number" || !Number.isFinite(n))) {
        throw new ProviderError("Embedding 服务返回了非法的向量数据", 502);
      }
      if (resolvedDimensions === 0) resolvedDimensions = row.embedding.length;
      if (row.embedding.length !== resolvedDimensions) {
        throw new ProviderError(`Embedding 向量维度不一致（期望 ${resolvedDimensions}，实际 ${row.embedding.length}）`, 502);
      }
      vectors.push(row.embedding);
    }
    return { model: input.model, dimensions: resolvedDimensions, vectors };
  }

  public async probe(signal?: AbortSignal): Promise<{ latencyMs: number; models: string[] | null }> {
    const started = Date.now();
    const response = await this.fetchImpl(`${this.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
      signal: requestSignal(signal, 10_000),
    });
    const latencyMs = Date.now() - started;
    if (!response.ok) {
      throw new ProviderError(`Embedding 连通性探测失败：HTTP ${response.status}`, response.status);
    }
    const body = (await response.json().catch(() => ({}))) as { data?: Array<{ id?: string }> };
    const models = Array.isArray(body.data)
      ? body.data.map((item) => item.id).filter((id): id is string => typeof id === "string" && id.length > 0)
      : null;
    return { latencyMs, models };
  }
}
