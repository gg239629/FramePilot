<div align="center">
  <img src="./apps/web/public/framepilot.png" alt="FramePilot Logo" width="76" height="76" />
  <h1>FramePilot</h1>
  <p><strong>本地优先的 AI 电商广告创意工作台 · 电商广告流 × 专业节点画布 × LangGraph &amp; Agent Harness</strong></p>

  <p>
    <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react&logoColor=white" alt="React 19" />
    <img src="https://img.shields.io/badge/Fastify-5-000000?style=flat-square&logo=fastify&logoColor=white" alt="Fastify 5" />
    <img src="https://img.shields.io/badge/LangGraph.js-Checkpointed_Workflow-1C3C3C?style=flat-square" alt="LangGraph.js" />
    <img src="https://img.shields.io/badge/Pi_Agent-Structured_Harness-D97706?style=flat-square" alt="Pi Agent" />
    <img src="https://img.shields.io/badge/SQLite-FTS5_%2B_Hybrid_RAG-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite FTS5 Hybrid RAG" />
    <img src="https://img.shields.io/badge/BullMQ-Redis-DC382D?style=flat-square&logo=redis&logoColor=white" alt="BullMQ & Redis" />
    <img src="https://img.shields.io/badge/OpenAPI-3.1-6BA539?style=flat-square&logo=openapiinitiative&logoColor=white" alt="OpenAPI 3.1" />
    <img src="https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node 22+" />
  </p>

  <p>
    <strong>简体中文</strong> ·
    <a href="./README.en.md">English</a> ·
    <a href="#界面预览">界面预览</a> ·
    <a href="#核心能力">核心能力</a> ·
    <a href="#系统架构与-agent-harness">系统架构</a> ·
    <a href="#离线评测与故障注入验证">评测与可靠性</a> ·
    <a href="#快速开始">快速开始</a>
  </p>

  <br />

  <img src="./docs/assets/framepilot-canvas-workflow.png" alt="FramePilot 多模态节点工作流画布" width="100%" />
</div>

<br />

**FramePilot** 是一套面向电商团队与短视频创作者的本地优先 AI 广告创意工作台。它采用**双模式创作体验**——面向电商运营默认提供「**广告策划 → 分镜与变体 → 成片与投放**」引导式广告流，面向专业创作者可一键切入「**专业画布节点流（文字 / 图片 / 视频 / 音频）**」自由编排；底层由 **广告知识混合 RAG**、**分支 Token 预算治理**、**LangGraph.js 检查点编排**、**视觉评审与定向修复 Harness** 以及 **BullMQ 幂等执行管线** 提供端到端的可控性与可追溯性。

> 在同一项目工作空间内，还可以无缝使用 **电商套图工作台**、**模特库**、**套图工坊**、**全局资产库**、**花型工坊（POD）** 与 **广告投放控制台**。

---

## 为什么是 FramePilot？

| 维度 | 核心设计 | 解决的实际痛点 |
| --- | --- | --- |
| **双模式创作入口** | 默认「电商广告流」（7 大广告母版 + 选品/模特绑定 + 前 3 秒 Hook A/B 裂变），按需切入「专业画布节点流」（4 类自由节点 + Agent 自动建图） | 电商运营零门槛快速出片，专业创作者仍可按节点自由连线、选片与局部重跑 |
| **证据驱动的混合 RAG** | 按 `projectId / productId / brandId / platform / version` 强过滤，并行 SQLite FTS5 BM25 + Embedding 余弦检索，RRF（`k=60`）融合并强制卖点绑定 `chunkId` | 阻断跨型号卖点污染、杜绝无依据夸大与违禁极限词，每条卖点可一键回跳原文偏移 |
| **分支上下文与预算治理** | 按 `(projectId, versionId, branchId)` 隔离多条创意分支历史；4 级优先级 Token 装配（硬约束不可截断，低优历史先摘要后裁剪），纯文本模型自动零图片载荷降级 | 避免同商品多分支串话、长上下文挤掉品牌禁用声明或超出模型窗口 |
| **LangGraph 编排与防重复扣费** | `@langchain/langgraph` `StateGraph` + SQLite 持久化检查点；缺证/预算/剧本确认先暂停再扣费；写前标记 `EXTERNAL_REQUEST_STARTED` 并持久化远端 `providerTaskId` | 浏览器刷新、服务重启或 Worker 崩溃后从最近有效节点恢复，绝不重复向生图/视频供应商下单 |
| **视觉评审与定向修复 Harness** | 独立视觉评审模型 + 本地 FFmpeg 首/中/尾抽帧；按依赖关系计算最小修复面（画面→首帧+视频，运镜→仅视频，字幕→0 付费调用），单镜最多 2 轮 | 单镜商品颜色或画面出错时只修问题镜头并复用其他镜头，低置信/锁定/超预算自动停机转人工 |
| **本地优先安全边界** | 凭据经后端 `SecretBox` 加密落盘，前端零明文密钥；跨项目素材归属强校验；视频下载强制 HTTPS、域名白名单、128MB 限流与 MP4 `ftyp` 魔数校验 | API Key 与私密商品素材不外泄，全部提示词、版本快照、评审结论与预算台账可审计 |

