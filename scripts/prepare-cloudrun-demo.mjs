import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, "..");
const webDistDir = path.join(rootDir, "apps", "web", "dist");
const targetPublicDir = path.join(rootDir, "deploy", "cloud-run-demo", "public");

if (!existsSync(path.join(webDistDir, "index.html"))) {
  console.error("Missing apps/web/dist/index.html. Build @ecomgen/web first.");
  process.exit(1);
}

rmSync(targetPublicDir, { recursive: true, force: true });
mkdirSync(targetPublicDir, { recursive: true });

// 复制前端构建产物到 Cloud Run 单进程 Demo 目录，排除超大 .map 源码映射以加快上传速度。
cpSync(webDistDir, targetPublicDir, {
  recursive: true,
  filter: (src) => !src.endsWith(".map"),
});

let totalBytes = 0;
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full);
    else totalBytes += stat.size;
  }
}
walk(targetPublicDir);
console.log(
  `Prepared deploy/cloud-run-demo/public (${(totalBytes / 1024 / 1024).toFixed(2)} MB, sourcemaps excluded).`,
);
