import { rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const generatedTargets = [
  "apps/web/.next",
  "apps/web/coverage",
  "apps/web/playwright-report",
  "apps/web/test-results",
  "apps/web/tsconfig.tsbuildinfo",
  ".docker-anonymous",
  ".pnpm-store",
];

for (const relative of generatedTargets) {
  const target = resolve(root, relative);
  if (!target.startsWith(`${root}/`)) throw new Error(`拒绝清理工作区外路径：${relative}`);
  await rm(target, { recursive: true, force: true });
}

console.log(`[clean] 已清理 ${generatedTargets.length} 个可再生成目标`);