---

## 界面预览

<table>
  <tr>
    <td width="50%">
      <img src="./docs/assets/framepilot-home.png" alt="FramePilot 首页工作台" />
      <p align="center"><strong>首页工作台</strong> · 视频生成 / 电商套图入口、广告投放与套图工坊快捷卡片及项目画廊</p>
    </td>
    <td width="50%">
      <img src="./docs/assets/framepilot-ad-flow.png" alt="FramePilot 电商广告流主视图" />
      <p align="center"><strong>电商广告流（主视图）</strong> · 商品真值图、模特锁脸、品牌知识库、7 大广告母版与前 3 秒 Hook 裂变</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./docs/assets/framepilot-results.png" alt="FramePilot 电商套图结果工作台" />
      <p align="center"><strong>电商套图结果工作台</strong> · 事实约束批量生图、打包下载或一键带入视频生成</p>
    </td>
    <td width="50%">
      <img src="./docs/assets/framepilot-ads-console.png" alt="FramePilot 广告投放控制台" />
      <p align="center"><strong>广告投放控制台（前端演练）</strong> · 经营指标、投放趋势、审核/成本待办驱动与投放优化 Agent</p>
    </td>
  </tr>
</table>

---

## 核心能力

### 1. 电商广告创作流（视频生成默认主视图）

- **广告策划（Brief Stage）**：内置 7 类电商广告母版（痛点反转带货、卖点实测对比、达人口播种草、场景生活剧情、商品质感大片、大促强转化、自定义简报）；支持选品图片与模特库绑定（自动收紧至 6 张参考图上限）、前 3 秒 **Hook A/B 多版本裂变**（共享中后段镜头、主版编辑实时同步），并可一键唤起服务端自动编排抽屉确认后再计费生成。
- **分镜与变体（Shots Stage）**：维护稳定 `shotId` 与递增 `revision` 版本防过期覆盖；支持锁定镜头、编辑运镜与台词、台词禁词拦截与 AI 合规改写、点击卖点回跳知识库原文高亮，以及资料撤回后的「待复核」和上游变更后的「视频已过期」明确标注。
- **成片与投放（Synthesis Stage）** 支持多镜预览、视觉评审、交付清单、单镜 MP4、SRT 字幕和整片合成。Worker 使用 FFmpeg 合成 H.264/AAC 视频，默认从 PATH 查找，也可设置 `FFMPEG_PATH`。派生版本可锁定母版声音、字幕和后段，仅更换开场画面。成片可按版本下载或带入投放计划。

### 2. 专业画布节点流（Pro Canvas 模式）

面向需要精细控图、多候选对比与自由拓扑的专业创作者（详见 [`docs/专业画布节点流.md`](./docs/专业画布节点流.md)）：

- **4 类自由节点 + 无限点阵画布**：支持 **文字（`prompt`） / 图片（`text2img`） / 视频（`img2vid`） / 音频（`audio`）** 节点；从节点端口拖线到空白处自动弹出兼容新建菜单，内置前后端共享的 DFS 判环与拓扑自动排布。
- **精细控制与多候选选片**：
  - 点击卡片内 `@引用` 芯片可聚焦上游节点或断开依赖；
  - 文字节点支持调用 `kind: "text"` 接口做 AI 改写；
  - 图片节点支持 `1K / 2K / 4K` 分辨率（自动按模型能力校验）与 `×1..×4` 多候选切换，批生图单张失败保留已成功候选；
  - 视频节点支持 `480p / 720p / 1080p` 清晰度，连入图片首帧跑**图生视频**，断开图片连线即可直接跑**文生视频**；
  - 音频节点支持浏览器本地朗读试听（`speechSynthesis`）及本地音频导入（存浏览器 IndexedDB）。
