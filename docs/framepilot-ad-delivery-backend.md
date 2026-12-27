# FramePilot 广告投放后端开发方案

适用范围为当前 FramePilot（EcomGen）工作区的广告生产、计划、审核、投放、优化和复查。本文是开发设计，所有新增表、接口、任务和策略均为拟实现项。平台信息来自公开文档，未使用广告主账号联调，未提交广告或变更预算。

## 1. 交付目标和范围

建议先打通一个店铺、一个商品、一个已授权投放账号、两版素材。以商品成交为目标，验证一次从创意生产到广告效果复查的完整流程。优先接入具备实际授权的电商推广产品。具备千川权限时，优先选择抖音巨量千川的一个明确场景。仅具备聚光或快手报表权限时，先接入报表，把写入动作留在本地预演。

建立三条独立链路。

- **创意生产**由现有工作台提供素材、剧本、分镜、成图和视频，广告模块负责冻结投放版本。
- **广告投放**管理经营目标、账户权限、平台计划、审核状态、预算、启停以及报表同步。
- **投放优化**使用量化规则发现异常，Agent 结合证据提议改动，系统校验授权后执行，复查结果回到创作工作台。

最终验收时，一个计划能追溯到具体商品、素材版本、平台计划 ID、审核记录、指标快照、调整指令、执行回执及复查结论。没有广告账户时，使用独立的 Mock 适配器和脱敏报表验证同一套流程。

## 2. 当前功能盘点

基于当前工作区代码检查，投放业务主要集中在 `apps/web/src/features/ads`。现有 [API 路由注册](../apps/api/src/app.ts)、[SQLite 初始化](../packages/core/src/database.ts) 和 [任务队列](../packages/jobs/src/index.ts) 中未找到广告投放专用路由、持久化表和作业类型。

| 业务环节 | 当前实现 | 仍需开发 |
| --- | --- | --- |
| 项目与素材 | [delivery.ts](../apps/web/src/features/ads/delivery.ts) 读取项目图片、输出和浏览器 TVC 版本，过滤过期或待复核镜头 | 服务端投放素材清单、版本冻结、文件校验、版权与授权、成片导出和平台素材 ID 映射 |
| 商品经营目标 | [planning.ts](../apps/web/src/features/ads/planning.ts) 按单价、成本、期望利润计算广告费，按成交金额估算利润 | 商品和 SKU、价格及成本快照、库存、退款、订单归因、经营指标口径 |
| 账户与权限 | 四个示例账户，项目选择可读取现有项目 API | 开发者应用、广告主授权、账户同步、权限与到期状态、凭据管理、账户和项目绑定 |
| 新建计划和推荐 | [PlanEditor.tsx](../apps/web/src/features/ads/PlanEditor.tsx) 支持多账户和素材组合、预算、目标、日期、文案，推荐按品类关键词套用本地规则 | 服务端草稿和版本、平台能力校验、真实可选项、基于历史数据的推荐、预览与审批 |
| 预检与平台审核 | [strategy.ts](../apps/web/src/features/ads/strategy.ts) 检查手工勾选项和禁用词，[PlanControls.tsx](../apps/web/src/features/ads/PlanControls.tsx) 手动登记审核结果 | 资质与媒体检查、提交审核、查询或接收平台结果、拒审原因映射、复审和审核失效 |
| 启停与调预算 | 手动变更本地计划状态，按同账户计划成本和剩余预算计算调拨，撤销依赖组件内快照 | 真实启停、时间窗、超支保护、平台预算更新、跨请求幂等、执行对账、补偿和持久化回退 |
| 报表与待办 | [PlanReview.tsx](../apps/web/src/features/ads/PlanReview.tsx) 手填累计报表，[AutomationPanel.tsx](../apps/web/src/features/ads/AutomationPanel.tsx) 按列表派生待办，[OverviewChart.tsx](../apps/web/src/features/ads/OverviewChart.tsx) 提供示例趋势 | 报表拉取、增量回补、时间维度、归因成熟度、退款修正、持久化待办、事件通知 |
| 投放优化 Agent | [diagnosis.ts](../apps/web/src/features/ads/diagnosis.ts) 使用本地规则，[OptimizationAgent.tsx](../apps/web/src/features/ads/OptimizationAgent.tsx) 提供文案模板、改版草稿与示例复查 | 模型推理、受控工具、证据快照、建议审批、自动跟踪、实验复查、效果归因 |
| 生产回流 | [WorkbenchPage.tsx](../apps/web/src/features/workbench/WorkbenchPage.tsx) 通过 URL 关联本地复盘备注，支持回到创作界面 | 服务端改版任务、原素材版本绑定、生成任务回执、重新审核、对照实验跟踪 |

**第一处必须改的边界**是 [Recommendation.tsx](../apps/web/src/features/ads/Recommendation.tsx) 的 `save()`。当前整份计划列表写入 `localStorage`，按项目键读取。刷新可以保留数据，换浏览器或多端并发无法共享同一份状态。浏览器切换到“投放中”、勾选“已通过”或开启策略，均不会向广告平台提交指令。

**第二处是素材身份。** `clip:<versionId>:<shotId>` 依赖 [tvcStore.ts](../apps/web/src/features/workbench/tvcStore.ts) 的本地状态。保持现有前端媒体 ID 和回流路由，新增服务端素材快照 ID。只有画布或成片导出的真实文件，才能提交平台。单镜 MP4、时间轴预览和完整成片分别记录，禁止把预览地址当成完整视频。

