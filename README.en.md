<div align="center">
  <img src="./apps/web/public/framepilot.png" alt="FramePilot Logo" width="76" height="76" />
  <h1>FramePilot</h1>
  <p><strong>Local-First AI E-Commerce Ad Studio · Guided Ad Flow × Pro Node Canvas × LangGraph &amp; Agent Harness</strong></p>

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
    <a href="./README.md">简体中文</a> ·
    <strong>English</strong> ·
    <a href="#preview">Preview</a> ·
    <a href="#key-capabilities">Key Capabilities</a> ·
    <a href="#architecture--agent-harness">Architecture</a> ·
    <a href="#offline-mock-evaluation--fault-injection">Evaluation</a> ·
    <a href="#getting-started">Getting Started</a>
  </p>

  <br />

  <img src="./docs/assets/framepilot-canvas-workflow.png" alt="FramePilot Multimodal Node Workflow Canvas" width="100%" />
</div>

<br />

**FramePilot** is a local-first AI creative workbench built for e-commerce teams and short-video ad creators. It pairs a **guided E-Commerce Ad Flow** (`Ad Brief → Shots & Frames → Master Export`) with an optional **Pro Node Canvas** (`Prompt / Image / Video / Audio` freeform DAG)—backed by **hybrid ad-knowledge RAG**, **branch-isolated token budgeting**, **checkpointed LangGraph.js orchestration**, a **visual review & targeted repair harness**, and **billing-safe BullMQ execution**.

> Within the same workspace, creators can also switch seamlessly between the **E-Commerce Visual Suite Workbench**, **Model Identity Library**, **Suite Forge**, **Global Asset Library**, **Pattern Studio (POD)**, and **Ad Delivery Console**.

---

## Why FramePilot?

| Pillar | Design Choice | Problem Solved |
| --- | --- | --- |
| **Dual-Mode Creation UX** | Guided E-Commerce Ad Flow by default (7 ad archetypes, product/model binding, 3-second Hook A/B fission) + 1-click switch into the freeform Pro Node Canvas | E-commerce operators ship ads quickly without node-graph overhead, while power users keep full node-level control |
| **Evidence-Grounded Hybrid RAG** | Strict pre-filtering by `projectId / productId / brandId / platform / version`, parallel SQLite FTS5 BM25 + Embedding cosine retrieval fused via RRF (`k=60`), mandatory claim-to-`chunkId` citation | Blocks cross-model spec leakage, unsupported claims, and prohibited ad copy with click-to-source verification |
| **Branch Context & Token Budgeting** | Strict `(projectId, versionId, branchId)` history isolation; 4-tier priority assembly (hard constraints never truncated, low-priority history summarized then pruned); text-only models strip image payloads | Prevents branch cross-talk, preserves compliance rules under long histories, and keeps prompts auditable |
| **Checkpointed LangGraph & Billing Safety** | `@langchain/langgraph` `StateGraph` + SQLite checkpointer; pauses on missing evidence or before paid execution; persists `EXTERNAL_REQUEST_STARTED` and remote `providerTaskId` | Recovers cleanly across refreshes or worker crashes without double-charging image or video providers |
| **Visual Review & Targeted Repair** | Dedicated vision reviewer + local FFmpeg start/mid/end video frame sampling; dependency-aware minimal repairs (visual→frame+video, camera→video only, subtitle→0 paid calls), capped at 2 rounds per shot | Fixes single-shot product color/shape defects while reusing intact shots; stops safely on locks, low confidence, or budget caps |
| **Local-First Security Boundary** | Encrypted API keys (`SecretBox`), project-scoped asset ownership checks, HTTPS-only downloads with SSRF allowlist, 128 MB cap, and MP4 `ftyp` magic-byte verification | Zero credential leakage to frontend, prompts, or audit logs |

---

## Preview