- **底部 Agent 自动编排与可折叠素材栏**：输入创意意图后由 `writeCanvasText` 生成最多 16 个节点的有序 DAG 并经共享图规则校验，**仅追加到当前画布下方，绝不覆盖原内容或自动触发媒体扣费**；右侧折叠素材栏整合项目素材、项目成图、画布历史生图与全局资产库（支持搜索、分页、跨项目复制和上传）。

### 3. 可控编排底座：混合 RAG × Token 预算 × LangGraph × 视觉评审修复（P0–P5）

- **项目广告知识库（P1）**：支持手工录入与 TXT / Markdown 导入，按章节与事实条目切块（300–500 Token，保留精确原文偏移与 SHA-256 去重）；版本化更新自动停用旧索引，撤回后标记引用镜头待复核。先按项目/型号/品牌/平台/有效版本过滤，再并行执行 SQLite **FTS5 BM25** 与 **Embedding 余弦检索**，以 **RRF（`k=60`）** 融合取 Top 5；未配 Embedding 时显式提示 `BM25_ONLY` 降级原因；服务端对卖点做型号、数值单位、否定条件、矛盾与提示词注入防御核验。
- **分支上下文与 Token 预算（P2）**：同一画布可并行维护多条 `projectId + versionId + branchId` 创意分支且历史严格隔离；按 4 级优先级组装输入（系统约束、商品事实、禁用声明、本次指令为必须保留层，超预算直接停机提示而非静默截断；低优历史先摘要后裁剪）；每次生成写入不含密钥与 Base64 的预算审计记录。
- **LangGraph.js 持久化编排（P3）**：基于 `@langchain/langgraph` 与自定义 `SqliteCreativeCheckpointSaver`，实现 `解析简报 → 检索证据 → 组装上下文 → 编剧与校验 → 缺证补证/改写 → 人工确认剧本与预算 → 异步生图/视频 → 视觉评审 → 定向修复 → 交付` 状态图。确认接口校验 `expectedRevision` 与 `idempotencyKey` 防止并发双发；长耗时媒体任务在 BullMQ Worker 异步执行不阻塞编排槽位，服务重启自动补偿恢复。
- **Agent Harness 校验、视觉评审与定向修复（P4）**：统一剧本契约为 1–8 镜、单镜 4–15 秒、总时长守恒、允许空台词（兼容读取旧 1–15 镜历史数据）；独立视觉评审模型审核首帧，并使用本地 **FFmpeg** 对视频采样首/中/尾帧评审（未安装 FFmpeg 时安全降级转人工）；发现商品颜色/造型偏差时仅重做受影响镜头及其下游视频，单镜默认最多 2 轮，遇到锁定镜头、低置信（`< 0.7`）、超预算或价格未知无上限时立刻停止并转人工确认。

### 4. 电商套图与商业视觉周边工坊

- **电商套图工作台（`/projects/:projectId?mode=kv`）**：支持 `AI 智能规划`、`手动选择`、`套图` 三种规划模式；内置 **25 种电商模板** 与 **1,173 套分镜套图库**，覆盖 8 种转化漏斗角色；支持 `PIXEL_PROTECTED` 商品像素保护、蒙版局部重绘、AI 元素分层（PNG / ZIP / PSD）与一键带入视频生成。
- **模特库、套图工坊、全局资产库与花型工坊（POD）**：支持跨项目复用资产与模特定妆照、上传参考套图反推可复用风格锁与分镜模板，以及 POD 花型多图起稿、去底、确定性 HSL 改色、像素验缝与 `验缝 → 300DPI 规格包 → Listing 文案` 流水线。

### 5. 广告投放与实拍素材复盘

在「广告投放」选择一个商品项目，点击「导入素材报表」。项目内的广告投放入口也可以直接导入。示例账户用于本地演练。

