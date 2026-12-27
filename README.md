<div align="center">
  <img src="./apps/web/public/framepilot.png" alt="FramePilot Logo" width="76" height="76" />
  <h1>FramePilot</h1>
  <p><strong>本地优先的多模态 AI 广告创意工作台 · Agent Harness × 节点式 AIGC 视频工作流</strong></p>

  <p>
    <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react&logoColor=white" alt="React 19" />
    <img src="https://img.shields.io/badge/Fastify-5-000000?style=flat-square&logo=fastify&logoColor=white" alt="Fastify 5" />
    <img src="https://img.shields.io/badge/BullMQ-Redis-DC382D?style=flat-square&logo=redis&logoColor=white" alt="BullMQ & Redis" />
    <img src="https://img.shields.io/badge/Pi_Agent-Structured_Harness-D97706?style=flat-square" alt="Pi Agent" />
    <img src="https://img.shields.io/badge/OpenAPI-3.1-6BA539?style=flat-square&logo=openapiinitiative&logoColor=white" alt="OpenAPI 3.1" />
    <img src="https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node 22+" />
  </p>

  <p>
    <strong>简体中文</strong> ·
    <a href="./README.en.md">English</a> ·
    <a href="#界面预览">界面预览</a> ·
    <a href="#核心能力">核心能力</a> ·
    <a href="#系统架构与-agent-harness">系统架构</a> ·
    <a href="#快速开始">快速开始</a>
  </p>

  <br />

  <img src="./docs/assets/framepilot-canvas-workflow.png" alt="FramePilot 多模态节点工作流画布" width="100%" />
</div>

<br />

**FramePilot** 是一套面向电商与短视频广告生产的本地优先 AI 创意工作台。它将 **节点式多模态视频工作流（DAG Canvas）**、**可控 Agent Harness 运行时** 与 **商业视觉生产闭环** 整合到同一个工作空间中：创作者既可以从空白画布自由编排「素材 → 剧本 Agent → 文生图 → 图生视频 → 成片导出」，也能在同一项目内无缝切换电商套图、模特库、套图工坊、花型工坊与投放复盘。

---

## 为什么是 FramePilot？

| 维度 | 核心设计 | 解决的痛点 |
| --- | --- | --- |
| **自由节点工作流** | 原生 Pointer Events + SVG 动态贝塞尔连线画布，支持空白起稿、自由拖拽、端口连线、DFS 判环与拓扑自动排版 | 打破传统表单式工具限制，兼顾新手模板起步与专业创作者单节点微调 |
| **Agent Harness 护栏** | Pi Agent 统一运行时 + 只读业务工具沙箱 + Prompt/Schema 版本哈希 + Structured Output 业务不变量强校验 | 杜绝模型幻觉、越权调用、时长漂移与违禁广告词输出 |
| **推理与执行解耦** | Agent 只产出结构化方案并进入 Human-in-the-Loop 审阅；BullMQ Worker 负责资产校验、幂等去重与确定性调用 | 避免长异步、按次计费的生图/视频任务因崩溃或循环重试造成重复扣费 |
| **本地优先安全边界** | 凭据经后端 `SecretBox` 加密落盘；前端不直连 DB/Redis/外部模型；视频下载内置 SSRF 域名白名单与文件头校验 | API Key 零泄露，所有生成的 `compiledPrompt` 与参数快照可审计、可追溯 |

---

## 界面预览

<table>
  <tr>
    <td width="50%">
      <img src="./docs/assets/framepilot-home.png" alt="FramePilot 首页工作台" />
      <p align="center"><strong>首页工作台</strong> · 视频生成 / 套图项目入口、常用工具与项目画廊</p>
    </td>
    <td width="50%">
      <img src="./docs/assets/framepilot-canvas-blank.png" alt="FramePilot 空白创作画布" />
      <p align="center"><strong>空白节点画布</strong> · 极简起步卡片、左侧节点工具坞与底部 AI 导演指令栏</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./docs/assets/framepilot-canvas-workflow.png" alt="FramePilot 多模态节点工作流" />
      <p align="center"><strong>多模态 DAG 编排</strong> · 商品素材 + 模特库联动 → 剧本 → 文生图 → 图生视频 → 成片</p>
    </td>
    <td width="50%">
      <img src="./docs/assets/framepilot-results.png" alt="FramePilot 电商套图结果工作台" />
      <p align="center"><strong>电商套图结果区</strong> · 事实约束批量生图、一键打包下载或带入视频生成</p>
    </td>
  </tr>
</table>

---

## 核心能力

### 1. 节点式多模态视频画布（Node Workflow Canvas）