<table>
  <tr>
    <td width="50%">
      <img src="./docs/assets/framepilot-home.png" alt="FramePilot Home Studio" />
      <p align="center"><strong>Studio Home</strong> · Video &amp; visual suite entrypoints, Ad Delivery &amp; Suite Forge shortcuts, and project gallery</p>
    </td>
    <td width="50%">
      <img src="./docs/assets/framepilot-ad-flow.png" alt="FramePilot Guided E-Commerce Ad Flow" />
      <p align="center"><strong>Guided E-Commerce Ad Flow</strong> · Product truth refs, model binding, brand knowledge base, 7 ad archetypes, and 3s Hook fission</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./docs/assets/framepilot-results.png" alt="FramePilot E-Commerce Suite Results" />
      <p align="center"><strong>Visual Suite Results</strong> · Fact-grounded batch generation, ZIP export, and 1-click handoff to video</p>
    </td>
    <td width="50%">
      <img src="./docs/assets/framepilot-ads-console.png" alt="FramePilot Ad Delivery Console" />
      <p align="center"><strong>Ad Delivery Console (Local Preview)</strong> · KPI metrics, performance trends, audit/CPA action queue, and Optimization Agent</p>
    </td>
  </tr>
</table>

---

## Key Capabilities

### 1. Guided E-Commerce Ad Flow (Default Video Mode)

- **Ad Brief Stage**: 7 conversion-oriented ad archetypes, product + model library binding (enforcing the 6-reference limit), **3-second Hook A/B fission** sharing downstream shots with real-time master edits, and a prefilled server-side orchestration drawer that never triggers silent paid jobs.
- **Shots & Frames Stage**: Stable `shotId` + monotonic `revision` guards prevent stale async callbacks from overwriting newer edits; supports shot locking, camera/voiceover editing, prohibited-claim interception with AI rewrite, click-to-source knowledge highlighting, and stale-review / stale-video indicators.
- **Master Export Stage**: Synchronized multi-shot preview via Fastify **HTTP `206 Partial Content` Range** streaming; displays a **delivery manifest with visual review status** and enforces explicit human sign-off for unapproved shots; exports per-shot MP4s, SRT subtitles, JSON manifests, and deduplicated multi-version ad handoff packs.

### 2. Pro Node Canvas (Freeform Workflow Mode)

Designed for power users who want arbitrary multi-node composition and candidate picking (see [`docs/专业画布节点流.md`](./docs/专业画布节点流.md)):

- **4 Freeform Node Types**: `Prompt`, `Text-to-Image`, `Image-to-Video` (also supports **Text-to-Video** when no first-frame image is connected), and `Audio` (browser `speechSynthesis` preview + local audio file import via IndexedDB).
- **Direct In-Card Controls & Candidate Picker**: Drag wires onto empty space to spawn compatible downstream nodes; click inline `@ref` chips to focus or disconnect upstream dependencies; run AI text rewrites (`kind: "text"`); generate `×1..×4` image candidates (`1K/2K/4K`, preserving earlier successes on partial failure) and select video resolution (`480p/720p/1080p`).
- **Agent Topology Planner & Collapsible Library**: Submit a brief in the bottom bar to generate up to 16 DAG-validated nodes appended cleanly below the existing graph without overwriting work or auto-spending media credits; browse project assets, outputs, canvas image history, and the global library from the collapsible right drawer.

### 3. Hybrid RAG, Context Budgeting, LangGraph & Visual Repair Harness (P0–P5)

- **Ad Knowledge Base (P1)**: Manual input plus TXT/Markdown import with 300–500 token section chunking, exact source offsets, SHA-256 deduplication, versioned reindexing, and withdrawal-triggered review flags. Runs filtered SQLite **FTS5 BM25** + **Embedding cosine** retrieval fused with **RRF (`k=60`)**, surfaces `BM25_ONLY` degradation transparently, and enforces model-number, numeric-unit, negation, conflict, and prompt-injection checks.
- **Branch Context & Token Budget (P2)**: Isolates `(projectId, versionId, branchId)` histories, protects mandatory facts and prohibited claims from truncation, summarizes/prunes low-priority history, strips image payloads for text-only models, and persists secret-free budget audit logs.
- **Checkpointed LangGraph Orchestration (P3)**: `@langchain/langgraph` `StateGraph` backed by `SqliteCreativeCheckpointSaver` supports pause/resume on missing evidence or script/budget confirmation (`expectedRevision` + `idempotencyKey`), non-blocking BullMQ media execution, and restart recovery.
- **Structured Validation & Visual Repair Harness (P4)**: Pure-function script validator (unified 1–8 shots, 4–15s per shot, exact duration sum, optional empty voiceover, backward-compatible reading of legacy 1–15 shot data), dedicated vision reviewer for first frames and local **FFmpeg** start/mid/end video frame samples, minimal dependency-scoped repair (≤2 rounds/shot), and hard stops on locked shots, low confidence (`<0.7`), unknown pricing without a cap, or budget exhaustion.