1. **导入千川素材明细**。可上传 CSV、TSV、单工作表 XLSX 或粘贴 Excel 数据，每次上限 5 MB、1 万行。每批使用同一个商品和归因窗口。必填日期、广告主 ID、计划 ID、素材 ID、消耗、曝光量、点击量。长编号用文本，金额用元，日期按北京时间。订单和成交额缺失时保留为空。确认零退款时填 `0`。
2. **核对数据**。预览新增、覆盖、未变、归因中的行数和消耗，确认后按广告主、计划、素材、日期更新。同一平台计划只能选用整计划对账或素材明细中的一种。已导入的目标成本、商品及已有对照条件需要与历史一致。已有空白的抖音商品成交计划可通过「本地计划ID」绑定。
3. **排查异常**。从「待处理」或「素材复盘」打开记录。无成交且消耗达到两倍目标成本时提示复核。默认累计满 10 单后检查成本超标。连续六天的完整数据可比较最近三天与前三天的表现。点击率相对下降 20% 或成交成本相对上涨 20% 触发提醒。规则用于提出待验证的假设。
4. **回看实拍**。可关联 100 MB 以内的 MP4，填写口播，按留存点跳转。留存填起播、3 秒观看、8 秒观看和完播人数，或使用 `0:9000|3:5400|15:600` 格式的观看曲线。最后一个时间点对应完播。抽帧分析支持 1 至 180 秒，需运行 Worker、Redis 和 FFmpeg，在设置中配置视觉推理模型。点击分析会把采样帧、商品信息和报表摘要交给已选模型，费用由对应服务商收取。
5. **派发改版**。在复盘页填写改版要求、负责人和截止日期。制作完成后标记已制作，回传新版报表，在原任务选择新版。任务与经验均可在广告投放页搜索。负责人字段用于团队内部登记。
6. **复查和归档**。导入时核对信息流对照条件，补齐价格、落地页、投放时段、出价、受众、文案。两版仅改变素材、受众、文案中的一项。按新版日期截取原版，需双方同广告主、归因窗口一致、日期连续完整、归因完成，每版至少 1000 次曝光且达到最低成交单数。填写复查记录后入库。补单和退款修订会使受影响的结论返回待复查。花费差额按新版订单量乘原版每单成本，再减新版实际消耗。预估贡献利润为成交额减退款、广告消耗和每单非广告成本乘订单数，缺少成本、退款或归因数据时留空。

适用范围为单商家可信环境。素材级数据通过商家报表回传，监控随导入更新。已配置只读授权的项目可以按计划和日期核对千川数据。真实广告发布、启停及预算操作由商家在平台完成。部署和备份时应同时保留业务数据目录和对应的主密钥。

- **前端投放与优化闭环（`/ads/recommendation` 及项目内 `?delivery=1`）**：提供经营目标倒推成交成本、多账户计划创建、审核与开投硬拦截（禁用词/资质/落地页/库存/素材状态）、按分计算的同账户预算守恒调拨（支持撤销），以及「异常诊断 → 素材改版（可带回工作台裂变新 Hook）→ 效果复查」三步优化 Agent 交互。
- **项目投放数据** 通过 API 按版本写入 SQLite，支持日报 CSV、素材版本回看和跨浏览器读取。在原浏览器首次打开服务端尚无记录的项目会自动导入旧计划。示例项目独立保存在浏览器。账户操作为模拟演练，平台授权与线上执行见[后端方案](./docs/framepilot-ad-delivery-backend.md)。

---

## 系统架构与 Agent Harness

### 运行时分层架构

```mermaid
flowchart LR
  Web["Web 工作台<br/>React 19 · 电商广告流 & 自由节点画布"] -->|REST / SSE / HTTP 206| API["Fastify 5 API<br/>契约校验 · 指纹去重 · 知识库 · 流式媒体"]
  API --> DB[("SQLite + 本地文件存储<br/>SecretBox · FTS5 · Embeddings<br/>Checkpoints · Budget Ledger")]
  API -->|202 事务入队| Queue[("Redis / BullMQ<br/>异步任务队列 & Pub/Sub")]
  Queue --> Worker["BullMQ Worker<br/>确定性执行 · 崩溃恢复 · 唤醒补偿"]
  Worker --> WF["creative-workflow<br/>LangGraph.js · Context Budget<br/>Visual Review & Targeted Repair"]
  WF --> Agent["Pi Agent Harness<br/>只读工具沙箱 · 结构化编剧 & 画布编排"]
  WF --> FF["FFmpeg 本地抽帧<br/>首/中/尾帧采样（缺失安全降级）"]
  Worker --> Providers["多协议 Provider 适配层<br/>LLM / Embeddings / Gemini / OpenAI / 方舟 Seedance / SAM"]
  Worker --> DB
  Worker -->|缓存失效事件| Queue
  Queue -->|SSE 推送| API
```

