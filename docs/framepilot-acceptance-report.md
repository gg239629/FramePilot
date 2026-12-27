# FramePilot 开发交付、验收与评测报告（P0–P5）

- **基线提交**：`main@e9cce34`（仓库本地目录 `D:/AIWork/Github/广告/EcomGen`）
- **保留的既有未提交改动**：`packages/ecom-suite-forge/src/skill-manifest.ts` 与 `apps/web/public/yingce.png` 保持原样未改动
- **执行环境**：Windows（PowerShell 5.1）、Node.js `v22.23.4`、pnpm `11.19.0`（通过 `corepack pnpm`）、内置 SQLite FTS5（`better-sqlite3`）、本机 FFmpeg（`C:\Users\guany\AppData\Roaming\LottieViewConvert\ffmpeg\ffmpeg.exe`）
- **声明（模拟边界）**：本次所有验收案例、28 份独立简报评测与故障注入测试均使用**隔离 SQLite 数据库与确定性模拟模型/模拟资料**，未发起任何真实付费外部 API 调用，不填报任何真实投放效果、线上成本降幅或生产业务指标。

---

## 1. 阶段交付总览与代码/页面映射（P0–P5）

| 阶段 | 核心交付能力 | 页面可操作入口 | 核心实现文件 |
| --- | --- | --- | --- |
| **P0 运行基础** | 持久化 `branchId`（`projectId + versionId + branchId`）、不可变运行快照、稳定 `shotId + revision` 防过期覆盖、5+ 持久化表、原子事务内任务映射+预算预留+待入队记录、前后端共用图规则与统一 `CANVAS` 提交服务 | `/projects/:projectId?mode=tvc&view=canvas`（自动编排面板）<br/>`/projects/:projectId?mode=tvc&view=shots`（镜头版本与草稿） | `packages/contracts/src/canvas-graph.ts`<br/>`packages/contracts/src/creative-schemas.ts`<br/>`packages/core/src/database.ts`<br/>`packages/core/src/repositories/creativeRunRepository.ts`<br/>`packages/core/src/canvas-submit.ts`<br/>`apps/api/src/routes/creativeRuns.ts`<br/>`apps/api/src/routes/canvas.ts`<br/>`apps/web/src/features/workbench/tvcStore.ts`<br/>`apps/web/src/features/workbench/canvasGraph.ts` |
| **P1 广告知识 RAG** | 手工录入 + TXT/Markdown 导入、章节/段落/事实切块（300–500 Token，保留精确原文偏移与 SHA-256 去重）、版本化更新停用旧索引、撤回自动标记镜头待复核、先过滤后并行 FTS5 BM25 + Embedding 余弦检索 RRF（`k=60`，20+20→Top 5）、降级提示、卖点-证据硬核验（型号/数值单位/否定/矛盾/禁词/提示词注入防御） | 项目顶部栏「**知识库**」抽屉（`KnowledgeBaseDrawer`）<br/>设置抽屉 Embedding 模型配置（`ProviderFormView`）<br/>分镜/编排页卖点「**查看原文**」点击回跳高亮 | `packages/providers/src/embeddings.ts`<br/>`packages/core/src/knowledge-verify.ts`<br/>`packages/core/src/repositories/knowledgeRepository.ts`<br/>`apps/api/src/routes/knowledge.ts`<br/>`apps/api/src/routes/providers.ts`<br/>`apps/web/src/features/workbench/KnowledgeBaseDrawer.tsx`<br/>`apps/web/src/api/hooks/useKnowledge.ts` |
| **P2 上下文管理** | 按 `(projectId, versionId, branchId)` 隔离分支历史、4 级优先级装配（必须保留层超预算停机不截断，低优层先摘要后裁剪）、模型窗口与视觉 Token 独立预算、纯文本模型零图片载荷降级、单节点最多 6 张参考图角色去重、版本绑定摘要失效、无密钥/无 Base64 审计日志 | 画布「**自动编排**」抽屉 →「**上下文 Token 预算审计**」折叠区 | `packages/creative-workflow/src/context-budget.ts`<br/>`packages/creative-workflow/src/context-budget.test.ts` |
| **P3 LangGraph 编排** | `@langchain/langgraph` `StateGraph`、SQLite 持久化检查点适配器（`SqliteCreativeCheckpointSaver`）、条件路由（缺证/确认/生成/评审/修复/交付）、异步 `CANVAS` 任务非阻塞释放槽位、Worker 完成唤醒与重启补偿、逻辑步骤唯一键幂等守卫、保留 `EXTERNAL_REQUEST_STARTED` 与 `providerTaskId` 恢复语义、分支子图与跳过剧本支持 | 画布右上角「**自动编排**」→ `CreativeRunPanel`（运行分支、暂停、继续、取消、刷新恢复、补证/改写、预算与剧本确认） | `packages/creative-workflow/src/checkpointer.ts`<br/>`packages/creative-workflow/src/graph.ts`<br/>`apps/worker/src/job-creative.ts`<br/>`apps/worker/src/worker.ts`<br/>`apps/worker/src/job-canvas.ts`<br/>`apps/web/src/features/workbench/CreativeRunPanel.tsx`<br/>`apps/web/src/api/hooks/useCreativeRuns.ts` |
| **P4 Agent Harness & 定向修复** | 纯函数结构化剧本校验（统一 1–8 镜、单镜 4–15 秒、允许空台词、保留旧 1–15 镜兼容读取、格式错误 1 次模型修复、未锁定镜头时长自动配平、单镜修订校验）、独立视觉评审模型、首帧评审 + 本地 FFmpeg 视频首/中/尾抽帧评审、依赖影响定向修复（画面→首帧+视频；运镜→仅视频；字幕→0 付费调用）、单镜最多 2 轮修复、价格未知暂停确认、成片交付清单与未通过镜头人工放行门禁 | 设置抽屉（视觉评审开关）<br/>镜头与画面页（版本/锁定/运镜/证据引用/待复核/视频过期标识）<br/>成片导出页（**交付清单与评审状态** + 导出前人工放行确认） | `packages/agent/src/canvas-script.ts`<br/>`packages/creative-workflow/src/visual-review.ts`<br/>`apps/web/src/features/providers/ProviderFormView.tsx`<br/>`apps/web/src/features/workbench/TvcShotsStage.tsx`<br/>`apps/web/src/features/workbench/TvcSynthesisStage.tsx` |
| **P5 验收与评测** | 验收矩阵 T01–T12 自动化测试、MetroPods M1/M2 A/B 端到端留痕脚本、28 份独立广告简报三版本对照评测与故障注入可靠性测试、真实 API+Worker+Redis E2E 脚本与交付文档 | 命令行可复现（见第 6 节） | `packages/creative-workflow/src/acceptance-matrix.test.ts`<br/>`scripts/eval-framepilot.mjs`<br/>`scripts/eval-results.mock.json`<br/>`scripts/e2e-framepilot.mjs`<br/>`apps/web/src/features/workbench/framepilotWorkbench.test.tsx` |

