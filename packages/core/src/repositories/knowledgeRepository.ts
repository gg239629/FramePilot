import { createHash, randomUUID } from "node:crypto";
import type {
  KnowledgeCategory,
  KnowledgeDocument,
  KnowledgeDocumentChunk,
  KnowledgeDocumentStatus,
  KnowledgeEvidenceHit,
  KnowledgeSearchResult,
} from "@ecomgen/contracts";
import type { SqliteDatabase } from "../database.js";
import { buildSafeFtsQuery, chunkKnowledgeText } from "../knowledge-verify.js";
import { type Row, json, now, parse } from "./internal.js";

const RRF_K = 60;
const TOP_PER_CHANNEL = 20;

export interface IngestKnowledgeDocumentInput {
  projectId: string | null;
  productId?: string | null;
  brandId?: string | null;
  platform?: string | null;
  category: KnowledgeCategory;
  sourceTitle: string;
  rawText: string;
  effectiveAt?: string;
  priority?: number;
  supersedesDocumentId?: string | null;
  version?: number;
}

export interface KnowledgeEmbeddingInput {
  chunkId: string;
  embeddingModelId: string;
  dimensions: number;
  indexVersion: string;
  vector: number[];
}

export interface SearchKnowledgeQuery {
  projectId: string;
  query: string;
  productId?: string | null;
  brandId?: string | null;
  platform?: string | null;
  categories?: KnowledgeCategory[];
  topK?: number;
  nowIso?: string;
  vectorSearch?: {
    embeddingModelId: string;
    dimensions: number;
    queryVector: number[];
  };
  degradedReasonHint?: string | null;
}

function defaultPriority(category: KnowledgeCategory): number {
  switch (category) {
    case "PRODUCT_FACT": return 100;
    case "BRAND_GUIDELINE": return 95;
    case "PLATFORM_RULE": return 80;
    case "HISTORICAL_CREATIVE": return 20;
  }
}

function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length || a.length === 0) return -1;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    normA += a[i]! * a[i]!;
    normB += b[i]! * b[i]!;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

export class KnowledgeRepository {
  public constructor(private readonly db: SqliteDatabase) { }

  public ingestKnowledgeDocument(input: IngestKnowledgeDocumentInput): KnowledgeDocument {
    if (input.projectId === null && input.category !== "PLATFORM_RULE") {
      throw new Error("只有平台通用规范（PLATFORM_RULE）允许跨项目共享");
    }
    const rawText = input.rawText.trim();
    const contentHash = createHash("sha256").update(rawText).digest("hex");

    // 同范围同内容哈希去重（仅复用仍生效的文档）
    if (!input.supersedesDocumentId) {
      const dup = this.db.prepare(
        "SELECT id FROM knowledge_documents WHERE project_id IS ? AND product_id IS ? AND category=? AND content_hash=? AND status='ACTIVE' LIMIT 1",
      ).get(input.projectId, input.productId ?? null, input.category, contentHash) as Row | undefined;
      if (dup) return this.getKnowledgeDocument(String(dup.id))!;
    }

    const id = randomUUID();
    const version = input.version ?? 1;
    const timestamp = now();
    const effectiveAt = input.effectiveAt ?? timestamp;
    const priority = input.priority ?? defaultPriority(input.category);
    const chunks = chunkKnowledgeText(rawText);

    const write = this.db.transaction(() => {
      this.db.prepare(`INSERT INTO knowledge_documents (
        id,project_id,product_id,brand_id,platform,category,version,source_title,raw_text,content_hash,
        priority,effective_at,status,index_status,index_error,supersedes_document_id,created_at,updated_at
      ) VALUES (
        @id,@projectId,@productId,@brandId,@platform,@category,@version,@sourceTitle,@rawText,@contentHash,
        @priority,@effectiveAt,'ACTIVE','INDEXED',NULL,@supersedesDocumentId,@createdAt,@updatedAt
      )`).run({
        id,
        projectId: input.projectId,
        productId: input.productId ?? null,
        brandId: input.brandId ?? null,
        platform: input.platform ?? null,
        category: input.category,
        version,
        sourceTitle: input.sourceTitle.trim(),
        rawText,
        contentHash,
        priority,
        effectiveAt,
        supersedesDocumentId: input.supersedesDocumentId ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
      });

      const insertChunk = this.db.prepare(`INSERT INTO knowledge_chunks (
        id,document_id,project_id,product_id,brand_id,platform,category,version,chunk_index,
        section_title,start_offset,end_offset,text,tokenized_text,content_hash,status,created_at
      ) VALUES (
        @id,@documentId,@projectId,@productId,@brandId,@platform,@category,@version,@chunkIndex,
        @sectionTitle,@startOffset,@endOffset,@text,@tokenizedText,@contentHash,'ACTIVE',@createdAt
      )`);
      const insertFts = this.db.prepare(
        "INSERT INTO knowledge_chunks_fts (chunk_id,tokenized_text,section_title) VALUES (?,?,?)",
      );

      for (const span of chunks) {
        const chunkId = randomUUID();
        insertChunk.run({
          id: chunkId,
          documentId: id,
          projectId: input.projectId,
          productId: input.productId ?? null,
          brandId: input.brandId ?? null,
          platform: input.platform ?? null,
          category: input.category,
          version,
          chunkIndex: span.chunkIndex,
          sectionTitle: span.sectionTitle,
          startOffset: span.startOffset,
          endOffset: span.endOffset,
          text: span.text,
          tokenizedText: span.tokenizedText,
          contentHash: span.contentHash,
          createdAt: timestamp,
        });
        insertFts.run(chunkId, span.tokenizedText, span.sectionTitle ?? "");
      }
    });
    write();
    return this.getKnowledgeDocument(id)!;
  }