- **自由画布与 DAG 约束**：新建视频项目默认打开纯净空白画布；支持左侧工具坞、双击或右键空白处新增 8 类节点（人物形象 / 商品素材 / 场景图片 / 剧本提示词 / 文生图 / 图生视频 / 配音配乐 / 成片合成）。内置 **DFS 判环** 与强类型端口规则（视频节点仅接单首帧且拒接人脸原图）。
- **多分支复用与上下文继承**：单个素材节点可同时连向多个创意分支；重跑剧本保留既有画布与连线；上游参考图可跨剧本节点自动继承至下游文生图节点（单节点上限 6 张，自动附带 `演员 / 商品 / 场景` 角色语义）。
- **节点级多模型热切换**：每个剧本、文生图、图生视频节点均可独立切换已配置 Provider 模型并局部重跑，支持非破坏式「展开分镜」一键生成多镜节点链。
- **三轨成片预览与流式播放**：基于 Fastify **HTTP `206 Partial Content` Range** 流式接口支撑前端 `<video>` 多镜同步回放，支持单镜视频下载、SRT 字幕与 JSON 制作清单导出。

### 2. Agent Harness 与结构化编剧引擎

- **多模态结构化编剧（`writeCanvasScript`）**：视觉模型同时读取商品事实、禁用声明及上游参考图，纯文本模型读取素材描述；输出严格受 TypeBox Schema 约束（1–8 个分镜、单镜 4–15 秒整数、**总时长精确等于目标时长**、服务端硬拦截禁用声明）。
- **只读工具沙箱与受控联网**：规划 Agent 仅暴露只读业务工具（模板规范、市场与平台规范、套图分镜规范）与受控搜索工具（Brave / Tavily / SearXNG 串行回退 + 审计记录），禁止执行 Shell、读写本地文件或抓取任意网页；外部搜索结果与 `verifiedFacts` 严格隔离。
- **确定性版本化与审计落盘**：聚合 `systemPrompt + tools + outputSchema + model` 计算 `SHA-256` 哈希生成确定性 `sessionId`；每次生图落盘实际发送的 `compiledPrompt` 与参数快照。

### 3. 双模式商业视觉与周边工坊

- **电商套图工作台**：支持 `AI 智能规划`、`手动选择` 与 `套图` 三种规划模式；内置 25 种电商模板与 1,173 套可复用分镜套图，覆盖 8 种转化漏斗角色（主图 / 痛点 / 对比 / 场景 / 细节 / 信任 / 变体 / 转化）；支持 `PIXEL_PROTECTED` 商品像素保护、蒙版局部重绘、AI 元素分层（PNG / ZIP / PSD）与一键 ZIP 导出。
- **模特库、套图工坊与全局资产库**：跨项目复用素材与成图；通过模特档案与参考脸保持多镜头人物一致性；支持上传爆款套图反推为可复用风格锁与分镜模板。
- **花型工坊（POD）**：支持多参考图 AI 起稿、去底、确定性 HSL 改色与衍生，内置本地像素验缝与 `验缝 → 300DPI 规格包 → 跨境 Listing 文案` 成包流水线（满印验缝风险显式停靠交由用户裁决）。
- **素材分析与投放复盘**：支持分镜卖点与口播标注、平台对照测试建议及测试预算分配规划。

---

## 系统架构与 Agent Harness

### 运行时分层架构

```mermaid
flowchart LR
  Web["Web 工作台<br/>React 19 + DAG Canvas"] -->|REST / SSE / HTTP 206| API["Fastify 5 API<br/>校验 · 鉴权 · 指纹去重 · 流式媒体"]
  API --> DB[("SQLite + 本地存储<br/>SecretBox 加密")]
  API -->|202 入队| Queue[("Redis / BullMQ<br/>任务队列 & 事件总线")]
  Queue --> Worker["BullMQ Worker<br/>确定性执行 & 状态机"]
  Worker --> Agent["Pi Agent Harness<br/>只读工具沙箱 & Schema 护栏"]
  Worker --> Providers["多协议 Provider 适配层<br/>推理 / Gemini / OpenAI / 方舟 Seedance / 分割"]
  Worker --> DB
  Worker -->|缓存失效事件| Queue
  Queue -->|Pub/Sub| API
```

### 节点画布异步执行与防重复计费状态机