### 4. Commercial Visual Suite & Companion Studios

- **E-Commerce Visual Suite (`/projects/:projectId?mode=kv`)**: `AI planning`, `manual selection`, and `suite` modes with 25 templates, 1,173 storyboard suites, `PIXEL_PROTECTED` product preservation, masked editing, AI layer segmentation (PNG / ZIP / PSD), and 1-click handoff to video.
- **Model Library, Suite Forge, Global Library & Pattern Studio (POD)**: Reusable actor identities, reference-suite style extraction, cross-project asset sharing, and POD pattern drafting, background removal, deterministic HSL recoloring, tiling verification, and 300 DPI print packs.

### 5. Ad Delivery Console & Backend Blueprint

- **Local Ad Delivery & Optimization Console (`/ads/recommendation` & `?delivery=1`)**: Profit-based target CPA estimation, compliance/launch blockers, cent-exact budget reallocation with undo, and a 3-step `Diagnose → Revise Creative → Follow-Up` optimization flow.
- **Scope Note**: Ad plans, reports, and strategy simulations are currently persisted locally in browser `localStorage` without dispatching live changes to ad platforms. The full server-side architecture (OceanEngine Qianchuan, Xiaohongshu Spotlight, Kuaishou Magnet, transactional outbox, and guarded optimization agents) is documented in [`docs/framepilot-ad-delivery-backend.md`](./docs/framepilot-ad-delivery-backend.md).

---

## Architecture & Agent Harness

### Runtime Architecture

```mermaid
flowchart LR
  Web["Web Studio<br/>React 19 · Ad Flow & Pro Node Canvas"] -->|REST / SSE / HTTP 206| API["Fastify 5 API<br/>Validation · Dedup · Knowledge · Range Media"]
  API --> DB[("SQLite + Local Store<br/>SecretBox · FTS5 · Embeddings<br/>Checkpoints · Budget Ledger")]
  API -->|202 Atomic Enqueue| Queue[("Redis / BullMQ<br/>Queues & Pub/Sub")]
  Queue --> Worker["BullMQ Worker<br/>Deterministic Execution & Recovery"]
  Worker --> WF["creative-workflow<br/>LangGraph.js · Context Budget<br/>Visual Review & Targeted Repair"]
  WF --> Agent["Pi Agent Harness<br/>Read-Only Tools · Script & Canvas Planner"]
  WF --> FF["Local FFmpeg Sampler<br/>Start / Mid / End Frames (Safe Fallback)"]
  Worker --> Providers["Multi-Protocol Providers<br/>LLM / Embeddings / Gemini / OpenAI / Ark Seedance / SAM"]
  Worker --> DB
  Worker -->|Invalidation| Queue
  Queue -->|SSE Push| API
```

### LangGraph Execution, Visual Repair & Billing-Safe Recovery