### LangGraph 编排、视觉修复与防重复计费状态机

```mermaid
flowchart LR
  S1["解析简报 & 不可变快照"] --> S2["混合 RAG 检索<br/>过滤 + FTS5 + Embedding RRF"]
  S2 --> S3["分支 Token 预算装配<br/>4 级优先级 · 纯文本降级"]
  S3 --> S4["多模态剧本 Agent<br/>Schema + 时长守恒 + 卖点核验"]
  S4 -->|"缺证 / 禁词 / 冲突"| P1["暂停 AWAITING_EVIDENCE<br/>补证或改写后重检（0 付费调用）"]
  P1 --> S2
  S4 -->|"校验通过"| P2["暂停 AWAITING_CONFIRMATION<br/>人工确认剧本与预算上限"]
  P2 -->|"expectedRevision + idempotencyKey"| S5["异步媒体 Worker<br/>写前标记 EXTERNAL_REQUEST_STARTED<br/>持久化 providerTaskId"]
  S5 -->|"提交态未知崩溃"| M1["阻断自动重试<br/>转人工核对（防重复扣费）"]
  S5 -->|"产出首帧 / 视频"| S6["独立视觉评审<br/>首帧对比 + FFmpeg 视频抽帧"]
  S6 -->|"缺陷且未超 2 轮"| S7["依赖影响定向修复<br/>画面→首帧+视频 / 运镜→仅视频"]
  S7 --> S5
  S6 -->|"低置信 / 锁定 / 超预算"| M2["停止自动修复<br/>转人工确认"]
  S6 -->|"全部通过或人工放行"| S8["HTTP 206 预览 & 交付清单<br/>MP4 / SRT / Manifest"]
```

### 关键运行时不变量

| 护栏类别 | 核心实现文件 | 核心保障 |
| --- | --- | --- |
| **共享 DAG 与跨项目隔离** | `packages/contracts/src/canvas-graph.ts`<br/>`packages/core/src/canvas-submit.ts` | 前后端共用同一套判环、端口与引用校验；服务端强校验全部素材归属当前项目与模型参数能力 |
| **混合 RAG 与卖点硬核验** | `packages/core/src/repositories/knowledgeRepository.ts`<br/>`packages/core/src/knowledge-verify.ts` | 先过滤再检索，阻断跨型号/跨项目污染；型号、数值单位、否定条件与提示词注入独立拦截 |
| **分支上下文与预算审计** | `packages/creative-workflow/src/context-budget.ts` | `(projectId, versionId, branchId)` 隔离；硬约束绝不截断；纯文本模型零图片载荷；日志零密钥/零 Base64 |
| **幂等提交与防重复计费** | `packages/core/src/repositories/creativeRunRepository.ts`<br/>`apps/worker/src/job-canvas.ts` | `creative_steps` 唯一键防重复派发；写前标记 `EXTERNAL_REQUEST_STARTED`；拿回 `providerTaskId` 后崩溃仅轮询不重复下单 |
| **定向修复与外部下载安全** | `packages/creative-workflow/src/visual-review.ts`<br/>`packages/core/src/files.ts` | 单镜最多 2 轮、预算预留与结算台账；外部下载强制 HTTPS、禁用重定向、域名白名单、128MB 上限与 MP4 `ftyp` 校验 |

---

## 离线评测与故障注入验证

> **边界声明**：以下数据来自仓库内置的可复现评测脚本 `node scripts/eval-framepilot.mjs`（结果落盘于 [`scripts/eval-results.mock.json`](./scripts/eval-results.mock.json)，完整报告见 [`docs/framepilot-acceptance-report.md`](./docs/framepilot-acceptance-report.md)）。测试使用**隔离 SQLite 数据库与确定性模拟资料/模型**，未发起真实第三方付费 API 调用，**不代表真实线上投放效果或生产费用承诺**。