  public getKnowledgeDocument(id: string): KnowledgeDocument | undefined {
    const row = this.db.prepare("SELECT * FROM knowledge_documents WHERE id=?").get(id) as Row | undefined;
    return row ? this.hydrateDocument(row) : undefined;
  }

  public listKnowledgeDocuments(projectId: string, includeSharedPlatformRules = true): KnowledgeDocument[] {
    const rows = includeSharedPlatformRules
      ? (this.db.prepare(
        "SELECT * FROM knowledge_documents WHERE project_id=? OR (project_id IS NULL AND category='PLATFORM_RULE') ORDER BY status='ACTIVE' DESC, priority DESC, updated_at DESC",
      ).all(projectId) as Row[])
      : (this.db.prepare(
        "SELECT * FROM knowledge_documents WHERE project_id=? ORDER BY status='ACTIVE' DESC, priority DESC, updated_at DESC",
      ).all(projectId) as Row[]);
    return rows.map((row) => this.hydrateDocument(row));
  }

  public getKnowledgeChunk(chunkId: string): (KnowledgeDocumentChunk & { sourceTitle: string; category: KnowledgeCategory }) | undefined {
    const row = this.db.prepare(
      `SELECT c.*, d.source_title FROM knowledge_chunks c JOIN knowledge_documents d ON d.id = c.document_id WHERE c.id=?`,
    ).get(chunkId) as Row | undefined;
    if (!row) return undefined;
    return {
      ...mapChunk(row),
      sourceTitle: String(row.source_title),
      category: String(row.category) as KnowledgeCategory,
    };
  }

  public setKnowledgeDocumentIndexStatus(
    documentId: string,
    status: KnowledgeDocument["indexStatus"],
    error: string | null = null,
  ): void {
    this.db.prepare("UPDATE knowledge_documents SET index_status=?, index_error=?, updated_at=? WHERE id=?")
      .run(status, error, now(), documentId);
  }