```mermaid
flowchart LR
  S1["Parse Brief & Immutable Snapshot"] --> S2["Hybrid RAG Retrieval<br/>Filtered FTS5 + Embedding RRF"]
  S2 --> S3["Branch Token Budget<br/>4-Tier Priority · Text-Only Downgrade"]
  S3 --> S4["Multimodal Script Agent<br/>Schema + Duration + Claim Checks"]
  S4 -->|"Missing Evidence / Blocked"| P1["Pause AWAITING_EVIDENCE<br/>Add Facts or Rewrite (0 Paid Calls)"]
  P1 --> S2
  S4 -->|"Validated"| P2["Pause AWAITING_CONFIRMATION<br/>Human Script & Budget Sign-Off"]
  P2 -->|"expectedRevision + idempotencyKey"| S5["Async Media Worker<br/>Mark EXTERNAL_REQUEST_STARTED<br/>Persist providerTaskId"]
  S5 -->|"Crash Before Ack"| M1["Block Auto-Retry<br/>Manual Verification Required"]
  S5 -->|"Frame / Video Ready"| S6["Vision Reviewer<br/>First-Frame + FFmpeg Video Samples"]
  S6 -->|"Defect & ≤ 2 Rounds"| S7["Targeted Repair<br/>Visual→Frame+Video / Camera→Video Only"]
  S7 --> S5
  S6 -->|"Low Conf / Locked / Budget"| M2["Halt Auto-Repair<br/>Escalate to Human"]
  S6 -->|"Approved"| S8["HTTP 206 Playback & Delivery Manifest<br/>MP4 / SRT / Manifest"]
```

---

## Offline Mock Evaluation & Fault Injection

> **Scope Disclaimer**: Metrics below come from the reproducible offline benchmark `node scripts/eval-framepilot.mjs` (recorded in [`scripts/eval-results.mock.json`](./scripts/eval-results.mock.json) and detailed in [`docs/framepilot-acceptance-report.md`](./docs/framepilot-acceptance-report.md)). All runs use an **isolated SQLite database and deterministic mock documents/models** with zero paid external API calls and do not represent live ad-platform performance.

### 1. 20-Brief Holdout Ablation (16 Grounded + 4 Unsupported / Prohibited)

| Metric | Baseline | +RAG | +RAG +Review/Repair |
| --- | --- | --- | --- |
| **Evidence Coverage** (valid citations / grounded claims) | `0 / 16` (0.0%) | **`16 / 16` (100.0%)** | **`16 / 16` (100.0%)** |
| **Unsupported / Prohibited Pre-Intercept Rate** | `0 / 4` (0.0%) | **`4 / 4` (100.0%)** | **`4 / 4` (100.0%)** |
| **Post-Repair Shot Pass Rate** (excl. manual sign-off) | `46 / 60` (76.7%) | `35 / 48` (72.9%) | **`46 / 48` (95.8%)** |
| **Escalated to Human** (0 extra paid calls) | `0` shots | `0` shots | **`2` shots** (low confidence `52%` + locked shot) |

- **Targeted Repair vs. Full Redo (11 repair runs)**: Image calls `33 → 11` (**-66.7%**), video calls `33 → 11` (**-66.7%**), generated video seconds `165s → 56s` (**-66.1%**).

### 2. SQLite Fault-Injection Reliability (20 Real-SQLite Trials)

| Fault Injection Point | Trials | Recovered / Handled | Duplicate External Submits | Manual Escalations |
| --- | --- | --- | --- | --- |
| DB restart before confirmation + concurrent duplicate confirm | `5` | **`5 / 5`** | `0` | `0` |
| Worker crash after persisting remote `providerTaskId` | `5` | **`5 / 5`** | `0` | `0` |
| Crash after `EXTERNAL_REQUEST_STARTED` before receiving task ID | `5` | **`5 / 5`** | `0` | `5` |
| Stale `revision` callback after edit + mid-run cancellation | `5` | **`5 / 5`** | `0` | `0` |

---

## Supported Model Protocols

| Capability | Protocols / Providers | Notes |
| --- | --- | --- |
| **Reasoning, Scripting & Canvas Planner** | OpenAI-compatible (Chat Completions / Responses / DashScope) | Multimodal vision input, structured JSON scripts (`script`), free text rewrites & node planning (`text`) |
| **Embeddings (Hybrid RAG)** | OpenAI-compatible Embeddings | Persists model ID, vector dimensions, and index version; graceful `BM25_ONLY` fallback when unconfigured |
| **Vision Reviewer** | Any configured vision-capable reasoning model | Dedicated reviewer toggle in Settings; checks first frames and FFmpeg video samples |
| **Text / Reference to Image** | OpenAI-compatible Images, Google Gemini native (Nano Banana) | Up to 6 references, `1K–8K` capability guards, `×1..×4` candidate picking, NB3 native transparency |
| **Image / Text to Video** | Volcengine Ark (Seedance, `videoProtocol: "ark"`) | Optional first-frame (I2V & T2V), `480p/720p/1080p`, crash-safe task-ID polling, HTTP 206 streaming |
| **AI Layer Segmentation** | fal.ai SAM 3, Grounded-SAM, Seedream Layerize, Gemini Layerize, Gitee AI SAM 3 | Exports per-layer transparent PNGs, ZIP, and editable PSD |
| **Controlled Web Research** | Brave, Tavily, self-hosted SearXNG | Priority-ordered serial fallback; visual inspiration only, never merged into verified facts |