**可复用能力。** 现有 [创作编排 API](../apps/api/src/routes/creativeRuns.ts)、[画布任务](../apps/api/src/routes/canvas.ts)、[任务指纹和外部请求标记](../packages/core/src/repositories/jobRepository.ts)、[Pi Agent 运行时](../packages/agent/src/runtime.ts)、[知识库检索](../apps/api/src/routes/knowledge.ts)、[SecretBox](../packages/core/src/secrets.ts) 与 [SSE](../apps/api/src/routes/meta.ts) 可以直接支撑新增链路。现有 Agent 负责创意规划。投放决策、平台授权与远端执行需要独立实现。

## 3. 架构与代码落点

沿用 TypeScript、Fastify、BullMQ、Redis、SQLite 和 TypeBox。第一版采用单实例 API 与独立 Worker，避免引入微服务。平台接口和模型均由后端访问。

```mermaid
flowchart LR
    UI[投放控制台与创作工作台] --> API[Fastify 投放 API]
    API --> DB[(SQLite 计划与指令)]
    DB --> OUT[事务发件箱]
    OUT --> Q[BullMQ 投放队列]
    Q --> SYNC[账户与报表同步]
    Q --> EXEC[平台执行器]
    Q --> OPT[规则引擎与投放 Agent]
    SYNC --> AD[平台适配层]
    EXEC --> AD
    AD --> PLAT[巨量千川 / 聚光 / 磁力引擎]
    SYNC --> DB
    EXEC --> DB
    OPT --> DB
    OPT --> RAG[项目知识库]
    OPT --> CREATIVE[现有创作编排]
    CREATIVE --> DB
    DB --> SSE[SSE 通知]
    SSE --> UI
```

| 目录 | 主要改动 |
| --- | --- |
| `packages/contracts/src` | 统一计划、版本、审核、报表、策略、动作、Agent 输出的 TypeBox 契约。生成 OpenAPI 和前端类型 |
| `packages/core/src` | 增加投放表迁移、仓储、事务、凭据和审计。将金额计算、策略、预检提取为无浏览器依赖的共享领域函数 |
| `packages/ad-platforms` | 新增平台适配包，含 Mock、OceanEngine、XHS、Kuaishou 子模块。每种广告产品独立映射 |
| `packages/jobs/src/index.ts` | 增加投放专用队列、任务类型及重试策略。与生成队列分开限流，避免长视频任务阻塞停投 |
| `packages/agent/src` | 新增投放推荐、异常诊断和复查三个结构化工作流，复用 Pi Agent 的流控制和输出校验 |
| `apps/api/src/routes/ads` | 账户授权、计划、报表、审核、策略、审批、执行状态和回调入口 |
| `apps/worker/src/ads` | 同步、审核、调度、决策、执行、回读、补偿、复查和异常恢复 |
| `apps/web/src/features/ads` | 改用 API 查询与更新，按事件刷新计划和待办，保留已有交互和素材入口 |

规则和平台适配必须分层。领域层只理解经营目标、报表、策略和允许的动作。平台的字段、价格单位、枚举、限流及回执在适配层转换。API 在数据库事务内保存业务状态和待发任务，执行器在事务外调用平台。

## 4. 平台接入

### 4.1 授权之前核清产品和场景

前端目前只有抖音、小红书、快手三个渠道。后端必须区分 `platform`、`product`、`accountType` 和 `scene`。例如抖音巨量广告与巨量千川的计划、指标和权限存在差异。统一界面要按实际授权能力展示可选项。

| 平台 | 优先接入场景 | 公开信息已确认 | 需要账号联调确认 |
| --- | --- | --- | --- |
| 抖音 | 巨量千川商品推广，明确选择千川产品和计划类型 | 巨量引擎有开发者授权和账户查询。千川部分全域场景可查询素材审核状态、更新预算与计划状态 | 商品类型、计划创建参数、素材上传方式、报表维度、初始状态、权限范围、限流与回调 |
| 小红书 | 聚光 Marketing API，先读计划与报表，再做创编 | 官方入门资料列出数据报表和接入流程，聚光有定向、搜索词及创编能力 | 当前应用是否有创编、素材绑定、审核查询、启停、改预算权限。区分笔记、商品和站外推广 |
| 快手 | 磁力引擎 MAPI，电商场景进一步确认磁力金牛权限 | 开放平台介绍账户、广告组、计划、创意管理和实时、离线报表 | 金牛具体场景、商品资质、素材/计划层级、订单口径、写入范围及审批条件 |