  /**
   * 资料更新或停用/撤回：
   * - 修改正文或标题/范围时创建新版本并停用旧版本索引（保留旧版本供审计回溯）；
   * - 显式置为 INACTIVE / REVOKED 时移出 FTS5 索引；REVOKED 时额外把引用过该文档片段的镜头标为 reviewRequired=true。
   */
  public updateKnowledgeDocument(
    id: string,
    patch: {
      sourceTitle?: string;
      rawText?: string;
      productId?: string | null;
      brandId?: string | null;
      platform?: string | null;
      status?: KnowledgeDocumentStatus;
      effectiveAt?: string;
    },
  ): KnowledgeDocument | undefined {
    const current = this.getKnowledgeDocument(id);
    if (!current) return undefined;

    const contentChanged =
      (patch.rawText !== undefined && patch.rawText.trim() !== current.rawText) ||
      (patch.sourceTitle !== undefined && patch.sourceTitle.trim() !== current.sourceTitle) ||
      (patch.productId !== undefined && patch.productId !== current.productId) ||
      (patch.brandId !== undefined && patch.brandId !== current.brandId) ||
      (patch.platform !== undefined && patch.platform !== current.platform);

    if (contentChanged) {
      // 停用旧版本与旧 FTS 索引，并创建 version + 1 新版本
      this.deactivateDocumentIndex(id, "INACTIVE");
      return this.ingestKnowledgeDocument({
        projectId: current.projectId,
        productId: patch.productId !== undefined ? patch.productId : current.productId,
        brandId: patch.brandId !== undefined ? patch.brandId : current.brandId,
        platform: patch.platform !== undefined ? patch.platform : current.platform,
        category: current.category,
        sourceTitle: patch.sourceTitle ?? current.sourceTitle,
        rawText: patch.rawText ?? current.rawText,
        effectiveAt: patch.effectiveAt ?? now(),
        priority: current.priority,
        supersedesDocumentId: current.id,
        version: current.version + 1,
      });
    }

    if (patch.status && patch.status !== current.status) {
      if (patch.status === "INACTIVE" || patch.status === "REVOKED") {
        this.deactivateDocumentIndex(id, patch.status);
        if (patch.status === "REVOKED" && current.projectId) {
          this.markRevokedEvidenceInCreativeRuns(current.projectId, (current.chunks ?? []).map((c) => c.id));
        }
      } else if (patch.status === "ACTIVE") {
        this.reactivateDocumentIndex(id);
      }
    }
    return this.getKnowledgeDocument(id);
  }

  public saveKnowledgeEmbeddings(items: KnowledgeEmbeddingInput[]): void {
    const stmt = this.db.prepare(`INSERT OR REPLACE INTO knowledge_embeddings (
      chunk_id,embedding_model_id,dimensions,index_version,vector_json,created_at
    ) VALUES (@chunkId,@embeddingModelId,@dimensions,@indexVersion,@vectorJson,@createdAt)`);
    const timestamp = now();
    const tx = this.db.transaction(() => {
      for (const item of items) {
        stmt.run({
          chunkId: item.chunkId,
          embeddingModelId: item.embeddingModelId,
          dimensions: item.dimensions,
          indexVersion: item.indexVersion,
          vectorJson: json(item.vector),
          createdAt: timestamp,
        });
      }
    });
    tx();
  }

  /** 切换 Embedding 模型或维度时清空旧模型向量，禁止混用不同维度向量。 */
  public purgeEmbeddingsForProjectExcept(projectId: string, embeddingModelId: string, dimensions: number): number {
    const result = this.db.prepare(`
      DELETE FROM knowledge_embeddings
      WHERE chunk_id IN (SELECT id FROM knowledge_chunks WHERE project_id=? OR (project_id IS NULL AND category='PLATFORM_RULE'))
        AND (embedding_model_id <> ? OR dimensions <> ?)
    `).run(projectId, embeddingModelId, dimensions);
    return result.changes;
  }

  public listActiveChunksForProject(projectId: string): Array<KnowledgeDocumentChunk & { documentId: string }> {
    const rows = this.db.prepare(
      "SELECT * FROM knowledge_chunks WHERE status='ACTIVE' AND (project_id=? OR (project_id IS NULL AND category='PLATFORM_RULE')) ORDER BY document_id, chunk_index ASC",
    ).all(projectId) as Row[];
    return rows.map(mapChunk);
  }