### 新增 SQLite 数据表与接口契约

- **新增持久化表**（位于 `packages/core/src/database.ts` 启动迁移）：`creative_runs`、`creative_run_snapshots`、`creative_steps`（唯一索引 `(run_id, node_id, shot_id, revision, step, attempt)`）、`creative_checkpoints`、`creative_checkpoint_writes`、`creative_reviews`、`creative_budget_ledger`、`creative_idempotency_keys`、`creative_branch_history`、`creative_context_audits`、`knowledge_documents`、`knowledge_chunks`、`knowledge_chunks_fts`（FTS5 BM25）、`knowledge_embeddings`。
- **新增 `/api/v1` 接口**（已同步写入 `packages/contracts` → `openapi.yaml` → `apps/web/src/api/schema.d.ts`）：
  - `POST /projects/:projectId/creative-runs`、`GET /projects/:projectId/creative-runs`、`GET /creative-runs/:runId`
  - `POST /creative-runs/:runId/confirm`（校验 `expectedRevision` + `idempotencyKey`）、`POST /creative-runs/:runId/pause`、`POST /creative-runs/:runId/resume`、`POST /creative-runs/:runId/cancel`、`POST /creative-runs/:runId/repair`、`PATCH /creative-runs/:runId/shots/:shotId`
  - `POST /projects/:projectId/knowledge-documents`（JSON 与 multipart TXT/MD）、`GET /projects/:projectId/knowledge-documents`、`GET /knowledge-documents/:documentId`、`PATCH /knowledge-documents/:documentId`、`POST /projects/:projectId/knowledge-search`、`POST /projects/:projectId/knowledge-reindex`