### 1. 20 份独立评测简报消融对比（16 份有事实依据 + 4 份无依据/违禁声明）

| 评测指标 | Baseline（无 RAG / 无修复） | +RAG（检索 + 证据核验） | +RAG +Review/Repair（完整 Harness） |
| --- | --- | --- | --- |
| **证据覆盖率**（有效引用 ÷ 应核验卖点） | `0 / 16`（0.0%） | **`16 / 16`（100.0%）** | **`16 / 16`（100.0%）** |
| **无依据 / 违禁声明前置拦截率** | `0 / 4`（0.0%） | **`4 / 4`（100.0%）** | **`4 / 4`（100.0%）** |
| **修复后分镜通过率**（不含人工放行） | `46 / 60`（76.7%） | `35 / 48`（72.9%） | **`46 / 48`（95.8%）** |
| **按规则停机转人工单列** | `0` 镜 | `0` 镜 | **`2` 镜**（低置信 `52%` + 锁定镜头，0 额外付费） |

- **局部修复 vs 整条重做（11 次触发修复运行）**：定向修复相比整条重做将生图调用从 `33 → 11` 次（**-66.7%**）、视频调用从 `33 → 11` 次（**-66.7%**）、视频生成总秒数从 `165s → 56s`（**-66.1%**）。

### 2. 故障注入恢复可靠性（20 次真实 SQLite 状态机试验）

| 故障注入场景 | 试验次数 | 正确恢复 / 处置 | 外部重复提交 | 转人工核对 |
| --- | --- | --- | --- | --- |
| 确认前数据库关闭重启 + 并发重复确认 | `5` | **`5 / 5`** | `0` | `0` |
| 拿回远端 `providerTaskId` 后 Worker 崩溃 | `5` | **`5 / 5`** | `0` | `0` |
| 发起外部提交未拿回 ID 前崩溃（`EXTERNAL_REQUEST_STARTED`） | `5` | **`5 / 5`** | `0` | `5` |
| 运行中改稿收到过期 `revision` 回包 + 中途取消 | `5` | **`5 / 5`** | `0` | `0` |

---

## 多协议模型支持

| 能力类型 | 支持协议 / 服务 | 说明 |
| --- | --- | --- |
| **推理、编剧与画布 Agent** | OpenAI-compatible（Chat Completions / Responses / DashScope） | 支持多模态视觉读图、结构化 JSON 剧本（`script`）、自由文本改写与画布编排（`text`） |
| **向量 Embedding（混合 RAG）** | OpenAI-compatible Embeddings | 保存模型 ID、维度与索引版本，自动配合 SQLite FTS5 做 RRF 混合检索；未配置时自动降级并提示 |
| **独立视觉评审模型** | 任意已配置的视觉多模态推理模型 | 在设置中开启「视觉评审」能力，支持首帧比对与基于本地 FFmpeg 的视频首/中/尾帧评审 |
| **文生图 / 参考生图** | OpenAI-compatible Images、Google Gemini 原生生图（Nano Banana） | 支持最多 6 张多图参考、`1K/2K/4K/8K` 能力校验、多候选批量选片及 NB3 透明底 |
| **图生视频 / 文生视频** | 火山方舟（Volcengine Ark · Seedance `videoProtocol: "ark"`） | 支持首帧图生视频与无首帧文生视频、`480p/720p/1080p`、断点续询与 HTTP 206 流式播放 |
| **AI 图层分割** | fal.ai SAM 3、自部署 Grounded-SAM、Seedream Layerize、Gemini Layerize、Gitee AI SAM 3 | 输出逐层透明 PNG、ZIP 与可编辑 PSD 文件 |
| **受控联网研究** | Brave、Tavily、自部署 SearXNG | 按优先级串行回退，仅作视觉方向参考，绝不混入商品已核实事实 |

---

## 快速开始

### 方式一：Docker Compose（推荐）

Docker Compose 会自动启动 Redis、API 和 Worker，并由 API 直接托管前端构建产物，**仅需暴露 `8787` 端口**。

