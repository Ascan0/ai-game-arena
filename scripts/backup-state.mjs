#!/usr/bin/env node
import { backupFileState } from "./state-snapshot.mjs";

const destination = process.argv[2];
if (!destination || process.argv.length !== 3) {
  process.stderr.write("用法：pnpm backup:file -- <备份根目录>\n");
  process.exitCode = 2;
} else {
  try {
    const result = await backupFileState(destination);
    process.stdout.write(`文件快照已创建：${result.snapshotDirectory}\n`);
    if (result.manifest.missingComponents.length) {
      process.stdout.write(`未产生数据的组件：${result.manifest.missingComponents.join(", ")}\n`);
    }
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : "文件快照失败"}\n`);
    process.exitCode = 1;
  }
}
