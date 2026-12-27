<div align="center">
  <img src="./apps/web/public/framepilot.png" alt="FramePilot Logo" width="76" height="76" />
  <h1>FramePilot</h1>
  <p><strong>Local-First Multimodal AI Ad Studio · Agent Harness × Node-Based AIGC Video Workflow</strong></p>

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
    <a href="./README.md">简体中文</a> ·
    <strong>English</strong> ·
    <a href="#preview">Preview</a> ·
    <a href="#key-capabilities">Key Capabilities</a> ·
    <a href="#architecture--agent-harness">Architecture</a> ·
    <a href="#getting-started">Getting Started</a>
  </p>

  <br />

  <img src="./docs/assets/framepilot-canvas-workflow.png" alt="FramePilot Multimodal Node Workflow Canvas" width="100%" />
</div>

<br />

**FramePilot** is a local-first AI creative workbench for commercial visual and short-video ad production. It unifies a **freeform multimodal node workflow canvas (DAG)**, a **structured Agent Harness runtime**, and a **full-stack asynchronous generation pipeline**—enabling creators to compose reusable assets, multimodal scripts, text-to-image frames, and image-to-video clips alongside e-commerce product suites, a model identity library, and creative analytics.

---

## Why FramePilot?

| Pillar | Design Choice | Problem Solved |
| --- | --- | --- |
| **Freeform Node DAG Canvas** | Native Pointer Events + SVG dynamic Bezier graph with blank-canvas start, DFS cycle prevention, typed ports, and auto-layout | Breaks rigid form-based pipelines while keeping single-node iteration effortless |
| **Agent Harness & Guardrails** | Pi Agent runtime + read-only tool sandbox + SHA-256 prompt/schema versioning + strict structured-output invariants | Eliminates hallucinated specs, duration drift, prohibited claims, and runaway loops |
| **Decoupled Planning & Execution** | Agent generates structured plans for Human-in-the-Loop review; BullMQ workers execute deterministic paid API calls | Prevents double-billing during crashes or retries on long-running image/video jobs |
| **Local-First Security Boundary** | Encrypted API keys (`SecretBox`), project-scoped reference checks, SSRF download allowlist, and MP4 header verification | Zero credential leakage to frontend, prompts, or manifests; full prompt auditability |

---

## Preview

<table>
  <tr>
    <td width="50%">
      <img src="./docs/assets/framepilot-home.png" alt="FramePilot Home Studio" />
      <p align="center"><strong>Studio Home</strong> · Video &amp; visual suite entrypoints, creative tools, and project gallery</p>
    </td>
    <td width="50%">
      <img src="./docs/assets/framepilot-canvas-blank.png" alt="FramePilot Blank Canvas" />
      <p align="center"><strong>Blank Workflow Canvas</strong> · Minimal starter dock, left node rail, and AI director bar</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./docs/assets/framepilot-canvas-workflow.png" alt="FramePilot Multimodal Node Workflow" />
      <p align="center"><strong>Multimodal DAG Orchestration</strong> · Product &amp; Model refs → Script → T2I → I2V → Master</p>
    </td>
    <td width="50%">
      <img src="./docs/assets/framepilot-results.png" alt="FramePilot E-Commerce Suite Results" />
      <p align="center"><strong>Visual Suite Workbench</strong> · Fact-grounded batch generation and 1-click handoff to video</p>
    </td>
  </tr>
</table>

---

## Key Capabilities

### 1. Multimodal Node Workflow Canvas

- **Freeform DAG & Type-Safe Wiring**: New video projects open to a clean blank canvas. Add 8 node types (Actor / Product / Scene materials, Script/Prompt, Text-to-Image, Image-to-Video, Audio, Master Output) via the left dock, double-click, or right-click. Built-in **DFS cycle detection** and port type checks enforce valid graph topology.
- **Multi-Branch Reuse & Reference Inheritance**: One material node can fan out to multiple creative branches; rerunning a script preserves existing nodes and edges; upstream visual references propagate transitively across script nodes into downstream image generation (up to 6 refs per node with explicit role tags).
- **Per-Node Model Selection & Shot Expansion**: Independently select configured reasoning, image, or video models per node, expand structured scripts non-destructively into shot node chains, and rerun individual nodes without recomputing the whole graph.
- **HTTP `206` Range Streaming & Export**: Fastify serves generated MP4 files with full `Accept-Ranges` / `206 Partial Content` support for synchronized multi-shot `<video>` timeline playback, per-clip downloads, SRT subtitles, and JSON production manifests.

### 2. Agent Harness & Structured Multimodal Scripting

- **Multimodal Script Agent (`writeCanvasScript`)**: Vision-capable reasoning models inspect upstream actor, product, and scene images directly alongside verified product facts and prohibited claim rules; text-only models consume material descriptions. Outputs pass strict validation: 1–8 shots, integer 4–15s per shot, **exact total duration match**, and hard server-side prohibited claim rejection.
- **Read-Only Tool Sandbox & Controlled Research**: Planning agents only access read-only domain tools (templates, platform guidance, suite definitions) plus audited web research (Brave / Tavily / SearXNG serial fallback). External search snippets are isolated as untrusted visual inspiration and never promoted into `verifiedFacts`.
- **Deterministic Versioning & Auditability**: `SHA-256` hashing over `systemPrompt + tools + outputSchema + model` yields deterministic `sessionId`s; every image run persists its exact `compiledPrompt` and dispatched parameter snapshot.

### 3. Commercial Visual Suite & Companion Studios