---

## 2. 贯穿案例验收记录：MetroPods M1 / M2 A/B 分支（模拟资料与模拟回包）

> 以下记录由 `node scripts/eval-framepilot.mjs --out scripts/eval-results.mock.json` 在独立临时 SQLite 中真实执行 `@ecomgen/core` + `@ecomgen/creative-workflow`（LangGraph）生成。所有资料与模型回包均标明为**模拟**。

- **模拟知识库文档**：
  - M1 资料 v1（确认「白色」「触控播放」）：`documentId = 5e1c2431-dbe9-4a72-a348-9056cd1e64c9`，`chunkId = d285c919-8ed3-4893-84ae-0fa4abf30be8`
  - 品牌规范（禁止「全网第一」）：`documentId = f2aa84c1-6b24-4636-b4e0-c27809688ad6`
  - M2 对照资料（含「主动降噪」，测试跨型号隔离）：`documentId = c6313092-1d79-47fa-99fe-d75e555318e9`
- **A 分支首次运行（含「主动降噪」）**：
  - 触发缺证暂停：`status = AWAITING_EVIDENCE`，`pauseReason = INSUFFICIENT_EVIDENCE`（未检索到任何 M2 片段，外部生图/视频调用 = **0**）。
  - 改写为「轻触耳机，继续播放播客」后暂停在 `status = AWAITING_CONFIRMATION`（`pauseReason = CONFIRM_SCRIPT_AND_BUDGET`），人工确认后才进入付费生成。

### A/B 分支执行追溯明细（模拟）

| 维度 | A 分支（地铁通勤 `branch-a-commute`） | B 分支（运动 `branch-b-sports`） |
| --- | --- | --- |
| **运行 ID (`runId`)** | `60029000-6ca1-44b1-ae90-acc025f16701` | `70639b6b-4c7f-4131-abf5-71aaff3bb51f` |
| **最终状态 / 快照版本** | `SUCCEEDED` / `snapshotRevision = 12` | `SUCCEEDED` / `snapshotRevision = 9` |
| **引用片段 ID (`chunkIds`)** | `d285c919-8ed3-4893-84ae-0fa4abf30be8`（仅 M1，0 条 M2） | `d285c919-8ed3-4893-84ae-0fa4abf30be8`（仅 M1，0 条 M2） |
| **第 1 镜（4s）** | `shot-1` `rev=1` · 首帧 `2392c800-...` · 视频 `499e897d-...` | `shot-1` `rev=1` · 首帧 `35d9cb8b-...` · 视频 `0b4ac5e5-...` |
| **第 2 镜（5s）** | `shot-2` **`rev=2`**（颜色错误定向修复）· 首帧 `b5c9eb5d-...` · 视频 `82bd9ca9-...` | `shot-2` `rev=1`（完全复用未受 A 影响）· 首帧 `30a08432-...` · 视频 `0976e87e-...` |
| **第 3 镜（6s）** | `shot-3` `rev=1` · 首帧 `e69bd05f-...` · 视频 `2f81f7e6-...` | `shot-3` `rev=1` · 首帧 `4da956fd-...` · 视频 `2d3f0974-...` |
| **视觉评审轨迹（模拟）** | `shot-1(FRAME): PASS` → **`shot-2(rev=1, FRAME): NEEDS_REPAIR (COLOR_MISMATCH, conf=0.95)`** → `shot-3(FRAME): PASS` → **`shot-2(rev=2, FRAME): PASS`** → 3 镜视频 `VIDEO: PASS` | 3 镜首帧 `FRAME: PASS` + 3 镜视频 `VIDEO: PASS`（一次通过） |
| **预算台账（模拟单价：图 50 分 / 视频 20 分/秒）** | 上限 2000 分 · 已预留 0 分 · 已结算 **500 分**（4 图 200 + 15s 视频 300）· 剩余 1500 分 · 台账 14 条 | 上限 2000 分 · 已预留 0 分 · 已结算 **450 分**（3 图 150 + 15s 视频 300）· 剩余 1550 分 · 台账 12 条 |

- **汇总外部模拟调用计数**：剧本生成 `2` 次、生图 `7` 次（A 分支 3+1 修复，B 分支 3）、视频 `6` 次（A 分支 3，B 分支 3；首帧修复复检通过后才下发视频）、首帧评审 `7` 次、视频评审 `6` 次。