---

## Getting Started

### Option 1: Docker Compose (Recommended)

Docker Compose starts Redis, API, and Worker, with the API serving the built frontend on **port `8787`**.

```bash
cp .env.example .env
# Generate a 32-byte Base64 master key and set ECOMGEN_MASTER_KEY in .env (never commit .env)
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
docker compose up -d --build
```

Open `http://127.0.0.1:8787` and configure your reasoning/reviewer, image, optional Volcengine Ark video, and optional Embedding providers in **Settings**.

### Option 2: Local Development

**Prerequisites**: Node.js `22+`, pnpm `11`, Redis `6.2+`, and optionally **FFmpeg** (for local video review frame sampling; safely degrades to manual review when absent).

```bash
corepack enable
pnpm install
cp .env.example .env   # Set ECOMGEN_MASTER_KEY (and optional FFMPEG_PATH on Windows)
pnpm dev               # Starts API (8787), Worker, and Web (5173)
```

---

## Monorepo, Commands & Documentation

```bash
pnpm test:affected       # Test changed packages and dependents
pnpm build:affected      # Build changed packages and upstream dependencies
pnpm test                # Run full Vitest unit & interaction suite
pnpm eval:framepilot     # Run 28-brief ablation & 20-trial fault-injection benchmark
pnpm test:e2e:mock       # Run end-to-end Mock API/Worker verification (requires Redis)
pnpm test:e2e:framepilot # Run FramePilot P0-P5 E2E verification (requires Redis)
pnpm gen:openapi         # Regenerate OpenAPI 3.1 contract & frontend types
pnpm verify-contracts    # Verify schema sync, Redocly lint, and contract tests
pnpm build               # Build all workspace packages
```

Further documentation: [`ARCHITECTURE.md`](./ARCHITECTURE.md) · [`docs/专业画布节点流.md`](./docs/专业画布节点流.md) · [`docs/framepilot-acceptance-report.md`](./docs/framepilot-acceptance-report.md) · [`docs/framepilot-ad-delivery-backend.md`](./docs/framepilot-ad-delivery-backend.md) · [`docs/superpowers/specs/2026-12-27-ecommerce-ad-flow-design.md`](./docs/superpowers/specs/2026-12-27-ecommerce-ad-flow-design.md) · [`DEPLOY_CLOUD_RUN.md`](./DEPLOY_CLOUD_RUN.md) · [`packages/agent/README.md`](./packages/agent/README.md) · [`apps/worker/README.md`](./apps/worker/README.md) · [`apps/web/README.md`](./apps/web/README.md)

---

## Acknowledgements

- FramePilot is a derivative project built upon the open-source [EcomGen](https://github.com/linbei0/EcomGen) foundation, extending it with a guided e-commerce ad flow, a freeform Pro Node Canvas, hybrid RAG ad knowledge retrieval, checkpointed LangGraph.js orchestration, a visual review & targeted repair harness, and a Volcengine Ark video execution pipeline. Special thanks to the upstream author and contributors.
- Built with awesome open-source foundations:
  [LangGraph.js](https://github.com/langchain-ai/langgraphjs) · [Pi Agent Core](https://github.com/badlogic/pi-mono) · [React](https://react.dev) · [Fastify](https://fastify.dev) · [BullMQ](https://docs.bullmq.io) · [TypeBox](https://github.com/sinclairzx81/typebox) · [Ant Design](https://ant.design) · [Sharp](https://sharp.pixelplumbing.com) · [FFmpeg](https://ffmpeg.org)