```bash
# 1. 复制环境变量模板
cp .env.example .env

# 2. 生成 32 字节 Base64 主密钥，填入 .env 中的 ECOMGEN_MASTER_KEY（切勿提交 .env）
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"

# 3. 构建并后台启动
docker compose up -d --build
```

启动后访问 `http://127.0.0.1:8787`，在右上角 **「设置」** 中配置推理模型（可同时开启视觉与视觉评审）、生图模型，按需添加方舟视频模型与 Embedding 模型即可开始创作。

### 方式二：本地开发

**环境要求**：Node.js `22+`、pnpm `11`、Redis `6.2+`（本地或容器均可）；**可选**安装 **FFmpeg**（用于视频评审本地抽帧，未安装时视频评审会自动保留原视频并安全降级为人工确认）。

```bash
corepack enable
pnpm install
cp .env.example .env   # 填入 32 字节 Base64 主密钥；Windows 可选配置 FFMPEG_PATH
pnpm dev               # 同时拉起 API (8787) / Worker / Web (5173)
```

<details>
<summary><strong>展开查看分终端启动、FFmpeg 与 Provider 配置说明</strong></summary>

分终端启动：
```bash
pnpm dev:api       # Fastify API: http://127.0.0.1:8787
pnpm dev:worker    # BullMQ Worker
pnpm dev:web       # Vite 前端工作台: http://localhost:5173
```

FFmpeg 可选安装（视频评审抽帧）：
- macOS：`brew install ffmpeg`
- Ubuntu / Debian：`apt-get update && apt-get install -y ffmpeg`
- Windows：`winget install Gyan.FFmpeg` 或在 `.env` 中设置 `FFMPEG_PATH=<ffmpeg.exe 完整路径>`

Provider 配置提示：
- **火山方舟视频（Seedance）**：模型类型选「视频 · 火山方舟（Seedance）」，Base URL 填 `https://ark.cn-beijing.volces.com/api/v3`，填入 API Key 与对应 Endpoint / Model ID。
- **Google Gemini 原生生图**：Base URL 填 `https://generativelanguage.googleapis.com/v1beta`（或兼容中转），模型类型选 `gemini`。
- **Embedding 模型**：模型类型选「向量 · Embedding (OpenAI)」，填写模型 ID 与向量维度以开启混合检索。
- **前后端分离部署**：构建前端前设置 `VITE_API_BASE_URL` 指向 API 地址，并在服务端 `.env` 配置 CORS 白名单。

</details>

---

## 项目结构、路由与工程命令

<details>
<summary><strong>展开查看 Monorepo 目录结构与前端路由表</strong></summary>

```text
apps/
  api/                 Fastify 5 API（canvas-jobs / creative-runs / knowledge / HTTP 206 / SSE）
  web/                 React 19 + Vite 工作台（电商广告流、专业画布节点流、知识库抽屉、投放台）
  worker/              BullMQ 消费者（job-canvas / job-creative / 生图、编辑、分层与花型执行器）
packages/
  agent/               Pi Agent 运行时、只读业务工具沙箱、结构化编剧与画布文本/编排 Agent
  contracts/           TypeBox 领域契约唯一真相源、共享 DAG 校验规则（canvas-graph）与模型画像
  core/                SQLite 迁移与仓储（任务/创意编排/知识库 FTS5）、SecretBox、统一画布提交
  creative-workflow/   LangGraph.js 编排图、SQLite 检查点、分支上下文预算管理、视觉评审与定向修复
  ecom-skill/          25 种商业视觉模板目录与执行画像
  ecom-suite/          1,173 套分镜套图库与类目索引
  ecom-suite-forge/    套图反推系统提示与工作流规范
  jobs/                Redis 连接、BullMQ 队列定义与项目级 Pub/Sub 事件总线
  providers/           OpenAI-compatible / Embeddings / Gemini / 分割适配器与连通性探测
scripts/               OpenAPI 生成校验、受影响构建测试、Mock E2E 与 28 简报离线评测脚本
openapi.yaml           由 packages/contracts 自动生成的 OpenAPI 3.1 契约
```

