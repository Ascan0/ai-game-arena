#!/usr/bin/env node
import { restoreFileState } from "./state-snapshot.mjs";

const argumentsList = process.argv.slice(2);
const snapshot = argumentsList.find((argument) => argument !== "--force");
const force = argumentsList.includes("--force");
if (!snapshot || argumentsList.some((argument) => argument !== snapshot && argument !== "--force")) {
  process.stderr.write("用法：pnpm restore:file -- <快照目录> [--force]\n");
  process.exitCode = 2;
} else {
  try {
    const result = await restoreFileState(snapshot, { force });
    process.stdout.write(`已恢复组件：${result.restoredComponents.join(", ")}\n`);
    if (result.missingComponents.length) {
      process.stdout.write(`快照中不存在且未改动的组件：${result.missingComponents.join(", ")}\n`);
    }
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : "文件恢复失败"}\n`);
    process.exitCode = 1;
  }
}