```mermaid
flowchart LR
  A["素材 / 模特库节点"] --> B["多模态剧本 Agent<br/>Schema + 时长守恒 + 禁用词拦截"]
  B --> C["Human-in-the-Loop<br/>展开分镜 / 单镜编辑"]
  C --> D["文生图 Worker<br/>Sharp 预处理 + 幂等键"]
  D --> E["图生视频 Worker<br/>写前标记 EXTERNAL_REQUEST_STARTED"]
  E --> F{"获取远端 taskId?"}
  F -- "落盘 providerTaskId" --> G["安全轮询与校验<br/>域名白名单 + 128MB 限流 + ftyp 校验"]
  F -- "提交态未知崩溃" --> H["阻断自动重试<br/>防止重复扣费"]
  G --> I["HTTP 206 流式播放<br/>MP4 / SRT / Manifest 导出"]
```

### 关键运行时不变量

| 护栏类别 | 实现位置 | 核心保障 |
| --- | --- | --- |
| **DAG 拓扑与引用安全** | `apps/web/src/features/workbench/canvasGraph.ts`<br/>`packages/core/src/repository.ts` | 前端 DFS 判环与端口类型约束；后端 `canvasReferencePath` 校验全部参考图归属当前项目，阻断跨项目越权引用 |
| **Agent 结构化不变量** | `packages/agent/src/runtime.ts`<br/>`packages/agent/src/canvas-script.ts` | 有界流控制 + JSON Schema 强制输出 + 分镜时长总和严格等于目标时长 + 服务端禁用声明拦截 |
| **幂等与防重复扣费** | `apps/api/src/routes/canvas.ts`<br/>`apps/worker/src/job-canvas.ts` | SQLite 事务内请求指纹去重；发起外部付费调用前标记 `EXTERNAL_REQUEST_STARTED`（`retryable: false`）；保存远端视频 `providerTaskId`，进程重启仅恢复查询不重复下单 |
| **外部下载与凭据隔离** | `apps/worker/src/job-canvas.ts`<br/>`packages/core/src/files.ts` | 强制 HTTPS Base URL、禁用重定向、视频下载域名白名单防 SSRF、128MB 流式上限与 MP4 `ftyp` 魔数验证；API Key 永不回传前端或进入 Prompt/日志 |

---

## 多协议模型支持

| 能力类型 | 支持协议 / 服务 | 说明 |
| --- | --- | --- |
| **推理与编剧** | OpenAI-compatible（Chat Completions / Responses / DashScope） | 支持视觉多模态读图与结构化 JSON 输出，自动适配推理模型 `thinkingLevel` |
| **文生图 / 参考生图** | OpenAI-compatible Images、Google Gemini 原生生图（Nano Banana） | 支持多图参考、1K/2K/4K/8K 及 NB3 原生透明底 |
| **图生视频** | 火山方舟（Volcengine Ark · Seedance `videoProtocol: "ark"`） | 异步任务提交 + 远端任务 ID 断点续询 + MP4 本地落盘与 HTTP 206 流式播放 |
| **AI 图层分割** | fal.ai SAM 3、自部署 Grounded-SAM、Seedream Layerize、Gemini Layerize、Gitee AI SAM 3 | 输出逐层透明 PNG、ZIP 与可编辑 PSD 文件 |
| **受控联网研究** | Brave、Tavily、自部署 SearXNG | 按优先级串行回退，仅作视觉方向参考，不写入商品真值 |

---

## 快速开始

### 方式一：Docker Compose（推荐）

Docker Compose 会自动启动 Redis、API 和 Worker，并由 API 直接托管前端构建产物，**仅需暴露 `8787` 端口**。

```bash
# 1. 复制环境变量模板
cp .env.example .env

# 2. 生成 32 字节 Base64 主密钥，填入 .env 中的主密钥字段（切勿提交 .env）
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"

# 3. 构建并后台启动
docker compose up -d --build
```

启动后浏览器访问 `http://127.0.0.1:8787`，在右上角 **「设置」** 中配置至少一个推理模型与生图模型（如需视频生成，再添加「视频 · 火山方舟（Seedance）」模型）即可开始使用。

### 方式二：本地开发

**环境要求**：Node.js `22+`、pnpm `11`、Redis `6.2+`（本地或容器均可）。

```bash
corepack enable
pnpm install
cp .env.example .env   # 按上文写入 32 字节 Base64 主密钥
pnpm dev               # 同时拉起 API (8787) / Worker / Web (5173)
```

<details>
<summary><strong>展开查看分终端启动与 Provider 配置说明</strong></summary>

分终端启动：
```bash
pnpm dev:api       # Fastify API: http://127.0.0.1:8787
pnpm dev:worker    # BullMQ Worker
pnpm dev:web       # Vite 前端工作台: http://localhost:5173
```