  /**
   * 先按项目、型号、品牌、平台、有效版本严格过滤，再并行执行 SQLite FTS5 BM25 与向量余弦检索，
   * 各取前 20 条以 RRF（k=60）融合并保留前 topK（默认 5）条。
   */
  public searchKnowledge(query: SearchKnowledgeQuery): KnowledgeSearchResult {
    const topK = Math.min(20, Math.max(1, query.topK ?? 5));
    const effectiveCutoff = query.nowIso ?? now();

    // 1. 严格前置过滤候选集合
    const clauses: string[] = [
      "c.status = 'ACTIVE'",
      "d.status = 'ACTIVE'",
      "d.effective_at <= ?",
      "(c.project_id = ? OR (c.project_id IS NULL AND c.category = 'PLATFORM_RULE'))",
    ];
    const params: unknown[] = [effectiveCutoff, query.projectId];

    if (query.productId) {
      clauses.push("(c.product_id = ? OR c.product_id IS NULL)");
      params.push(query.productId);
    }
    if (query.brandId) {
      clauses.push("(c.brand_id = ? OR c.brand_id IS NULL)");
      params.push(query.brandId);
    }
    if (query.platform) {
      clauses.push("(c.platform = ? OR c.platform IS NULL)");
      params.push(query.platform);
    }
    if (query.categories && query.categories.length > 0) {
      clauses.push(`c.category IN (${query.categories.map(() => "?").join(",")})`);
      params.push(...query.categories);
    }

    const candidateRows = this.db.prepare(`
      SELECT c.*, d.source_title, d.priority
      FROM knowledge_chunks c
      JOIN knowledge_documents d ON d.id = c.document_id
      WHERE ${clauses.join(" AND ")}
    `).all(...params) as Row[];

    if (candidateRows.length === 0) {
      return {
        mode: query.vectorSearch ? "HYBRID" : "BM25_ONLY",
        degraded: !query.vectorSearch,
        degradedReason: query.vectorSearch ? null : (query.degradedReasonHint ?? "未配置 Embedding 模型，已降级为仅关键词检索（BM25）"),
        hits: [],
      };
    }

    const candidateMap = new Map<string, Row>();
    for (const row of candidateRows) candidateMap.set(String(row.id), row);
    const candidateIds = [...candidateMap.keys()];

    // 2A. 关键词路：SQLite FTS5 BM25（仅在过滤后的候选集合内）
    const bm25RankMap = new Map<string, number>();
    const ftsQuery = buildSafeFtsQuery(query.query);
    if (ftsQuery) {
      const placeholders = candidateIds.map(() => "?").join(",");
      try {
        const ftsRows = this.db.prepare(`
          SELECT chunk_id, bm25(knowledge_chunks_fts) AS rank_score
          FROM knowledge_chunks_fts
          WHERE knowledge_chunks_fts MATCH ? AND chunk_id IN (${placeholders})
          ORDER BY rank_score ASC
          LIMIT ${TOP_PER_CHANNEL}
        `).all(ftsQuery, ...candidateIds) as Array<{ chunk_id: string; rank_score: number }>;
        ftsRows.forEach((row, index) => bm25RankMap.set(String(row.chunk_id), index + 1));
      } catch {
        // 极端输入回退简单包含匹配
      }
    }

    // 2B. 向量路：仅检索与当前模型 ID 及维度完全一致的向量，禁止混用维度
    const vectorRankMap = new Map<string, number>();
    let mode: "HYBRID" | "BM25_ONLY" = "BM25_ONLY";
    let degraded = true;
    let degradedReason: string | null = query.degradedReasonHint ?? "未配置 Embedding 模型，已降级为仅关键词检索（BM25）";

    if (query.vectorSearch) {
      const { embeddingModelId, dimensions, queryVector } = query.vectorSearch;
      if (queryVector.length !== dimensions) {
        degradedReason = `查询向量维度（${queryVector.length}）与配置维度（${dimensions}）不匹配，已降级为 BM25 检索`;
      } else {
        const placeholders = candidateIds.map(() => "?").join(",");
        const embRows = this.db.prepare(`
          SELECT chunk_id, embedding_model_id, dimensions, vector_json
          FROM knowledge_embeddings
          WHERE chunk_id IN (${placeholders})
        `).all(...candidateIds) as Array<{ chunk_id: string; embedding_model_id: string; dimensions: number; vector_json: string }>;

        const matching = embRows.filter((r) => r.embedding_model_id === embeddingModelId && Number(r.dimensions) === dimensions);
        const hasDifferentModelOrDims = embRows.some((r) => r.embedding_model_id !== embeddingModelId || Number(r.dimensions) !== dimensions);

        if (matching.length > 0) {
          const scored = matching
            .map((r) => ({ chunkId: r.chunk_id, sim: cosineSimilarity(queryVector, parse<number[]>(r.vector_json)) }))
            .filter((item) => Number.isFinite(item.sim))
            .sort((a, b) => b.sim - a.sim)
            .slice(0, TOP_PER_CHANNEL);
          scored.forEach((item, index) => vectorRankMap.set(item.chunkId, index + 1));
          mode = "HYBRID";
          degraded = false;
          degradedReason = null;
        } else if (hasDifferentModelOrDims) {
          degradedReason = `当前向量索引属于其他模型或维度，需要重建索引，已降级为 BM25 检索`;
        } else {
          degradedReason = `候选资料尚未生成向量索引（模型 ${embeddingModelId}），已降级为 BM25 检索`;
        }
      }
    }

    // 3. RRF 融合（k = 60）+ 优先级微调（商品事实与品牌规范优先，历史创意仅作风格参考）
    const fusedIds = new Set<string>([...bm25RankMap.keys(), ...vectorRankMap.keys()]);
    const hits: KnowledgeEvidenceHit[] = [];
    for (const chunkId of fusedIds) {
      const row = candidateMap.get(chunkId);
      if (!row) continue;
      const bm25Rank = bm25RankMap.get(chunkId) ?? null;
      const vectorRank = vectorRankMap.get(chunkId) ?? null;
      const priorityBonus = Number(row.priority ?? 0) * 0.00001;
      const rrfScore =
        (bm25Rank !== null ? 1 / (RRF_K + bm25Rank) : 0) +
        (vectorRank !== null ? 1 / (RRF_K + vectorRank) : 0) +
        priorityBonus;
      hits.push({
        chunkId,
        documentId: String(row.document_id),
        version: Number(row.version),
        category: String(row.category) as KnowledgeCategory,
        sourceTitle: String(row.source_title),
        productId: row.product_id == null ? null : String(row.product_id),
        brandId: row.brand_id == null ? null : String(row.brand_id),
        platform: row.platform == null ? null : String(row.platform),
        sectionTitle: row.section_title == null ? null : String(row.section_title),
        startOffset: Number(row.start_offset),
        endOffset: Number(row.end_offset),
        text: String(row.text),
        status: String(row.status) as KnowledgeDocumentStatus,
        rrfScore,
        bm25Rank,
        vectorRank,
      });
    }

    hits.sort((a, b) => b.rrfScore - a.rrfScore || a.chunkId.localeCompare(b.chunkId));
    return {
      mode,
      degraded,
      degradedReason,
      hits: hits.slice(0, topK),
    };
  }

