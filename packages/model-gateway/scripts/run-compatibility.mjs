import { spawnSync } from "node:child_process";

const required = ["LIVE_MODEL_PROVIDER", "LIVE_MODEL_MODEL", "LIVE_MODEL_API_KEY"];
const missing = required.filter((name) => !process.env[name]?.trim());
if (missing.length > 0) {
  console.error(`缺少真实模型测试变量：${missing.join("、")}`);
  process.exit(1);
}

const result = spawnSync(
  "pnpm",
  ["exec", "vitest", "run", "src/live-compatibility.test.ts", "--reporter=verbose"],
  {
    cwd: new URL("..", import.meta.url),
    env: { ...process.env, LIVE_MODEL_TEST: "1" },
    stdio: "inherit",
  },
);

if (result.error) {
  console.error("无法启动真实模型兼容性测试");
  process.exit(1);
}
process.exit(result.status ?? 1);