Provider 配置提示：
- **火山方舟视频（Seedance）**：在设置中模型类型选「视频 · 火山方舟（Seedance）」，Base URL 填写 `https://ark.cn-beijing.volces.com/api/v3`，填入 API Key 与对应 Endpoint / Model ID。
- **Google Gemini 原生生图**：Base URL 填 `https://generativelanguage.googleapis.com/v1beta`（或兼容中转），模型类型选 `gemini`。
- **前后端分离部署**：构建前端前设置 `VITE_API_BASE_URL` 指向 API 地址，并在服务端 `.env` 配置 CORS 允许白名单。

</details>

---

## 项目结构与路由

<details>
<summary><strong>展开查看 Monorepo 目录结构与完整路由表</strong></summary>

```text
apps/
  api/              Fastify 5 API、canvas-jobs 路由、HTTP 206 视频流、Provider 配置与 SSE
  web/              React 19 + Vite 工作台、节点画布引擎（canvasGraph / canvasRunner）与多视图同步
  worker/           BullMQ 消费者、多模态画布执行器（job-canvas）与生图/编辑/分层/花型执行器
packages/
  agent/            Pi Agent 运行时（runtime）、只读业务工具沙箱（tools）与多模态编剧（canvas-script）
  contracts/        TypeBox 跨应用领域契约唯一真相源与模型能力画像
  core/             SQLite 仓储、本地存储、SecretBox 密钥加密、请求指纹与状态机
  ecom-skill/       25 种商业视觉模板目录与执行画像
  ecom-suite/       1,173 套分镜套图库与类目索引
  ecom-suite-forge/ 套图反推系统提示与工作流规范
  jobs/             Redis 连接、BullMQ 队列定义与项目级 Pub/Sub 事件总线
  providers/        OpenAI-compatible / Gemini / 分割 Provider 适配器与连通性探测
openapi.yaml        由 packages/contracts 自动生成的 OpenAPI 3.1 契约
```

| 路由 | 页面 | 功能 |
| --- | --- | --- |
| `/` | 项目画廊 | 首页入口、快速新建视频/套图项目、项目归档与管理 |
| `/projects/:projectId?mode=tvc` | 视频节点画布工作台 | 节点画布 → 镜头与画面 → 成片导出三步全链路 |
| `/projects/:projectId?mode=kv` | 电商套图工作台 | 配置 → 分镜 → 结果，支持局部重绘、AI 分层与打包导出 |
| `/ads/analysis` · `/ads/recommendation` | 素材分析与投放推荐 | 画面/卖点/口播拆解标注、平台对照测试与预算分配 |
| `/models` | 模特库 | 模特身份档案与多姿态一致定妆照生成，供画布直接选角 |
| `/library` | 全局资产库 | 跨项目浏览与复用原图、生成图与分层文件 |
| `/suite-forge` | 套图工坊 | 上传参考套图反推风格锁与可复用分镜模板 |
| `/patterns` · `/pattern-drafts` | 花型工坊（POD） | 多参考图起稿、去底、本地验缝与 300DPI 成包流水线 |

</details>

---

## 常用工程命令

```bash
pnpm test:affected     # 仅测试改动包及其依赖方（日常默认）
pnpm build:affected    # 构建改动包及其上游依赖
pnpm test              # 运行全仓库 Vitest 单元测试与交互回归测试
pnpm test:e2e:mock     # 运行 Mock API/Worker 全链路端到端验收
pnpm gen:openapi       # 从 packages/contracts 重新生成 OpenAPI 契约
pnpm verify-contracts  # 校验 OpenAPI 契约与生成代码一致性
pnpm build             # 全量构建全部 workspace 子包
```

延伸文档：[`ARCHITECTURE.md`](./ARCHITECTURE.md) · [`DEPLOY_CLOUD_RUN.md`](./DEPLOY_CLOUD_RUN.md) · [`packages/agent/README.md`](./packages/agent/README.md) · [`apps/worker/README.md`](./apps/worker/README.md) · [`apps/web/README.md`](./apps/web/README.md)

---

## 致谢

- 本项目基于开源项目 [EcomGen](https://github.com/linbei0/EcomGen) 进行二次开发，在其电商生图与本地优先底座之上扩展了 FramePilot 节点式多模态视频画布、结构化编剧 Agent、方舟视频执行管线与素材分析复盘等能力，特此致谢。
- 感谢以下优秀开源项目提供的底层基础设施支持：
  [Pi Agent Core](https://github.com/badlogic/pi-mono) · [React](https://react.dev) · [Fastify](https://fastify.dev) · [BullMQ](https://docs.bullmq.io) · [TypeBox](https://github.com/sinclairzx81/typebox) · [Ant Design](https://ant.design) · [Sharp](https://sharp.pixelplumbing.com)
