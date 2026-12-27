import { describe, expect, it, vi } from "vitest";
import { OpenAiCompatibleEmbeddingProvider } from "./embeddings.js";

describe("OpenAiCompatibleEmbeddingProvider", () => {
  it("requests /embeddings and validates uniform vector dimensions", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      data: [
        { index: 0, embedding: [0.1, 0.2, 0.3, 0.4] },
        { index: 1, embedding: [0.5, 0.6, 0.7, 0.8] },
      ],
    }), { status: 200, headers: { "content-type": "application/json" } }));

    const provider = new OpenAiCompatibleEmbeddingProvider({
      baseUrl: "https://embed.example.test/v1",
      apiKey: "secret-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const result = await provider.embed({ model: "text-embedding-3-small", texts: ["白色耳机", "触控播放"], dimensions: 4 });
    expect(result.dimensions).toBe(4);
    expect(result.vectors).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://embed.example.test/v1/embeddings");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret-key");
  });

  it("rejects mismatched embedding dimensions", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      data: [{ index: 0, embedding: [0.1, 0.2] }],
    }), { status: 200 }));

    const provider = new OpenAiCompatibleEmbeddingProvider({
      baseUrl: "https://embed.example.test/v1",
      apiKey: "secret-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(provider.embed({ model: "text-embedding-3-small", texts: ["test"], dimensions: 4 })).rejects.toThrow(/维度/);
  });
});