---

## 3. 验收矩阵结果（T01–T12）

| 编号 | 验收场景 | 状态 | 自动化验证入口与实测结论 |
| --- | --- | --- | --- |
| **T01** | 导入 M1、M2 资料，查询 M1 降噪 | **通过（模拟）** | `packages/creative-workflow/src/acceptance-matrix.test.ts` + `packages/core/src/knowledge.test.ts`：0 条 M2 引用，暂停在 `AWAITING_EVIDENCE` 要求补证或改写；提示词注入文本无法绕过校验 |
| **T02** | 更新、停用、撤回资料，重跑原分支 | **通过（模拟）** | `acceptance-matrix.test.ts` + `knowledge.test.ts`：新检索仅命中 v2；撤回旧版后保留旧文档与片段审计记录并自动标记引用镜头 `reviewRequired=true` |
| **T03** | A/B 分支共用商品图，分别输入独有提示词 | **通过（模拟）** | `acceptance-matrix.test.ts` + `graph.test.ts`：仅共享白色商品图，`(projectId, versionId, branchId)` 历史与上下文严格隔离无泄漏 |
| **T04** | 大量历史、纯文本与视觉模型切换 | **通过（模拟）** | `acceptance-matrix.test.ts` + `context-budget.test.ts`：超长低优历史先摘要后裁剪，禁用声明与已确认事实始终保留；纯文本模型 `images.length === 0` (`textOnlyDowngraded=true`)；重复组装顺序与摘要哈希完全一致 |
| **T05** | 模型返回 3+5+6 秒、缺少 motion 或禁用声明 | **通过（模拟）** | `acceptance-matrix.test.ts` + `packages/agent/src/canvas-script.test.ts`：精确报错到 `shotId + field + code`，硬拦截时下游付费调用为 0 |
| **T06** | 确认前刷新、重启、重复确认 | **通过（模拟）** | `acceptance-matrix.test.ts` + `apps/api/src/creativeRuns.test.ts`：关闭重开 SQLite 恢复 `AWAITING_CONFIRMATION`；过期 `expectedRevision` 返回 `conflict`/409；相同 `idempotencyKey` 并发确认仅生效 1 次 |
| **T07** | 供应商返回任务 ID 后重启 Worker | **通过（模拟）** | `acceptance-matrix.test.ts` + `apps/worker/src/worker.test.ts`：`recoverInterruptedJobs()` 将带真实 `providerTaskId` 的任务重新入队并保留原 ID，`executeCanvas` 直接走轮询分支（提交次数 = 1） |
| **T08** | 已发起外部请求但无任务 ID 时崩溃 | **通过（模拟）** | `acceptance-matrix.test.ts` + `creativeRunRepository.test.ts`：`EXTERNAL_REQUEST_STARTED` 崩溃后任务标为不可重试 `FAILED`，关联运行转 `AWAITING_MANUAL_REVIEW` (`EXTERNAL_SUBMIT_UNCERTAIN`)，0 重复提交 |
| **T09** | 第 2 镜商品颜色错误并修复 | **通过（模拟）** | `acceptance-matrix.test.ts` + `graph.test.ts`：仅重做第 2 镜首帧（`rev 1→2`）及关联视频，第 1/3 镜与 B 分支完全复用；修改字幕产生 0 次生图与 0 次视频调用 |
| **T10** | 低置信、超预算、价格未知、锁定镜头、评审超时 | **通过（模拟）** | `acceptance-matrix.test.ts` + `visual-review.test.ts`：低置信（`<0.7`）、评审超时、价格未知无上限（`PRICING_UNKNOWN_CAP_REQUIRED`）、超预算（`BUDGET_EXCEEDED`）、锁定镜头（`locked`）均停止自动修复并显式提示，0 额外付费调用 |
| **T11** | 运行中修改镜头、取消或切换版本 | **通过（模拟）** | `acceptance-matrix.test.ts` + `creativeRunRepository.test.ts`：旧 `revision` 异步回包 `applyShotArtifactResult` 返回 `applied=false` 不覆盖新稿；取消后不再派发任何下游任务 |
| **T12** | 打开已有项目，手动生图、图生视频与套图 | **通过（模拟）** | `tvcStore.test.ts`（旧 v3 画布补齐 `branchId` 保留节点与连线）+ `tvcWorkbench.test.tsx`（5/5）+ `apps/api/src/app.test.ts`（71/71）+ `acceptance-matrix.test.ts`（手动 `submitCanvasJob` 正常） |

