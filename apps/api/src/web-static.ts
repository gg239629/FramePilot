import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance, FastifyRequest } from "fastify";

// 单镜像部署：生产环境由 API 托管 apps/web/dist，浏览器同源访问 /api/v1，
// VPS 用户 docker compose up 后打开同一端口即是完整可用的页面，无需再配置 VITE_API_BASE_URL。
// dist 不存在（本地开发只跑 API）时跳过注册，不影响 dev 工作流。
export async function registerWebStatic(app: FastifyInstance): Promise<void> {
  const distDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web/dist");
  if (!existsSync(distDir)) return;
  await app.register(fastifyStatic, {
    root: distDir,
    // wildcard:false 只为 dist 内启动时已有文件注册路由，未知路径落入 notFoundHandler：
    // 运行期间若前端重新 build 产出新哈希资源，需按磁盘动态补发，且绝不对 /assets/* 回退 index.html。
    wildcard: false,
  });
  app.setNotFoundHandler((request, reply) => {
    const rawUrl = request.raw.url ?? "/";
    const pathname = rawUrl.split("?")[0] ?? "/";
    if (request.method === "GET" && !pathname.startsWith("/api/") && pathname !== "/api" && !pathname.startsWith("/health")) {
      const rel = pathname.replace(/^\/+/, "");
      if (rel) {
        const candidate = path.resolve(distDir, rel);
        if (candidate.startsWith(distDir + path.sep) && existsSync(candidate) && statSync(candidate).isFile()) {
          return reply.sendFile(rel);
        }
      }
      if (pathname.startsWith("/assets/")) {
        return reply.status(404).send({ error: { code: "NOT_FOUND", message: `Asset ${pathname} not found`, details: [], requestId: (request as FastifyRequest).id } });
      }
      return reply.sendFile("index.html");
    }
    return reply.status(404).send({ error: { code: "NOT_FOUND", message: `Route ${request.method} ${request.url} not found`, details: [], requestId: (request as FastifyRequest).id } });
  });
}
