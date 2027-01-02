import { Alert, App, Button, Divider, Drawer, Empty, Input, Popconfirm, Select, Space, Tabs, Tag } from "antd";
import { BookOpen, FileUp, RefreshCw, Search, ShieldAlert, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  useCreateKnowledgeDocument,
  useKnowledgeDocuments,
  useReindexKnowledge,
  useSearchKnowledge,
  useUpdateKnowledgeDocument,
  useUploadKnowledgeFile,
  type KnowledgeDocument,
  type KnowledgeSearchResult,
} from "../../api/hooks/useKnowledge";
import { useProviders } from "../../api/hooks/useProviders";
import { errorText } from "../../lib/errorText";
import { embeddingModelOptions, parseModelKey } from "../../lib/modelOptions";

interface KnowledgeBaseDrawerProps {
  projectId: string;
  projectName: string;
  open: boolean;
  highlightChunkId?: string | null;
  onClose: () => void;
  onClearHighlight?: () => void;
  onOpenSettings?: () => void;
}

const CATEGORY_OPTIONS = [
  { value: "PRODUCT_FACT", label: "商品事实" },
  { value: "BRAND_GUIDELINE", label: "品牌规范" },
  { value: "PLATFORM_RULE", label: "平台规范" },
  { value: "HISTORICAL_CREATIVE", label: "历史创意（仅参考）" },
] as const;

const CATEGORY_LABELS: Record<string, string> = {
  PRODUCT_FACT: "商品事实",
  BRAND_GUIDELINE: "品牌规范",
  PLATFORM_RULE: "平台规范",
  HISTORICAL_CREATIVE: "历史创意",
};

const STATUS_TAG: Record<string, { color: string; label: string }> = {
  ACTIVE: { color: "green", label: "生效中" },
  INACTIVE: { color: "default", label: "已停用" },
  REVOKED: { color: "red", label: "已撤回" },
};

const INDEX_STATUS_TAG: Record<string, { color: string; label: string }> = {
  INDEXED: { color: "blue", label: "混合索引就绪" },
  DEGRADED: { color: "orange", label: "仅关键词检索" },
  PENDING: { color: "default", label: "索引待构建" },
  FAILED: { color: "red", label: "索引失败" },
};

/**
 * 项目广告知识库抽屉：支持手工录入、TXT/Markdown 文件导入、版本更新/停用/撤回、
 * 混合检索预览（含降级原因提示），以及按 chunkId 精准定位高亮原文位置。
 */