| 路由 | 页面 | 功能 |
| --- | --- | --- |
| `/` | 项目画廊 | 首页入口、快速新建视频 / 套图项目、项目归档与管理 |
| `/projects/:projectId?mode=tvc` | 视频生成工作台 | 默认「广告策划 → 分镜与变体 → 成片与投放」电商广告流；右上角一键切入「专业画布（`view=canvas`）」「自动编排」与「知识库」 |
| `/projects/:projectId?mode=kv` | 电商套图工作台 | 配置 → 分镜 → 结果，支持局部重绘、AI 分层、打包导出与一键带入视频 |
| `/ads/recommendation` | 广告投放工作台 | 项目报表、实拍复盘、改版任务、同期验证和经验库，支持项目内 `?delivery=1` 嵌入模式 |
| `/models` | 模特库 | 模特身份档案与多姿态一致定妆照生成，供广告流与画布直接选角 |
| `/library` | 全局资产库 | 跨项目浏览、搜索与复用原图、生成图与分层文件 |
| `/suite-forge` | 套图工坊 | 上传参考套图反推风格锁与可复用分镜模板 |
| `/patterns` · `/pattern-drafts` | 花型工坊（POD） | 多参考图起稿、去底、本地像素验缝与 300DPI 成包流水线 |

</details>

```bash
pnpm test:affected       # 仅测试改动包及其依赖方（日常默认）
pnpm build:affected      # 构建改动包及其上游依赖
pnpm test                # 运行全仓库 Vitest 单元测试与交互回归测试
pnpm eval:framepilot     # 运行 28 份独立简报与 20 次故障注入离线评测
pnpm test:e2e:mock       # 运行 Mock API/Worker 全链路端到端验收（需 Redis）
pnpm test:e2e:framepilot # 运行 FramePilot P0-P5 端到端验收（需 Redis）
pnpm gen:openapi         # 从 packages/contracts 重新生成 OpenAPI 与前端类型
pnpm verify-contracts    # 校验 OpenAPI 生成一致性、Redocly Lint 与契约单测
pnpm build               # 全量构建全部 workspace 子包
```

### 延伸文档

| 文档 | 内容说明 |
| --- | --- |
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | 系统总体架构、数据流与工程约定 |
| [`docs/专业画布节点流.md`](./docs/专业画布节点流.md) | 专业画布 4 类自由节点、连线规则、Agent 编排与接口契约 |
| [`docs/superpowers/specs/2026-12-27-ecommerce-ad-flow-design.md`](./docs/superpowers/specs/2026-12-27-ecommerce-ad-flow-design.md) | 电商广告流主视图与专业画布共存设计方案 |
| [`docs/framepilot-acceptance-report.md`](./docs/framepilot-acceptance-report.md) | P0–P5 交付映射、T01–T12 验收矩阵、28 简报对比评测与故障注入报告 |
| [`docs/framepilot-ad-delivery-backend.md`](./docs/framepilot-ad-delivery-backend.md) | 广告投放后端架构设计（巨量千川 / 聚光 / 磁力引擎适配、事务发件箱与优化 Agent） |
| [`DEPLOY_CLOUD_RUN.md`](./DEPLOY_CLOUD_RUN.md) | 无依赖演示版与 Google Cloud Run Starter Tier 部署指南 |
| 子包说明 | [`packages/agent/README.md`](./packages/agent/README.md) · [`apps/worker/README.md`](./apps/worker/README.md) · [`apps/web/README.md`](./apps/web/README.md) |

---

## 致谢

- 本项目基于开源项目 [EcomGen](https://github.com/linbei0/EcomGen) 进行二次开发，在其电商生图与本地优先底座之上扩展了 FramePilot 电商广告创作流、专业画布节点流、混合 RAG 广告知识库、LangGraph.js 检查点编排、视觉评审定向修复 Harness 与方舟视频执行管线，特此致谢。
- 感谢以下优秀开源项目提供的底层基础设施支持：
  [LangGraph.js](https://github.com/langchain-ai/langgraphjs) · [Pi Agent Core](https://github.com/badlogic/pi-mono) · [React](https://react.dev) · [Fastify](https://fastify.dev) · [BullMQ](https://docs.bullmq.io) · [TypeBox](https://github.com/sinclairzx81/typebox) · [Ant Design](https://ant.design) · [Sharp](https://sharp.pixelplumbing.com) · [FFmpeg](https://ffmpeg.org)