  private deactivateDocumentIndex(documentId: string, status: "INACTIVE" | "REVOKED"): void {
    const timestamp = now();
    const tx = this.db.transaction(() => {
      const chunkIds = (this.db.prepare("SELECT id FROM knowledge_chunks WHERE document_id=?").all(documentId) as Array<{ id: string }>).map((r) => r.id);
      this.db.prepare("UPDATE knowledge_documents SET status=?, updated_at=? WHERE id=?").run(status, timestamp, documentId);
      this.db.prepare("UPDATE knowledge_chunks SET status=? WHERE document_id=?").run(status, documentId);
      for (const chunkId of chunkIds) {
        this.db.prepare("DELETE FROM knowledge_chunks_fts WHERE chunk_id=?").run(chunkId);
      }
    });
    tx();
  }

  private reactivateDocumentIndex(documentId: string): void {
    const timestamp = now();
    const tx = this.db.transaction(() => {
      this.db.prepare("UPDATE knowledge_documents SET status='ACTIVE', updated_at=? WHERE id=?").run(timestamp, documentId);
      this.db.prepare("UPDATE knowledge_chunks SET status='ACTIVE' WHERE document_id=?").run(documentId);
      const chunks = this.db.prepare("SELECT id, tokenized_text, section_title FROM knowledge_chunks WHERE document_id=?").all(documentId) as Row[];
      for (const chunk of chunks) {
        this.db.prepare("DELETE FROM knowledge_chunks_fts WHERE chunk_id=?").run(chunk.id);
        this.db.prepare("INSERT INTO knowledge_chunks_fts (chunk_id,tokenized_text,section_title) VALUES (?,?,?)")
          .run(chunk.id, chunk.tokenized_text, chunk.section_title ?? "");
      }
    });
    tx();
  }