export function KnowledgeBaseDrawer({
  projectId,
  projectName,
  open,
  highlightChunkId,
  onClose,
  onClearHighlight,
  onOpenSettings,
}: KnowledgeBaseDrawerProps) {
  const { notification } = App.useApp();
  const docsQuery = useKnowledgeDocuments(open ? projectId : undefined);
  const providersQuery = useProviders();
  const createDoc = useCreateKnowledgeDocument(projectId);
  const uploadDoc = useUploadKnowledgeFile(projectId);
  const updateDoc = useUpdateKnowledgeDocument(projectId);
  const searchKnowledge = useSearchKnowledge(projectId);
  const reindexKnowledge = useReindexKnowledge(projectId);

  const docs = docsQuery.data?.items ?? [];
  const embedOptions = useMemo(
    () => embeddingModelOptions(providersQuery.data?.items ?? []),
    [providersQuery.data?.items],
  );
  const [embeddingKey, setEmbeddingKey] = useState<string>("");

  useEffect(() => {
    if (!embeddingKey && embedOptions[0]) {
      setEmbeddingKey(embedOptions[0].value);
    }
  }, [embedOptions, embeddingKey]);

  const [activeTab, setActiveTab] = useState<string>("docs");
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [focusedChunkId, setFocusedChunkId] = useState<string | null>(null);

  // 新建文档表单
  const [sourceTitle, setSourceTitle] = useState("");
  const [category, setCategory] = useState<"PRODUCT_FACT" | "BRAND_GUIDELINE" | "PLATFORM_RULE" | "HISTORICAL_CREATIVE">("PRODUCT_FACT");
  const [productId, setProductId] = useState("");
  const [brandId, setBrandId] = useState("");
  const [platform, setPlatform] = useState("");
  const [rawText, setRawText] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 更新新版本内联表单
  const [editingDocId, setEditingDocId] = useState<string | null>(null);
  const [editRawText, setEditRawText] = useState("");

  // 检索测试表单
  const [searchQuery, setSearchQuery] = useState("");
  const [searchProductId, setSearchProductId] = useState("");
  const [searchPlatform, setSearchPlatform] = useState("");
  const [searchResult, setSearchResult] = useState<KnowledgeSearchResult | null>(null);

  // 当外部点击卖点引用传入 highlightChunkId 时，自动切换并定位对应文档与原文片段
  useEffect(() => {
    if (!open || !highlightChunkId) return;
    setActiveTab("docs");
    setFocusedChunkId(highlightChunkId);
    const matched = docs.find((doc) => doc.chunks?.some((chunk) => chunk.id === highlightChunkId));
    if (matched) {
      setSelectedDocId(matched.id);
    }
  }, [open, highlightChunkId, docs]);

  const selectedDoc: KnowledgeDocument | null = useMemo(() => {
    if (selectedDocId) {
      const found = docs.find((doc) => doc.id === selectedDocId);
      if (found) return found;
    }
    return docs[0] ?? null;
  }, [docs, selectedDocId]);

  const highlightedChunk = useMemo(() => {
    if (!selectedDoc || !focusedChunkId) return null;
    return selectedDoc.chunks?.find((chunk) => chunk.id === focusedChunkId) ?? null;
  }, [selectedDoc, focusedChunkId]);

  const parsedEmbedding = useMemo(() => {
    if (!embeddingKey) return undefined;
    const { providerId, modelId } = parseModelKey(embeddingKey);
    return providerId && modelId ? { providerId, modelId } : undefined;
  }, [embeddingKey]);

  const handleCreate = async () => {
    if (!sourceTitle.trim() || !rawText.trim()) {
      notification.warning({ title: "请填写资料标题和正文内容" });
      return;
    }
    try {
      const created = await createDoc.mutateAsync({
        sourceTitle: sourceTitle.trim(),
        category,
        rawText: rawText.trim(),
        productId: productId.trim() || null,
        brandId: brandId.trim() || null,
        platform: platform.trim() || null,
        embeddingModel: parsedEmbedding,
      });
      setSourceTitle("");
      setRawText("");
      setSelectedDocId(created.id);
      setActiveTab("docs");
      notification.success({ title: `已入库「${created.sourceTitle}」v${created.version}` });
    } catch (error) {
      notification.error({ title: "资料入库失败", description: errorText(error) });
    }
  };

  const handleFileUpload = async (file: File) => {
    try {
      const created = await uploadDoc.mutateAsync({
        file,
        category,
        sourceTitle: sourceTitle.trim() || file.name,
        productId: productId.trim() || undefined,
        brandId: brandId.trim() || undefined,
        platform: platform.trim() || undefined,
      });
      setSelectedDocId(created.id);
      setActiveTab("docs");
      notification.success({ title: `已导入文件「${created.sourceTitle}」v${created.version}` });
    } catch (error) {
      notification.error({ title: "文件导入失败", description: errorText(error) });
    }
  };

  const handleSaveNewVersion = async (doc: KnowledgeDocument) => {
    if (!editRawText.trim()) return;
    try {
      const next = await updateDoc.mutateAsync({
        documentId: doc.id,
        body: {
          rawText: editRawText.trim(),
          embeddingModel: parsedEmbedding,
        },
      });
      setEditingDocId(null);
      setSelectedDocId(next.id);
      notification.success({ title: `已发布新版本 v${next.version}，旧版本自动停用` });
    } catch (error) {
      notification.error({ title: "更新版本失败", description: errorText(error) });
    }
  };

  const handleStatusChange = async (doc: KnowledgeDocument, status: "INACTIVE" | "REVOKED") => {
    try {
      await updateDoc.mutateAsync({
        documentId: doc.id,
        body: { status },
      });
      notification.success({
        title: status === "REVOKED" ? `已撤回「${doc.sourceTitle}」并标记相关镜头待复核` : `已停用「${doc.sourceTitle}」`,
      });
    } catch (error) {
      notification.error({ title: "状态变更失败", description: errorText(error) });
    }
  };

  const handleSearch = async () => {
    if (!searchQuery.trim()) return;
    try {
      const res = await searchKnowledge.mutateAsync({
        query: searchQuery.trim(),
        productId: searchProductId.trim() || null,
        platform: searchPlatform.trim() || null,
        topK: 5,
        embeddingModel: parsedEmbedding,
      });
      setSearchResult(res);
    } catch (error) {
      notification.error({ title: "知识检索失败", description: errorText(error) });
    }
  };

  const handleReindex = async () => {
    if (!parsedEmbedding) {
      notification.warning({ title: "请先在设置中配置 Embedding 模型" });
      return;
    }
    try {
      const res = await reindexKnowledge.mutateAsync(parsedEmbedding);
      notification.success({ title: `已完成向量索引重建（${res.reindexedChunks} 个片段）` });
    } catch (error) {
      notification.error({ title: "重建索引失败", description: errorText(error) });
    }
  };

  const renderPreviewText = (doc: KnowledgeDocument) => {
    if (!highlightedChunk) {
      return (
        <pre
          style={{
            margin: 0,
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
            fontFamily: "inherit",
            fontSize: 13,
            lineHeight: 1.65,
            background: "var(--surface-2, #f8fafc)",
            padding: 12,
            borderRadius: 8,
            maxHeight: 260,
            overflow: "auto",
          }}
        >
          {doc.rawText}
        </pre>
      );
    }
    const start = Math.max(0, Math.min(highlightedChunk.startOffset, doc.rawText.length));
    const end = Math.max(start, Math.min(highlightedChunk.endOffset, doc.rawText.length));
    const before = doc.rawText.slice(0, start);
    const match = doc.rawText.slice(start, end) || highlightedChunk.text;
    const after = doc.rawText.slice(end);
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <Alert
          type={doc.status === "ACTIVE" ? "info" : "warning"}
          showIcon
          title={`已定位引用片段 ${highlightedChunk.id}（v${doc.version} · ${STATUS_TAG[doc.status]?.label ?? doc.status}）`}
          description={highlightedChunk.sectionTitle ? `所属章节：${highlightedChunk.sectionTitle}` : `原文位置：${start}–${end}`}
          action={
            <Button
              size="small"
              type="text"
              onClick={() => {
                setFocusedChunkId(null);
                onClearHighlight?.();
              }}
            >
              清除定位
            </Button>
          }
        />
        <pre
          style={{
            margin: 0,
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
            fontFamily: "inherit",
            fontSize: 13,
            lineHeight: 1.65,
            background: "var(--surface-2, #f8fafc)",
            padding: 12,
            borderRadius: 8,
            maxHeight: 260,
            overflow: "auto",
          }}
        >
          {before}
          <mark
            data-testid="highlighted-evidence-passage"
            style={{ background: "#fef08a", color: "#111827", padding: "1px 3px", borderRadius: 3 }}
          >
            {match}
          </mark>
          {after}
        </pre>
      </div>
    );
  };

  return (
    <Drawer
      title={
        <Space>
          <BookOpen size={16} aria-hidden />
          <span>项目广告知识库 · {projectName}</span>
        </Space>
      }
      open={open}
      onClose={onClose}
      size={620}
      destroyOnHidden={false}
      extra={
        <Space size="small">
          <Select
            size="small"
            style={{ width: 200 }}
            aria-label="Embedding 向量模型"
            value={embeddingKey || undefined}
            options={embedOptions}
            placeholder="仅关键词检索（可选 Embedding）"
            allowClear
            onChange={(val) => setEmbeddingKey(val ?? "")}
          />
          <Button
            size="small"
            icon={<RefreshCw size={12} />}
            loading={reindexKnowledge.isPending}
            disabled={!parsedEmbedding}
            onClick={() => void handleReindex()}
          >
            重建索引
          </Button>
        </Space>
      }
    >
      {embedOptions.length === 0 ? (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          title="当前未配置 Embedding 模型，将使用 SQLite FTS5 BM25 关键词检索"
          action={
            onOpenSettings ? (
              <Button size="small" type="link" onClick={onOpenSettings}>
                去设置模型
              </Button>
            ) : undefined
          }
        />
      ) : null}

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: "docs",
            label: `生效与历史资料 (${docs.length})`,
            children: (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {docs.length === 0 ? (
                  <Empty description="暂无项目资料，请先录入商品事实或导入 TXT / Markdown 文档" />
                ) : (
                  <>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 240, overflow: "auto" }}>
                      {docs.map((doc) => {
                        const statusMeta = STATUS_TAG[doc.status] ?? { color: "default", label: doc.status };
                        const idxMeta = INDEX_STATUS_TAG[doc.indexStatus] ?? { color: "default", label: doc.indexStatus };
                        const active = selectedDoc?.id === doc.id;
                        return (
                          <div
                            key={doc.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => setSelectedDocId(doc.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") setSelectedDocId(doc.id);
                            }}
                            style={{
                              border: active ? "1px solid #2563eb" : "1px solid var(--border-subtle, #e2e8f0)",
                              borderRadius: 8,
                              padding: "10px 12px",
                              cursor: "pointer",
                              background: active ? "rgba(37, 99, 235, 0.05)" : "transparent",
                            }}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                              <strong style={{ fontSize: 13 }}>
                                {doc.sourceTitle} <Tag style={{ marginLeft: 4 }}>v{doc.version}</Tag>
                              </strong>
                              <Space size={4}>
                                <Tag color={statusMeta.color}>{statusMeta.label}</Tag>
                                <Tag color={idxMeta.color}>{idxMeta.label}</Tag>
                              </Space>
                            </div>
                            <div style={{ fontSize: 12, color: "var(--text-2, #64748b)", marginTop: 4, display: "flex", gap: 8, flexWrap: "wrap" }}>
                              <span>分类：{CATEGORY_LABELS[doc.category] ?? doc.category}</span>
                              {doc.productId ? <span>型号：{doc.productId}</span> : null}
                              {doc.brandId ? <span>品牌：{doc.brandId}</span> : null}
                              {doc.platform ? <span>平台：{doc.platform}</span> : null}
                              <span>片段：{doc.chunks?.length ?? 0}</span>
                            </div>
                            {doc.indexError ? (
                              <div style={{ fontSize: 12, color: "var(--danger)", marginTop: 4 }}>
                                索引说明：{doc.indexError}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>

                    {selectedDoc ? (
                      <>
                        <Divider style={{ margin: "4px 0" }} />
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <div>
                            <strong style={{ fontSize: 14 }}>
                              {selectedDoc.sourceTitle}（v{selectedDoc.version}）
                            </strong>
                            <div style={{ fontSize: 12, color: "var(--text-2, #64748b)" }}>
                              文档 ID：{selectedDoc.id} · 生效时间：{selectedDoc.effectiveAt.slice(0, 19).replace("T", " ")}
                            </div>
                          </div>
                          {selectedDoc.status === "ACTIVE" ? (
                            <Space size="small">
                              <Button
                                size="small"
                                onClick={() => {
                                  setEditingDocId(selectedDoc.id);
                                  setEditRawText(selectedDoc.rawText);
                                }}
                              >
                                发布新版本
                              </Button>
                              <Popconfirm
                                title="确定停用该资料？后续检索将不再返回此版本。"
                                okText="停用"
                                cancelText="取消"
                                onConfirm={() => void handleStatusChange(selectedDoc, "INACTIVE")}
                              >
                                <Button size="small">停用</Button>
                              </Popconfirm>
                              <Popconfirm
                                title="撤回资料将同时把引用过该资料的镜头标为「待复核」，确认撤回？"
                                okText="确认撤回"
                                cancelText="取消"
                                onConfirm={() => void handleStatusChange(selectedDoc, "REVOKED")}
                              >
                                <Button size="small" danger>
                                  撤回
                                </Button>
                              </Popconfirm>
                            </Space>
                          ) : null}
                        </div>

                        {editingDocId === selectedDoc.id ? (
                          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                            <Input.TextArea
                              rows={6}
                              aria-label="新版本正文"
                              value={editRawText}
                              onChange={(e) => setEditRawText(e.target.value)}
                            />
                            <Space>
                              <Button
                                type="primary"
                                size="small"
                                loading={updateDoc.isPending}
                                onClick={() => void handleSaveNewVersion(selectedDoc)}
                              >
                                保存为 v{selectedDoc.version + 1}
                              </Button>
                              <Button size="small" onClick={() => setEditingDocId(null)}>
                                取消
                              </Button>
                            </Space>
                          </div>
                        ) : (
                          renderPreviewText(selectedDoc)
                        )}
                      </>
                    ) : null}
                  </>
                )}
              </div>
            ),
          },
          {
            key: "import",
            label: "录入与导入资料",
            children: (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    资料标题
                    <Input
                      aria-label="资料标题"
                      placeholder="例如：MetroPods M1 商品事实 v1"
                      value={sourceTitle}
                      onChange={(e) => setSourceTitle(e.target.value)}
                    />
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    资料分类
                    <Select
                      aria-label="资料分类"
                      value={category}
                      options={[...CATEGORY_OPTIONS]}
                      onChange={(val) => setCategory(val)}
                    />
                  </label>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    商品型号（隔离过滤）
                    <Input
                      aria-label="商品型号"
                      placeholder="如 M1 / M2"
                      value={productId}
                      onChange={(e) => setProductId(e.target.value)}
                    />
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    品牌标识
                    <Input
                      aria-label="品牌标识"
                      placeholder="如 MetroPods"
                      value={brandId}
                      onChange={(e) => setBrandId(e.target.value)}
                    />
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    适用平台
                    <Input
                      aria-label="适用平台"
                      placeholder="如 抖音 / 全平台"
                      value={platform}
                      onChange={(e) => setPlatform(e.target.value)}
                    />
                  </label>
                </div>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  资料正文（支持 Markdown 标题分段；将自动切块并保留原文偏移）
                  <Input.TextArea
                    rows={7}
                    aria-label="资料正文"
                    placeholder="输入商品规格、已确认卖点或品牌禁用声明..."
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                  />
                </label>

                <Space>
                  <Button
                    type="primary"
                    icon={<Sparkles size={13} />}
                    loading={createDoc.isPending}
                    onClick={() => void handleCreate()}
                  >
                    保存并入库
                  </Button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".txt,.md,text/plain,text/markdown"
                    aria-label="导入 TXT 或 Markdown 文件"
                    style={{ display: "none" }}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleFileUpload(file);
                      e.target.value = "";
                    }}
                  />
                  <Button
                    icon={<FileUp size={13} />}
                    loading={uploadDoc.isPending}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    导入 TXT / MD 文件
                  </Button>
                </Space>
              </div>
            ),
          },
          {
            key: "search",
            label: "检索来源验证",
            children: (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 120px 120px", gap: 8 }}>
                  <Input
                    aria-label="检索查询词"
                    placeholder="输入卖点或规格查询，例如：白色 触控播放 主动降噪"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onPressEnter={() => void handleSearch()}
                  />
                  <Input
                    aria-label="按型号过滤"
                    placeholder="型号(如 M1)"
                    value={searchProductId}
                    onChange={(e) => setSearchProductId(e.target.value)}
                  />
                  <Input
                    aria-label="按平台过滤"
                    placeholder="平台(如 抖音)"
                    value={searchPlatform}
                    onChange={(e) => setSearchPlatform(e.target.value)}
                  />
                </div>
                <Button
                  type="primary"
                  icon={<Search size={13} />}
                  loading={searchKnowledge.isPending}
                  onClick={() => void handleSearch()}
                >
                  执行混合检索
                </Button>

                {searchResult ? (
                  <>
                    {searchResult.degraded ? (
                      <Alert
                        type="warning"
                        showIcon
                        icon={<ShieldAlert size={14} />}
                        title={`当前处于降级检索模式（${searchResult.mode}）`}
                        description={searchResult.degradedReason ?? "仅使用 BM25 关键词检索"}
                      />
                    ) : (
                      <Alert type="success" showIcon title="混合检索正常（BM25 + 向量 RRF 融合）" />
                    )}

                    {searchResult.hits.length === 0 ? (
                      <Empty description="未检索到匹配当前过滤条件的生效证据" />
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        {searchResult.hits.map((hit) => (
                          <div
                            key={hit.chunkId}
                            style={{
                              border: "1px solid var(--border-subtle, #e2e8f0)",
                              borderRadius: 8,
                              padding: 10,
                              display: "flex",
                              flexDirection: "column",
                              gap: 4,
                            }}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                              <strong style={{ fontSize: 13 }}>
                                {hit.sourceTitle} v{hit.version}
                              </strong>
                              <Space size={4}>
                                <Tag>RRF {hit.rrfScore.toFixed(4)}</Tag>
                                {hit.bm25Rank ? <Tag color="blue">BM25 #{hit.bm25Rank}</Tag> : null}
                                {hit.vectorRank ? <Tag color="purple">Vec #{hit.vectorRank}</Tag> : null}
                                <Button
                                  size="small"
                                  type="link"
                                  onClick={() => {
                                    setSelectedDocId(hit.documentId);
                                    setFocusedChunkId(hit.chunkId);
                                    setActiveTab("docs");
                                  }}
                                >
                                  定位原文
                                </Button>
                              </Space>
                            </div>
                            <div style={{ fontSize: 12, color: "var(--text-2, #64748b)" }}>
                              片段 ID：{hit.chunkId} · 偏移：{hit.startOffset}–{hit.endOffset}
                              {hit.productId ? ` · 型号：${hit.productId}` : ""}
                            </div>
                            <div style={{ fontSize: 13, lineHeight: 1.5 }}>{hit.text}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : null}
              </div>
            ),
          },
        ]}
      />
    </Drawer>
  );
}