官方参考：[巨量引擎接入指南](https://open.oceanengine.com/labels/10) · [聚光 Marketing API 入门](https://ad.xiaohongshu.com/openApiDoc?articleId=3047&categoryId=761) · [聚光定向与搜索主题](https://ad.xiaohongshu.com/next_help/docs/2be1163fd8f18237543a57a43bd73a98) · [快手磁力引擎开放平台](https://developers.e.kuaishou.com/) · [磁力金牛](https://niu.e.kuaishou.com/)。

### 4.2 巨量引擎可核对的接口示例

下表用于首轮联调准备。不同产品的接口不能混用。除授权换取令牌外，示例业务域名为 `https://api.oceanengine.com`。全域管理示例接口前缀为 `/open_api/v1.0/qianchuan/uni_promotion`。

| 用途 | 方法和路径 | 核实来源与注意事项 |
| --- | --- | --- |
| 授权码换令牌 | POST `https://ad.oceanengine.com/open_api/oauth2/access_token/` | [接入指南](https://open.oceanengine.com/labels/10)。后台交换并加密保存，刷新时原子替换新旧令牌 |
| 账户列表 | GET `/open_api/oauth2/advertiser/get/` | [已授权账户](https://open.oceanengine.com/docs/1697467748096067)。核实账户类型和授权关系，重新授权后刷新账户范围 |
| 全域素材 | GET `/ad/material/get/` | [获取计划下素材](https://open.oceanengine.com/labels/12/docs/1804363488115850)。映射 PASS、REJECT、IN_PROGRESS，保留原始状态和理由 |
| 修改预算 | POST `/ad/budget/update/` | [更新预算](https://open.oceanengine.com/labels/12/docs/1841395352172800)。以元传递更新后的预算，核对对应权限和附加字段 |
| 变更状态 | POST `/ad/status/update/` | [计划状态更新](https://open.oceanengine.com/labels/12/docs/1804364027501580)。执行后回读，不能只根据 HTTP 成功判定投放已生效 |

上述后三项为相对全域管理前缀的路径。各接口的认证位置、字段类型、时间格式和批量返回结果以各自文档为准。新建计划应先在[官方调试入口](https://open.oceanengine.com/tools/visual_debug.html?docId=1804360384937988)确认所属场景，不能由预算接口推测创建地址。千川报表按账号实际开放的报表或数据推送服务确认，不用通用广告报表替代全域口径。

聚光、快手暂不预填未经确认的 URL。联调人员需登记每个操作的文档版本、产品、权限点、请求示例、状态枚举、指标口径和脱敏响应样本，再开放对应按钮。未获写权限时允许查看报表、生成建议和导出人工操作清单。

**接口验证清单。** 先用只读接口确认授权账户和素材状态，再获取该产品支持的指标字典、报表层级及预算定义。记录文档版本和脱敏请求响应作为契约测试样本。将成功、部分成功、业务错误、限流和授权失效分别映射。不能仅根据 HTTP 200 判断业务成功；保存平台业务码和请求 ID。对大整数平台 ID 检查 JSON 解析精度。

### 4.3 账户接入步骤

1. 申请适合自研或服务商用途的开发者应用，准备主体资质、广告账号、回调地址和所需权限。个人项目是否可获批要以平台审核为准。
2. 由后端发起授权，生成一次性 `state` 并绑定当前用户、项目和平台。回调核验来源、有效期、授权范围及防重放标识。按平台规定完成令牌交换或凭据配置。
3. 服务端加密保存凭据，返回账户名称、授权状态、到期时间和能力清单。刷新令牌使用账户级互斥和版本比较，避免多个 Worker 并发刷新。
4. 用户选择允许绑定的账户。后台只读同步商品、计划、素材和报表，确认金额单位、时间和平台后台一致。
5. 有写权限时，用允许测试的账户验证素材上传、创建暂停状态的计划、审核查询、启停和预算更新。不能保证创建后保持暂停的场景，必须单独确认可能产生消耗的动作。
6. 失去授权时，立即冻结新写入，保留历史数据，标记远端状态待核实。若远端可能仍在投放，明确提醒用户到平台后台确认，不能显示为已暂停。

### 4.4 适配器契约

```ts
interface AdPlatformAdapter {
  capabilities(accountId: string): Promise<Capabilities>
  listAccounts(connectionId: string): Promise<Account[]>
  listProducts(accountId: string): Promise<Product[]>
  syncPlans(input: SyncInput): Promise<Page<RemotePlan>>
  uploadCreative(input: CreativeUpload): Promise<RemoteCreative>
  validatePlan(input: PlanRevision): Promise<ValidationResult>
  createPlan(input: CreateCommand): Promise<RemoteReceipt>
  fetchReview(input: RemoteRef): Promise<ReviewResult[]>
  fetchPlan(input: RemoteRef): Promise<RemotePlan>
  fetchReport(input: ReportQuery): Promise<Page<MetricRow>>
  updateBudget(input: BudgetCommand): Promise<RemoteReceipt>
  setDeliveryState(input: StateCommand): Promise<RemoteReceipt>
}
```

`Capabilities` 至少声明支持的营销目标、计划层级、素材格式、定向和出价字段、预算单位与范围、报表粒度、审核方式、可写动作、能否暂停创建、是否支持幂等和可用限流策略。页面根据能力渲染表单。接口不支持时显式返回 `UNSUPPORTED_CAPABILITY`。平台创建即送审时，将创建与送审建模为一次动作，禁止重复提交。

## 5. 数据库和状态机

### 5.1 核心表

沿用项目 SQLite 数据库，新增带 `ad_` 前缀的表。主键使用 UUID，平台 ID 一律按字符串保存。金额统一整数分，时间戳使用 UTC，报表日界线保留账户时区。计划关联 `project_id`，所有查询和写入都检查用户、项目和账户的绑定关系。以下字段为核心列，省略通用时间戳。

| 表 | 核心字段与约束 |
| --- | --- |
| `ad_connections` | owner_id、platform、app_ref、credential_ciphertext、expires_at、token_version、status；令牌只在服务端解密 |
| `ad_accounts` / `ad_project_accounts` | connection_id、external_id、product、account_type、scope、capabilities_json、timezone、currency；账户绑定明确到项目 |
| `ad_products` | project_id、sku、destination、price_fen、unit_cost_fen、profit_target_fen、inventory、tracking_ref、source、checked_at |
| `ad_plans` | project_id、account_id、product_id、name、goal、current_revision_id、desired_state、remote_state、row_version、archived_at |
| `ad_plan_revisions` | plan_id、revision、parent_revision_id、product_snapshot、placement、schedule、copy、strategy_version、content_hash；(plan_id, revision) 唯一 |
| `ad_creative_snapshots` | project_id、source_type、source_id、source_version、storage_key、sha256、mime、duration_ms、rights_status、review_required |
| `ad_remote_bindings` | account_id、resource_type、local_id、external_id、remote_version、synced_at；按账户和远端资源类型唯一 |
| `ad_reviews` | revision_id、creative_id、scope、remote_status、reason_code、reason_text、checked_at、source、proof_ref；审核按版本绑定 |
| `ad_strategies` | plan_id、version、mode、thresholds_json、authorization_json、enabled、next_eval_at；策略修改保留旧版本 |
| `ad_metric_rows` | account_id、resource_id、granularity、bucket_start、metric_scope、attribution_window、spend_fen、views、clicks、orders、sales_fen、refund_fen、observed_at、revision |
| `ad_sync_cursors` | account_id、resource_type、cursor、last_success_at、watermark、stale_reason；按账户和资源独立 |
| `ad_decisions` | plan_id、revision_id、strategy_version、evidence_snapshot、context_refs、model_id、prompt_version、output_json、status、expires_at |
| `ad_actions` | decision_id、action_key、account_id、resource_id、before_json、target_json、state、provider_request_id、result_json、attempt、reconcile_at；action_key 唯一 |
| `ad_approvals` / `ad_audit_events` | action_id、operator、role、payload_hash、decision、timestamp、reason；只追加，敏感字段脱敏 |
| `ad_experiments` | original_revision_id、variant_revision_id、creative_run_id、hypothesis、changed_variable、control_conditions、baseline、follow_up、conclusion |
| `ad_outbox` / `ad_inbox` | event_key、topic、payload_ref、delivery_status、attempts、available_at；保存待发事件和已处理回调的唯一标识 |

报表唯一键至少包含账户、平台产品、资源层级、资源 ID、时间粒度、时间桶、指标口径和归因窗口。重复拉取同一桶写入最新快照，旧值保留在修订记录中。禁止把日累计值按拉取次数相加，也不能同时累加计划层与素材层报表。只有可比窗口、币种和统计口径相同的数据才能合并。

在上述表基础上补充 `ad_tasks`（project_id、plan_id、revision_id、issue_type、dedup_key、priority、status、evidence_ref、resolved_at）与 `ad_metric_snapshots`（snapshot_id、window、watermark、source、immutable_rows、checksum）。同一问题在未关闭时只有一个待办。保留用于对账的历史快照，避免新的报表覆盖原决策证据。

### 5.2 独立状态和待办

| 状态域 | 建议状态 |
| --- | --- |
| 授权 | CONNECTED / EXPIRED / REVOKED / MISSING_SCOPE |
| 草稿与审核 | DRAFT / PRECHECK_FAILED / SUBMITTED / REVIEWING / APPROVED / REJECTED / INVALIDATED |
| 投放 | NOT_CREATED / PAUSED / SCHEDULED / ACTIVE / ENDED / BLOCKED / UNKNOWN |
| 策略 | OFF / OBSERVE / SUGGEST / APPROVAL_REQUIRED / AUTO / SUSPENDED |
| 动作 | PROPOSED / APPROVED / QUEUED / SENDING / VERIFYING / APPLIED / REJECTED / EXPIRED / UNKNOWN / COMPENSATING / REVERTED |
| 复查 | WAITING_DATA / READY / REVIEWED / INCONCLUSIVE |

投放状态以平台最近一次有效回读为准，另存用户期望状态和同步时间。草稿允许未完成配置。修改文案、商品页、素材或平台要求重审的字段时，生成新版本、标记审核失效并撤销尚未执行的旧版本动作。已在投的原版本保留独立状态，除非明确发出停投命令。

待办由服务端按照审查失败、数据过期、预算告警、审批待确认、改版待复查等事件生成。一个计划可同时存在多个待办，按问题和版本去重。处理完成后关闭对应待办，重新计算其它问题。前端筛选只改变展示范围，不改变异常判定的统计范围。

## 6. FramePilot 内部接口

以下是建议新增的内部接口，统一前缀 `/api/v1`。项目内接口用 `P = /projects/:projectId/ads` 表示。所有写请求校验身份、范围、版本及幂等键。涉及远端调用的请求返回 `202 Accepted` 和操作 ID，查询动作或事件可查看最终结果。

| 接口 | 用途 |
| --- | --- |
| POST `/ads/connections/:platform/authorize`、GET `/ads/oauth/:platform/callback` | 开始授权和回调处理。需要其它授权形式的平台单独适配 |
| GET `P/accounts`、POST `P/accounts/:id/bind`、GET `P/accounts/:id/capabilities` | 查询可授权账户、绑定项目、获取能力 |
| POST `P/products`、PATCH `P/products/:id` | 保存商品经济模型、落地页、库存及追踪信息 |
| POST `P/creatives/snapshots` | 冻结项目素材和文件版本，返回服务端素材 ID |
| POST `P/plan-recommendations` | 根据商品和账户能力创建推荐任务，返回可编辑草稿建议 |
| GET / POST `P/plans`、GET / PATCH `P/plans/:id` | 查询、批量建草稿、编辑及版本管理 |
| POST `P/plans/:id/preflight` | 本地校验，返回字段级错误、证据及可修复入口 |
| POST `P/plans/:id/submit`、GET `P/plans/:id/reviews` | 提交平台审核、查询审核历史 |
| PUT `P/plans/:id/strategy`、POST `P/plans/:id/evaluate` | 保存版本化策略、手动发起决策或预演 |
| POST `P/plans/:id/actions` | 提交启停、预算调整、回退等指令 |
| GET `P/actions/:id`、POST `P/actions/:id/approve`、POST `P/actions/:id/reject` | 查看执行过程和审批，禁止直接修改结果 |
| GET `P/metrics`、POST `P/reports/import`、POST `P/sync` | 查询报表、手工导入、触发同步，记录来源 |
| GET `P/tasks`、GET `P/decisions/:id` | 待处理列表、判断依据和执行建议 |
| POST `P/experiments`、POST `P/experiments/:id/review` | 创建改版对照、复查并记录结论 |
| POST `/ads/webhooks/:platform` | 接收平台明确支持的推送，按官方签名规范验证、去重并异步处理 |

示例为预算调整意图。操作者不能在批准时替换预算、账户或素材。服务端核验计划版本、动作摘要和有效期，并重新读取平台状态。

```json
{
  "kind": "SET_BUDGET",
  "decisionId": "decision-001",
  "expectedRevision": 7,
  "expectedBudgetFen": 100000,
  "targetBudgetFen": 110000,
  "strategyVersion": 3,
  "evidenceSnapshotId": "snapshot-042"
}
```

请求头使用 `Idempotency-Key`。相同键和相同内容返回原动作，内容不同返回 409。不同请求键命中同一业务动作时仍由服务端动作唯一约束去重。接口返回 `actionId`、`status`、`requiresApproval`、`blockers` 和 `expiresAt`，不返回令牌或用户凭据。

前端用现有 REST hooks 拉取计划和待办，SSE 只通知缓存失效。页面统一展示最近同步时间、审核来源、平台实际状态和执行回执。异步任务未完成前显示处理中。

## 7. 数据同步和经营指标

### 7.1 拉取与修订

- 初次接入先同步账户和计划，再回补可获取的历史报表。起始窗口建议 7 天，受平台权限和可用区间约束。
- 后续以账户为单位调度，优先同步投放中计划和审核中的素材。初始配置可设为 15 分钟轮询一次，实际间隔按平台限流和报表更新频率调整。
- 如有平台推送，先验签和去重，再入队。定时查询负责补漏和回读。平台不提供推送时只使用轮询。
- 按平台归因窗口回补最近几天的数据，记录每次修订、平台时间、采集时间和最新可用时间桶。迟到订单和退款可能改变历史结论，更新时创建新快照，旧决策保留原证据。
- 当数据过期、部分缺失、归因窗口未结束、跨时区或平台累计和明细不一致时，允许查看和提示，暂停依赖这些数据的自动预算动作。
- 人工录入、Mock、平台数据分别标记来源。手工输入只用于预览或人工判断，不触发自动扣费动作。报表未返回时显示缺失，不能将缺失视为零。

### 7.2 统一指标

| 指标 | 计算和使用 |
| --- | --- |
| 目标成交成本 | 单价 − 单均非广告成本 − 期望单均利润。结果小于或等于 0 时阻止自动启用 |
| 目标投产比 | 单价 ÷ 目标成交成本。展示最低要求时按两位小数向上取整 |
| CTR | 点击 ÷ 曝光 |
| 点击后成交率 | 同一点击归因口径下的成交单数 ÷ 点击。平台若包含曝光归因，不能直接套用 |
| CPA | 消耗 ÷ 归因成交单数。零单显示未成交，另设无转化消耗告警 |
| ROAS | 归因成交金额 ÷ 消耗。必须展示是否含退款和归因窗口 |
| 预估贡献利润 | 净成交金额 − 对应订单非广告成本 − 广告消耗。缺少成本或有效成交口径时显示待补录 |
| 预算消耗进度 | 已消耗 ÷ 当前预算。区分日预算、总预算和账户剩余额度 |

例子中商品售价 199 元，非广告成本 139 元，目标利润 20 元。可用广告费为 40 元，最低投产比为 4.98。若实际每单消耗 35 元，按同一价格和成本估算，每单贡献利润 25 元。应避免在成本中已计入预计退款后，又重复扣除相同退款。只有拿到订单结算和退款数据才能核算实际利润。

## 8. Agent 自动投放设计

### 8.1 分工与控制权限

| 模块 | 负责 | 输出 |
| --- | --- | --- |
| 投放推荐 Agent | 结合商品事实、预算、历史同类计划和平台能力，提出可编辑方案 | 人群、定向、搜索词、时段、出价类型、素材测试假设及依据 |
| 量化规则引擎 | 计算成本、利润、阈值、样本量、权限和预算下限 | 可执行动作集合、建议额度、拒绝原因 |
| 优化 Agent | 对异常定位证据，提出可验证假设和创意改版任务 | 结构化决策、对照条件、复查要求 |
| 执行器 | 核验已授权的动作，发送平台请求、回读与对账 | 远端回执、实际状态和审计记录 |
| 复查任务 | 在指定观察期结束后比较表现，检查是否达到回退条件 | 保留、继续观察、回退或重新生成素材 |

先采用单个投放 Agent 加三个独立工作流，复用 Pi Agent Core。定时检查、重试、权限、金额计算全部由确定性代码完成。模型没有平台令牌、数据库写权限或直接调预算的工具。

初期用 BullMQ 加 SQLite 持久状态机。若后续出现跨天审批、分支等待、恢复和多轮复查，再引入 LangGraph JS 编排。使用持久化 checkpointer 和独立 `thread_id`。人工确认通过 `interrupt` 暂停、通过 `Command` 恢复。外部写入单独交给动作执行器，避免恢复时重复执行。参考 [LangGraph 中断机制](https://docs.langchain.com/oss/javascript/langgraph/interrupts) 和 [持久化检查点](https://docs.langchain.com/oss/javascript/langgraph/checkpointers)。

### 8.2 工具与上下文

只读工具由后端绑定当前项目、账户和计划范围，模型不得通过参数扩大访问范围。

| 工具 | 输入 | 返回 |
| --- | --- | --- |
| `get_plan_snapshot` | 计划版本 ID | 商品、创意、状态、营销目标、目标成本和已生效策略 |
| `get_metric_window` | 时间窗、粒度、指标 | 统一口径的指标、归因成熟度、数据时间、证据 ID |
| `compare_creatives` | 对照组 ID | 同商品、受众、渠道和周期的对照数据及不可比原因 |
| `get_recent_actions` | 计划 ID | 最近调整、冷却期、平台回执和复查状态 |
| `get_platform_capabilities` | 绑定账户 | 当前产品可用的投放字段和可执行动作 |
| `search_policy_and_cases` | 关键词、平台、行业、有效日期 | 规则条款、审核案例和同类实验，附来源和版本 |
| `get_creative_summary` | 已冻结的素材版本 ID | 当前文案、前几秒画面摘要、已核实商品事实和禁用表达 |

实时预算、状态、库存和报表直接查结构化数据。RAG 复用现有项目知识库，检索规则、拒审案例、素材表现和历史改版经验。规则文档按平台、产品、行业、有效期管理，失效规则不能进入决策。检索结果只作为参考证据；执行限制由经过确认的规则版本提供。

上下文构建顺序为系统约束、当前计划快照、量化异常、对照数据、近期动作、规则证据和历史结论。每次只保留必要信息，初始建议最多 5 个证据片段和 3 次最近调整。工具调用次数、响应长度、超时和模型费用设上限。模型配置失效或结构化输出失败时，降级为规则告警。

现有 Pi Agent 的 `sessionId` 主要用于模型调用和缓存，新增 `decisionId`、`runId`、`experimentId` 追踪业务过程，按项目和账户隔离。仅持久化结构化依据、摘要和结果，不保存敏感凭据或模型私有推理过程。

### 8.3 结构化输出与执行校验

例子中两版素材各消耗 600 元，曝光均为 12,000。A 版点击 480 次、成交 24 单；B 版点击 240 次、成交 12 单。两版点击后成交率都是 5%，但 B 版 CTR 只有 2%，A 版为 4%。优先验证开场吸引力，同时核实定向和版位是否一致。

```json
{
  "planRevisionId": "rev-b-1",
  "evidenceIds": ["report-a-7d", "report-b-7d"],
  "observation": "B 版点击率 2%，A 版 4%，两版点击后成交率均为 5%",
  "hypothesis": "开场吸引力可能不足",
  "uncertainties": ["需确认版位、受众和归因窗口一致"],
  "recommendation": "CREATE_VARIANT",
  "creativeBrief": {
    "change": "前 3 秒突出地铁通勤场景",
    "keep": ["商品卖点", "受众", "落地页"],
    "metric": "CTR"
  },
  "review": { "primaryMetric": "CPA", "minimumOrders": 10 }
}
```

输出通过 TypeBox 校验后再校验业务不变量。证据 ID 必须属于本次快照，动作必须在可用能力集合内，引用的商品事实必须可验证。模型不能自行设置可花金额、审批结果、审核通过状态或实际回退窗口。模型给出的复查条件只能作为建议，最终执行以已保存策略为准。

### 8.4 自动运行等级

| 等级 | 允许行为 |
| --- | --- |
| OBSERVE | 拉报表、发现异常、生成待办 |
| SUGGEST | 生成计划和改版建议，显示预计影响 |
| APPROVAL_REQUIRED | 用户确认指定版本和金额后执行 |
| AUTO | 仅执行用户预先授权的动作，受账户、商品、金额、时间和频率约束 |
| SUSPENDED | 停止新自动动作，保留监控和对账 |

默认只读。新增真实计划、首次启投、增加账户总预算、变更投放目标、突破上限及付费生成素材应单独确认。自动化第一版仅开放限定范围的暂停和预算调整。恢复投放要重新检查审核和实际授权。

例如，用户可明确授权项目 A 下账户 B 的两条计划在指定日期内每日最多调整一次，单次不超过 100 元、总预算不增加。上述额度仅是例子。系统把授权作为独立记录保存，包含操作类型、账户与计划白名单、单次和累计限额、允许时段、失效时间及撤销时间。动作从审批到执行之间，授权范围、素材版本或预期预算改变时，旧批准失效。

## 9. 量化策略、执行与回退

### 9.1 规则优先级

1. 检查账户授权、平台权限、计划状态、素材审核、库存、转化追踪和紧急停用开关。
2. 检查报表新鲜度、归因成熟度、样本量、观察期和最近的变更。
3. 检查总预算、已消耗、计划上限、每日最大变化、冷却时间及平台支持的调整步长。
4. 根据目标成本和利润决定继续观察、暂停、调拨或提出改版。对数据不足的计划先给出原因。
5. 确定可执行动作与最终参数，向 Agent 提供解释所需证据。策略、证据或版本变化后重新计算。
6. 根据授权送审或执行，随后回读远端状态并安排复查。

首版可沿用前端的 10 单、单次调拨 10%、回退线 20% 作为演示值。这些数值不是平台标准。真实账户要根据商品、客单价、数据延迟和投放节奏配置。增加零单消耗阈值、最大日调整次数和最短观察间隔。策略存储版本，指标更新不能自动改变授权额度。

**规则与动作示例**

| 目前观测 | 行动 | 后续验证 |
| --- | --- | --- |
| 成本偏高且点击率低，样本满足要求 | 生成开场改版任务，优先对照测试 | 观察点击率和最终成交成本 |
| 点击率正常，点击后成交偏低 | 检查商品页、库存、价格和归因，先发待办 | 确认是否恢复成交，记录商品页变化 |
| 零单且消耗超过设置的止损线 | 先检查追踪和数据延迟，满足明确授权时暂停 | 查询平台是否已暂停，核实迟到订单 |
| 成本低于目标且预算吃紧 | 计算允许的增量，检查账户限额及库存 | 用下一个完整观察窗复查新增订单成本 |
| 数据无法比较或平台变更了预算 | 禁止自动调拨，发出核对待办 | 同步新版本后重新评估 |

### 9.2 预算调拨

一组可比较的计划满足条件时，规则引擎计算：

```text
可调金额 = min(
  供给方当前预算 × 单次比例,
  供给方预算 − 已消耗 − 安全余量,
  接收方上限 − 接收方当前预算,
  当日剩余授权额度
)
```

按平台步长向下取整，金额不足最小调整单位则不执行。前端现有调拨仅支持同账户、商品成交目标；服务端进一步限制同商品、同预算周期、同币种和同统计口径。两个计划的目标不一致时应分别判断是否达标。跨平台先只比较效果，不做自动资金划转。

例子中 A、B 预算均为 1,000 元，实际成本分别为 25 元和 50 元，目标 30 元。假设上限、剩余预算和授权允许，调拨 100 元后 A 为 1,100 元、B 为 900 元。这里只调整计划预算上限，不代表把账户余额直接转账。

### 9.3 可靠执行与异常恢复

- 每个写操作先在数据库中持久化唯一业务动作和指令。业务键至少绑定账户、目标资源、计划版本、动作类型、策略版本、观察窗口和目标值。Worker 使用条件更新领取动作，重复消息只能读取同一执行状态。
- 执行前校验远端当前值、授权范围、有效期、平台并发修改和账户剩余额度。若外部配置已变更，标记冲突并重新生成建议。
- 将请求开始标记持久化后再向平台发送。平台允许幂等键时沿用同一键。成功后保存平台请求 ID、回执和远端状态，再通过查询核对。
- 网络超时或进程退出后，状态为 UNKNOWN，先查询远端。只有能确认原请求未生效并且仍在授权期内才考虑重试。无法判断时转人工，不能盲目重新创建计划或重复加预算。
- 两条计划调拨通常是两次独立写操作。先降低供给方预算，确认生效后再提高接收方预算。若第二次失败，只有在远端状态未变、已消耗和授权仍满足条件时，才能补偿恢复供给方。否则冻结该组并创建待办。
- 回退基于相同口径的复查窗口。达到回退线后先核对新操作、已消耗、预算下限及权限，再生成独立回退指令。无法还原原额时展示可安全恢复的范围并转人工。

停止自动化只停止系统发起新指令。暂停平台投放是另一项独立动作，必须回读确认，避免用户误解为已经止损。

### 9.4 任务队列和调度

| 任务 | 触发 | 执行要求 |
| --- | --- | --- |
| `ad_account_sync` | 授权后或定时 | 检查账户、权限和活动状态 |
| `ad_review_sync` | 送审后、推送或定时 | 更新审核结果，拒审时生成待办 |
| `ad_report_sync` | 定时、手动或平台推送 | 增量拉取、补漏并生成快照 |
| `ad_evaluate` | 数据就绪或策略变更 | 规则判断并去重生成异常事件 |
| `ad_agent_diagnose` | 异常事件或手动诊断 | 结构化建议，限定费用和调用次数 |
| `ad_execute` | 动作批准或自动授权 | 串行化同账户写操作，发送前二次校验 |
| `ad_reconcile` | 写操作后、超时、重启 | 查询最终状态，处理冲突和补偿 |
| `ad_follow_up` | 到达复查时间并具备成熟报表 | 评估结果、生成回退或新优化任务 |

使用专用队列和独立并发限制。同步任务允许指数退避和抖动，尊重平台限流反馈。写任务禁止通用自动重试。API 或 Worker 重启后扫描待发布事件、处理中动作和到期复查任务；Redis 负责传递任务，SQLite 保存权威业务状态。数据库事务不跨网络请求。

## 10. 素材改版与复查闭环

1. 投放 Agent 创建改版任务，保存原素材、投放证据、建议、需要保留的条件和复查指标。
2. 在项目工作台打开对应任务，使用已有创作能力生成新分镜或素材。经用户确认后通过现有 POST `/api/v1/projects/:projectId/creative-runs` 提交创作快照，GET `/api/v1/creative-runs/:runId` 跟踪进度。素材版本绑定到投放实验，复用现有分支和任务去重。
3. 生成完成后，校验文件、素材归属、审核与版权信息。用户确认后冻结新版，绑定到新的计划版本。
4. 新版重新预检和送平台审核。审核失败时，保留原版和失败原因。旧版仍按其实际状态运行。
5. 按平台支持的实验方式建立对照。若有正式实验工具，使用其分流结果；否则记录受众、投放时间和预算差异，标注为观察性对比。
6. 复查时比较 CTR、点击后成交率、CPA、ROAS 和净利润。样本不足或口径不一致时输出“证据不足”，禁止直接宣称改版提升收益。
7. 保存结论并更新案例库。复查结论带上时间窗、归因口径、样本量和修改变量。下一轮创意规划检索同类案例。

## 11. 前端迁移与账户安全

1. 将现有 `framepilot:delivery:v1:<projectId>` 作为一次性导入来源。先显示可导入计划、丢失素材及冲突项。示例账户及 `sample` 数据禁止导入真实项目。
2. 导入后统一为本地草稿或历史快照，旧审核勾选、投放状态和自动策略不转成真实授权。旧报表标记为手工历史数据。根据导入批次和原始 ID 去重。
3. 计划编辑、待办、Agent 和工作台回流读取同一服务端版本。前端只保留未提交表单，保存成功后重新取数。修改冲突返回 409，提示比较版本。
4. 将项目归属校验扩展到广告账户、计划、报表和素材。上线前新增身份认证、项目成员权限与操作角色。至少包含查看、编辑、批准、执行和管理员。
5. 仅服务端保存平台凭据，复用 SecretBox 或托管密钥服务。敏感信息不能进入浏览器、模型提示、普通日志和队列消息。配置轮换、失效和撤销流程。
6. 回调验签、限流和时间窗去重按各平台规范实现。平台素材上传使用服务端已验证的文件，避免任意外部 URL。账户状态失效时立即暂停自动执行。
7. 公开部署前配置 HTTPS、精确回调地址、来源校验和操作审计。单机试用阶段只监听本地地址；多实例扩展前再评估迁移 PostgreSQL 和托管密钥。

## 12. 实施顺序与验收

| 阶段 | 开发内容 | 验收标准 |
| --- | --- | --- |
| P0 授权核实 | 确认平台、产品、主体、账户、权限和样本报表，建立 Mock 适配器 | 每项操作有文档和能力矩阵，未授权动作不可点击 |
| P1 服务端数据层 | TypeBox、SQLite、投放 API、前端数据迁移、素材快照、待办 | 刷新和跨浏览器可读取同一计划，旧数据导入不会触发投放 |
| P2 只读接入 | OAuth 或平台授权、计划和报表同步、审核回读、对账 | 选定账号的消费、成交与平台后台按同口径核对，重复同步不累加 |
| P3 人工执行 | 本地预检、素材上传、计划提交、审核、启停及预算写入 | 一次明确授权只执行一次，结果可追溯，超时可对账 |
| P4 Agent 与回流 | 推荐、诊断、证据快照、素材任务、复查 | 能从一个异常追溯到改版、复审及真实报表对比 |
| P5 有界自动化 | 影子运行、策略授权、限额、冷却期、自动执行、补偿和回退 | 真实写入前通过回放和故障测试；自动动作无越权、无重复请求、无预算突破 |
| P6 多平台扩展 | 接入聚光和磁力产品对应的已授权能力 | 统一界面能准确区分各平台能力，缺失能力可降级 |

每个阶段均保留可运行演示路径。Mock 适配器模拟授权成功、拒审后改版、报表归因回补和平台写入异常；历史回放仅计算建议。影子运行把建议与真实操作对比，不发送任何平台写请求。

建议 P0 与 P1 并行。若账号暂时没有写权限，P2 到 P5 使用 Mock 或历史数据回放验证。真实投放开关只在完成账号联调和用户授权后开放。个人项目的首个可展示版本做到 P4，随后用 P5 展示自动化工程能力。

### 验收测试与监控

- **单元测试**覆盖金额精度、归因修订、预算上下限、策略临界值、零订单和过期数据。
- **契约测试**覆盖各平台字段映射、API 版本差异、授权失效、限流、重复回调、异步审核和部分成功。
- **故障测试**模拟重复点击、Worker 崩溃、进程重启、执行前后断网、外部后台改预算、预算调拨只完成一半、审查状态变化及审批过期。
- **Agent 评测**使用脱敏历史案例，检查证据引用是否正确、无依据判断率、可执行动作合规率、诊断与人工意见一致性、复查完整性和单次推理成本。
- **集成测试**覆盖从商品经营目标、草稿、送审、启停到报表和新素材复查的完整链路。验证旧版留存、示例数据隔离和跨项目访问控制。
- **运行监控**记录同步延迟、数据缺口、审核积压、未知动作、执行成功率、回读一致率、审批等待时间和自动化暂停原因。预算越界及重复执行为阻断性缺陷。
- **工程验证**遵守仓库 AGENTS.md，执行受影响包构建及测试。契约变更运行 `pnpm gen:openapi`、`pnpm gen:check`、`pnpm lint:openapi`，任务和 Provider 变更运行 `pnpm test:e2e:mock`。

### 首轮开发任务

第一批交付建议限定为四项。将计划数据迁移到 API、建立服务端素材快照、实现账户权限矩阵与 Mock 适配器、打通只读报表同步和待办。完成这四项后，前端的“审核通过”“投放中”“策略已启用”才有统一可信的数据来源，后续才能验证 Agent 的决策和真实执行。