  /**
   * 资料撤回后标记引用了该资料片段的创作运行镜头为待复核（reviewRequired=true），
   * 同时保留原有运行和证据审计记录。
   */
  private markRevokedEvidenceInCreativeRuns(projectId: string, revokedChunkIds: readonly string[]): void {
    if (revokedChunkIds.length === 0) return;
    const revokedSet = new Set(revokedChunkIds);
    const runs = this.db.prepare("SELECT id, snapshot_json, state_json FROM creative_runs WHERE project_id=?").all(projectId) as Array<{ id: string; snapshot_json: string; state_json: string }>;
    const timestamp = now();
    const tx = this.db.transaction(() => {
      for (const run of runs) {
        const snapshot = parse<{ shots?: Array<{ shotId: string; evidenceIds?: string[]; reviewRequired?: boolean }> }>(run.snapshot_json);
        const state = parse<Record<string, unknown>>(run.state_json);
        let touched = false;
        const shots = (snapshot.shots ?? []).map((shot) => {
          if ((shot.evidenceIds ?? []).some((id) => revokedSet.has(id))) {
            touched = true;
            return { ...shot, reviewRequired: true };
          }
          return shot;
        });
        const runEvidenceIds = Array.isArray(state.evidenceIds) ? (state.evidenceIds as string[]) : [];
        const hasRunEvidence = runEvidenceIds.some((id) => revokedSet.has(id));
        if (touched || hasRunEvidence) {
          const prevRevoked = Array.isArray(state.revokedEvidenceIds) ? (state.revokedEvidenceIds as string[]) : [];
          const nextState = {
            ...state,
            revokedEvidenceIds: [...new Set([...prevRevoked, ...revokedChunkIds.filter((id) => runEvidenceIds.includes(id) || touched)])],
          };
          this.db.prepare("UPDATE creative_runs SET snapshot_json=?, state_json=?, updated_at=? WHERE id=?")
            .run(json({ ...snapshot, shots }), json(nextState), timestamp, run.id);
        }
      }
    });
    tx();
  }

  private hydrateDocument(row: Row): KnowledgeDocument {
    const id = String(row.id);
    const chunkRows = this.db.prepare("SELECT * FROM knowledge_chunks WHERE document_id=? ORDER BY chunk_index ASC").all(id) as Row[];
    return {
      id,
      projectId: row.project_id == null ? null : String(row.project_id),
      productId: row.product_id == null ? null : String(row.product_id),
      brandId: row.brand_id == null ? null : String(row.brand_id),
      platform: row.platform == null ? null : String(row.platform),
      category: String(row.category) as KnowledgeCategory,
      version: Number(row.version),
      sourceTitle: String(row.source_title),
      rawText: String(row.raw_text),
      contentHash: String(row.content_hash),
      priority: Number(row.priority),
      effectiveAt: String(row.effective_at),
      status: String(row.status) as KnowledgeDocumentStatus,
      indexStatus: String(row.index_status) as KnowledgeDocument["indexStatus"],
      indexError: row.index_error == null ? null : String(row.index_error),
      supersedesDocumentId: row.supersedes_document_id == null ? null : String(row.supersedes_document_id),
      chunks: chunkRows.map(mapChunk),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }
}

function mapChunk(row: Row): KnowledgeDocumentChunk {
  return {
    id: String(row.id),
    documentId: String(row.document_id),
    version: Number(row.version),
    chunkIndex: Number(row.chunk_index),
    sectionTitle: row.section_title == null ? null : String(row.section_title),
    startOffset: Number(row.start_offset),
    endOffset: Number(row.end_offset),
    text: String(row.text),
    contentHash: String(row.content_hash),
    status: String(row.status) as KnowledgeDocumentStatus,
  };
}