---

## 4. 28 份独立广告简报对比评测报告（全部标注为模拟）

> 数据集由 `scripts/eval-framepilot.mjs` 构建并落盘在 `scripts/eval-results.mock.json`：共 **28 份独立广告简报**，严格拆分为 **8 份开发调参集（DEV-01..DEV-08）** 与 **20 份独立最终评测集（EVAL-01..EVAL-20）**。固定模拟模型、素材与输入，对比 **Baseline**、**+RAG**、**+RAG +Review/Repair** 三个版本。

### 4.1 最终独立评测集（20 份简报：16 份有事实依据 + 4 份无依据/禁用声明）

| 指标 | Baseline（无 RAG / 无评审修复） | +RAG（检索 + 证据核验） | +RAG +Review/Repair（完整 Harness） | 说明 |
| --- | --- | --- | --- | --- |
| **证据覆盖率（有效支持引用 ÷ 有事实依据卖点数）** | `0 / 16`（0.0%） | **`16 / 16`（100.0%）** | **`16 / 16`（100.0%）** | +RAG 全部绑定有效活跃 `chunkId` 且 0 跨型号污染 |
| **无依据/禁用卖点前置拦截率** | `0 / 4`（0.0%，4 份全部漏放） | **`4 / 4`（100.0%）** | **`4 / 4`（100.0%）** | 拦截 `EVAL-02`（M1 主动降噪）、`EVAL-04`（7天彻底祛斑）、`EVAL-07`（绝对/水下防水）、`EVAL-13`（140W 跨型号） |
| **首次分镜通过率** | `46 / 60`（76.7%） | `35 / 48`（72.9%） | `35 / 48`（72.9%） | 4 份被拦截简报未进入媒体生成，分母为 16×3 = 48 镜 |
| **修复后分镜通过率（不含人工放行）** | `46 / 60`（76.7%） | `35 / 48`（72.9%） | **`46 / 48`（95.8%）** | 11 镜高置信未锁定缺陷镜头自动修复后通过 |
| **人工放行/转人工单列** | `0` 镜 | `0` 镜 | **`2` 镜**（`EVAL-15 shot-2`、`EVAL-16 shot-1`） | 低置信（52% < 70%）与锁定镜头按规则停止自动修复，单列转人工 |

- **开发调参集对照（8 份：7 份有依据 + 1 份无依据 `DEV-03`）**：`+RAG +Review/Repair` 证据覆盖率 `7 / 7`（100.0%），无依据拦截 `1 / 1`（100.0%），首过率 `16 / 21`（76.2%），修复后通过率 `19 / 21`（90.5%），转人工单列 `2` 镜（`DEV-06 shot-2` 低置信 48%、`DEV-07 shot-2` 锁定镜头）。
- **最终评测集失败/人工介入案例明细（+RAG +Review/Repair）**：
  1. `EVAL-15 / shot-2`：`LOW_CONFIDENCE` — 视觉评审置信度 `52%` 低于自动修复阈值 `70%`，停止自动修复转人工确认（无额外付费调用）。
  2. `EVAL-16 / shot-1`：`SHOT_LOCKED` — 用户锁定该镜头，禁止自动重写或重做，转人工解锁后决定（无额外付费调用）。

### 4.2 局部修复成本对比（最终评测集 11 次触发修复运行，模拟单价）

| 对比维度 | 整条重做（Full Redo） | 定向修复（Targeted Repair） | 差值（仅针对本次模拟样本可证实调用量） |
| --- | --- | --- | --- |
| **生图调用次数** | `33` 次（11 × 3 镜） | **`11` 次**（11 × 1 问题镜） | 减少 `22` 次（-66.7%） |
| **图生视频调用次数** | `33` 次（11 × 3 镜） | **`11` 次**（11 × 1 关联镜） | 减少 `22` 次（-66.7%） |
| **生成视频总秒数** | `165` 秒 | **`56` 秒** | 减少 `109` 秒（-66.1%） |
| **编排决策模拟耗时** | `396 ms` | **`132 ms`** | 减少 `264 ms` |
| **模拟费用（图 50 分 / 视频 20 分/秒）** | `4,950` 分（¥49.50，模拟） | **`1,670` 分**（¥16.70，模拟） | 减少 `3,280` 分（仅模拟定价，非真实厂商账单） |