- **E-Commerce Visual Suite Workbench**: Supports `AI planning`, `manual selection`, and `suite` modes with 25 visual templates, 1,173 reusable storyboard suites, 8 conversion-funnel shot roles, `PIXEL_PROTECTED` product-truth enforcement, masked editing, AI layer segmentation (PNG / ZIP / PSD), and ZIP export.
- **Model Library, Suite Forge & Global Asset Library**: Maintain consistent model identities across shots, reverse-engineer reference suites into reusable style locks, and share assets across projects.
- **Pattern Studio (POD)**: Multi-reference AI drafting, background cutout, deterministic HSL recoloring, local pixel tiling verification, and automated `tiling check → 300DPI print pack → listing copy` pipelines.
- **Creative Analysis & Campaign Recommendations**: Manual shot/hook annotation alongside platform test ideas and budget split planning.

---

## Architecture & Agent Harness

### Runtime Architecture

```mermaid
flowchart LR
  Web["Web Studio<br/>React 19 + DAG Canvas"] -->|REST / SSE / HTTP 206| API["Fastify 5 API<br/>Validation · Dedup · Range Media"]
  API --> DB[("SQLite + Local Store<br/>SecretBox Encryption")]
  API -->|202 Enqueue| Queue[("Redis / BullMQ<br/>Queues & Event Bus")]
  Queue --> Worker["BullMQ Worker<br/>Deterministic Execution"]
  Worker --> Agent["Pi Agent Harness<br/>Read-Only Tools & Schema Guards"]
  Worker --> Providers["Multi-Protocol Providers<br/>LLM / Gemini / OpenAI / Ark Seedance / SAM"]
  Worker --> DB
  Worker -->|Invalidation| Queue
  Queue -->|Pub/Sub| API
```

### Canvas Execution & Billing-Safe Crash Recovery

```mermaid
flowchart LR
  A["Material / Model Nodes"] --> B["Multimodal Script Agent<br/>Schema + Duration + Claim Guards"]
  B --> C["Human-in-the-Loop<br/>Expand Shots & Refine Nodes"]
  C --> D["Image Worker<br/>Sharp Normalize + Idempotency Key"]
  D --> E["Video Worker<br/>Mark EXTERNAL_REQUEST_STARTED"]
  E --> F{"Remote taskId saved?"}
  F -- "Persisted providerTaskId" --> G["Safe Polling & Verification<br/>Allowlist + 128MB Cap + ftyp Check"]
  F -- "Crash before ack" --> H["Block Auto-Retry<br/>Prevent Double Billing"]
  G --> I["HTTP 206 Range Playback<br/>MP4 / SRT / Manifest Export"]
```

---

## Supported Model Protocols

| Capability | Protocols / Providers | Notes |
| --- | --- | --- |
| **Reasoning & Scripting** | OpenAI-compatible (Chat Completions / Responses / DashScope) | Multimodal vision input, structured JSON output, adaptive `thinkingLevel` |
| **Text / Reference to Image** | OpenAI-compatible Images, Google Gemini native (Nano Banana) | Multi-image reference guidance, 1K–8K, NB3 native transparency |
| **Image to Video** | Volcengine Ark (Seedance, `videoProtocol: "ark"`) | Async task dispatch, crash-safe task-ID resume polling, local MP4 storage |
| **AI Layer Segmentation** | fal.ai SAM 3, Grounded-SAM, Seedream Layerize, Gemini Layerize, Gitee AI SAM 3 | Exports per-layer transparent PNGs, ZIP, and editable PSD |
| **Controlled Web Research** | Brave, Tavily, self-hosted SearXNG | Priority-ordered serial fallback; visual inspiration only |

---

## Getting Started

### Option 1: Docker Compose (Recommended)

Docker Compose starts Redis, API, and Worker, with the API serving the built frontend on **port `8787`**.

```bash
cp .env.example .env
# Generate a 32-byte Base64 master key and add it to .env (never commit .env)
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
docker compose up -d --build
```

Open `http://127.0.0.1:8787` and configure your reasoning, image, and optional Volcengine Ark (Seedance) video provider in **Settings**.

### Option 2: Local Development

**Prerequisites**: Node.js `22+`, pnpm `11`, Redis `6.2+`.

```bash
corepack enable
pnpm install
cp .env.example .env   # Add your 32-byte Base64 master key
pnpm dev               # Starts API (8787), Worker, and Web (5173)
```

---

## Monorepo & Commands

```bash
pnpm test:affected     # Test changed packages and dependents
pnpm build:affected    # Build changed packages and upstream dependencies
pnpm test              # Run full Vitest unit & interaction suite
pnpm test:e2e:mock     # Run end-to-end Mock API/Worker verification
pnpm gen:openapi       # Regenerate OpenAPI 3.1 contract from packages/contracts
pnpm verify-contracts  # Verify contract and generated schema consistency
pnpm build             # Build all workspace packages
```

Further documentation: [`ARCHITECTURE.md`](./ARCHITECTURE.md) · [`DEPLOY_CLOUD_RUN.md`](./DEPLOY_CLOUD_RUN.md) · [`packages/agent/README.md`](./packages/agent/README.md) · [`apps/worker/README.md`](./apps/worker/README.md) · [`apps/web/README.md`](./apps/web/README.md)

---

## Acknowledgements

- FramePilot is a derivative project built upon the open-source [EcomGen](https://github.com/linbei0/EcomGen) foundation, extending it with a freeform multimodal video workflow canvas, structured multimodal script agent, Volcengine Ark video execution pipeline, and creative analysis workspace. Special thanks to the upstream author and contributors.
- Built with awesome open-source foundations:
  [Pi Agent Core](https://github.com/badlogic/pi-mono) · [React](https://react.dev) · [Fastify](https://fastify.dev) · [BullMQ](https://docs.bullmq.io) · [TypeBox](https://github.com/sinclairzx81/typebox) · [Ant Design](https://ant.design) · [Sharp](https://sharp.pixelplumbing.com)
