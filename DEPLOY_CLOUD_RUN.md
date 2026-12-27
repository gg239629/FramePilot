# FramePilot · Google Cloud Run 在线体验版部署指南

本仓库内置了零外部依赖、零 Redis、零原生 C++ 编译的单进程在线体验服务（[`deploy/cloud-run-demo/`](./deploy/cloud-run-demo/)），专门适配 **Google Antigravity Remote Agent / Google Cloud Run 免费 Starter Tier（`*.cloud.run`，免绑信用卡）**，适合作为个人简历与 GitHub 的公开交互 Demo。

---

## 一、目录说明

- `deploy/cloud-run-demo/server.mjs`：纯 Node.js（`>=22`）零依赖 HTTP 服务，自动监听 `0.0.0.0:$PORT`（默认 `8080`），同时托管前端构建产物与完整内存态演示 API（预置 2 个展示项目、2 位模特、3 组模型配置，支持自由拖拽/连线、脚本生成与禁用词拦截、文生图、图生视频预览与图片上传）。
- `deploy/cloud-run-demo/Procfile`：`web: node server.mjs`
- `deploy/cloud-run-demo/.gcloudignore`：保留打包后的 `public/`，排除 `.map`、`.env` 与 `.git`。
- `scripts/prepare-cloudrun-demo.mjs`：将 `apps/web/dist`（排除 `.map`）复制进 `deploy/cloud-run-demo/public`（约 3.3 MB）。

---

## 二、通过 Antigravity 云端代理（Remote Agent）一键免费部署（推荐）

1. 打开 Google Antigravity 网页端（`antigravity.google`）或桌面端，新建一个 **Remote Agent（云端代理）** 会话并关联本 GitHub 仓库：`https://github.com/gg239629/FramePilot`。
2. 在对话中直接发送以下指令给云端代理：

```text
请帮我将当前仓库中的 FramePilot 在线体验版部署到 Google Cloud Run（Starter Tier，生成公开可访问的 .cloud.run 链接）：
1. 在仓库根目录执行：pnpm install && pnpm build:demo
2. 验证 deploy/cloud-run-demo/public/index.html 已生成且体积正常
3. 将 deploy/cloud-run-demo 目录直接部署到 Cloud Run（--no-build，base-image 使用 nodejs24，公开访问 allow-unauthenticated，服务名 framepilot-demo）
4. 验证线上 /health 返回 ok 及首页可正常访问，并返回最终 .cloud.run 链接
```

---

## 三、本地验证 Demo 服务

```bash
pnpm install
pnpm build:demo
pnpm start:demo
# 打开 http://127.0.0.1:8080 即可预览
```

> **提示**：在线体验版所有数据均保存在内存演示态，容器休眠或重启后自动恢复初始示例数据，无需配置任何真实大模型 API Key，也不会产生外部模型扣费。如需生产级完整后端（SQLite + Redis + BullMQ Worker + 真实调用 OpenAI / Gemini / 方舟 Seedance），请使用根目录的 `docker compose up -d --build` 或参考 [`README.md`](./README.md)。