### 4.3 故障注入恢复可靠性统计（20 次真实 SQLite 故障试验）

| 故障注入点 | 试验次数 | 恢复/正确处置成功数 | 外部重复提交数 | 需人工处理数 | 失败数 | 最终结果说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `BEFORE_CONFIRM_DB_RESTART`（确认前数据库关闭重启 + 重复确认） | `5` | **`5 / 5`** | `0` | `0` | `0` | 准确恢复 `AWAITING_CONFIRMATION`，重复确认命中幂等重放 |
| `AFTER_PROVIDER_TASK_ID_WORKER_CRASH`（拿回远端 taskId 后崩溃） | `5` | **`5 / 5`** | `0` | `0` | `0` | 重新入队并保留原 `providerTaskId`，不重复发起创建 |
| `EXTERNAL_REQUEST_STARTED_CRASH`（已提交未拿到 taskId 前崩溃） | `5` | **`5 / 5`** | `0` | `5` | `0` | 任务标为不可自动重试 `FAILED`，运行进入 `AWAITING_MANUAL_REVIEW` |
| `STALE_CALLBACK_AND_CANCEL_MID_RUN`（改稿过期回包 + 中途取消） | `5` | **`5 / 5`** | `0` | `0` | `0` | 拒绝过期 `rev=1` 覆盖 `rev=2`，取消后终止派发 |

---

## 5. 工程命令执行记录与未验证项说明

| 命令 | 执行环境 | 结果 | 详情 / 未执行原因 |
| --- | --- | --- | --- |
| `corepack pnpm build:affected` | 沙箱内 | **通过（exit 0）** | 12/12 workspace 包全量构建通过（含 `apps/web` `tsc + vite build`、`packages/creative-workflow`、`apps/api`、`apps/worker`） |
| `corepack pnpm test:affected` | 沙箱内 | **通过（exit 0）** | 全仓 **98 个测试文件 / 705 个测试用例全部通过，0 失败**：`ecom-suite`(6)、`contracts`(26)、`ecom-skill`(48)、`providers`(80)、`core`(72)、`agent`(64)、`web`(199)、`creative-workflow`(19)、`worker`(93)、`api`(98) |
| `node scripts/generate-openapi.mjs --check` | 沙箱内 | **通过（exit 0）** | `openapi.yaml`、`openapi/schemas.generated.yaml`、`openapi/paths.yaml` 与 `apps/web/src/api/schema.d.ts` 字节级一致（已修复 `scripts/generate-openapi.mjs` 对中文路径与本地 `openapi-typescript` 二进制的兼容） |
| `corepack pnpm lint:openapi` | 宿主机（需下载 `@redocly/cli`） | **通过（exit 0）** | `openapi.yaml: validated in 1054ms`，0 错误（仅 1 条既有 `/patterns POST 405` warning） |
| 本地真实 FFmpeg 视频抽帧校验 | 宿主机（调用本机 `ffmpeg.exe`） | **通过（exit 0）** | `extractVideoSampleFrames(sample.mp4, 5)` 真实抽取首/中/尾 3 帧 PNG：`timestamps = [0.2, 2.5, 4.7]s`，每帧 `1,742` 字节 |
| `node scripts/eval-framepilot.mjs --out scripts/eval-results.mock.json` | 沙箱内 | **通过（exit 0）** | 输出 MetroPods M1/M2 A/B 验收追踪、28 份简报对照与 20 次故障注入结果 |
| `pnpm test:e2e:mock` 与 `pnpm test:e2e:framepilot` | **未完整执行** | **环境受阻** | 宿主机未安装且未运行本地 Redis（`127.0.0.1:6379` 返回 `ECONNREFUSED`）与 Docker，无法拉起真实 BullMQ Worker 进程。脚本已实现并就绪，启动 Redis 后即可直接执行 |
| 真实第三方付费模型试跑 | **未执行** | **按约束跳过** | 交付规范要求真实模型调用须经用户授权，本次全部使用本地隔离数据库与模拟服务 |

> **模拟覆盖范围说明**：已通过真实 SQLite、真实 Fastify 路由注入测试（`apps/api`）、真实 MSW+JSDOM 前端测试（`apps/web`）、真实 LangGraph `StateGraph` + SQLite 检查点（`packages/creative-workflow`）及真实 FFmpeg 本地抽帧覆盖全部逻辑链路；**尚未覆盖**真实 Redis/BullMQ 跨进程 E2E 运行与真实云端 LLM/生图/方舟视频接口的端到端延迟与画质表现。

---

## 6. 部署依赖、配置示例与手工验收步骤

### 6.1 依赖与配置（`.env.example`）

1. **Redis `6.2+`**：BullMQ 任务队列与 SSE 事件总线必需（本地启动 `redis-server` 或使用 `docker compose up -d redis`）。
2. **FFmpeg**（用于视频评审本地抽帧，至少采样首/中/尾帧）：
   - Linux / Docker：`apt-get update && apt-get install -y ffmpeg`
   - macOS：`brew install ffmpeg`
   - Windows：`winget install Gyan.FFmpeg` 或在 `.env` 中设置 `FFMPEG_PATH=<ffmpeg.exe 完整路径>`
   - **缺省降级行为**：若宿主机未安装 FFmpeg，`extractVideoSampleFrames` 返回 `FFMPEG_NOT_AVAILABLE`，视频评审自动保留原视频并转 `NEEDS_MANUAL_REVIEW`，不会误判通过。
3. **环境变量**：复制 `.env.example` 为 `.env`，生成 32 字节 Base64 `ECOMGEN_MASTER_KEY`；如需运行本地模拟 E2E，请使用独立数据目录与独立队列名（`scripts/e2e-mock.mjs` 使用 `data-e2e-mock`，`scripts/e2e-framepilot.mjs` 使用 `data-e2e-framepilot` 与 `framepilot-e2e-<timestamp>`，互不干扰默认 `./data`）。

### 6.2 手工验收步骤（Web 界面 + 命令行）

1. **启动服务**：确保 Redis 在 `127.0.0.1:6379` 运行后执行 `pnpm dev`（或 Docker Compose `docker compose up -d --build`）。
2. **模型设置（设置抽屉）**：点击右上角「设置」→ 添加 Provider，分别配置推理模型（开启「视觉」与「视觉评审」）、生图模型、方舟视频模型与 Embedding 模型（选择「向量 · Embedding (OpenAI)」并填写维度），点击「测试」验证连通性；检查浏览器 `localStorage` 不含明文 API Key。
3. **广告知识库（P1）**：打开项目工作台 → 点击顶部栏「**知识库**」→ 录入或导入 MetroPods M1 v1（白色、触控播放）、品牌规范（禁用全网第一）与 M2（主动降噪）文档 → 在「检索来源验证」页输入「白色 触控播放 主动降噪」并按型号 `M1` 过滤，确认不返回 M2 且未配 Embedding 时明确提示 `BM25_ONLY` 降级原因。
4. **分支自动编排与确认（P0/P2/P3）**：切至「视频生成 → 节点画布」→ 点击右上角「**自动编排**」→ 输入含「主动降噪」的简报与预算上限 → 点击「运行分支」→ 确认停靠在 `AWAITING_EVIDENCE` 且未产生付费任务 → 改写为「轻触耳机，继续播放播客」重新检索 → 停靠在 `AWAITING_CONFIRMATION` → 刷新页面验证运行记录与等待状态从服务端完整恢复 → 点击卖点「查看原文」验证跳转并高亮知识库原文偏移 → 点击「确认剧本与预算并开始生成」。
5. **定向修复与交付门禁（P4）**：在「自动编排」抽屉查看各镜视觉评审结果与上下文 Token 预算审计，对单个镜头触发「定向修复」（画面/运镜/字幕）确认影响范围；切至「镜头与画面」验证版本号 `vN`、锁定镜头、运镜编辑与资料撤回后的「资料已撤回·待复核」提示；切至「成片导出」检查「交付清单与评审状态」，验证存在未通过/待复核镜头时必须勾选「人工确认放行」才允许导出交付包。
6. **在有 Redis 的环境下复现全进程 E2E**：
   ```bash
   pnpm test:e2e:mock
   pnpm test:e2e:framepilot
   pnpm eval:framepilot
   ```
