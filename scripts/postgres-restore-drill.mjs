import { createReadStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { backupKey, decryptBackup, verifyBackup } from "./postgres-backup-lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = resolve(process.env.PRODUCTION_ENV_FILE || `${root}/.env.production`);
const composeFile = resolve(root, "docker-compose.prod.yml");

function dockerCompose(args, input) {
  return new Promise((resolveRun, reject) => {
    const child = spawn("docker", ["compose", "--env-file", envFile, "-f", composeFile, ...args], {
      cwd: root,
      stdio: [input ? "pipe" : "ignore", "inherit", "pipe"],
    });
    let errorText = "";
    child.stderr.on("data", (chunk) => { if (errorText.length < 4_000) errorText += String(chunk); });
    if (input) input.pipe(child.stdin);
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolveRun() : reject(new Error(`docker compose 退出码 ${code}：${errorText.trim()}`)));
  });
}

async function drill(manifestInput) {
  if (!manifestInput) throw new Error("用法：pnpm restore:postgres:drill -- <manifest.json>");
  const key = backupKey();
  const manifestPath = resolve(manifestInput);
  const { encryptedPath } = await verifyBackup(manifestPath, key);
  const scratch = await mkdtemp(join(tmpdir(), "ai-arena-restore-drill-"));
  const rawPath = resolve(scratch, "backup.dump");
  const database = `arena_restore_${Date.now()}_${Math.floor(Math.random() * 10_000)}`;
  if (!/^arena_restore_[0-9_]+$/.test(database)) throw new Error("恢复演练数据库名不安全");
  let created = false;
  try {
    await decryptBackup(encryptedPath, rawPath, key);
    await dockerCompose(["exec", "-T", "postgres", "psql", "-U", "arena", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", `create database ${database}`]);
    created = true;
    await dockerCompose(["exec", "-T", "postgres", "pg_restore", "-U", "arena", "-d", database, "--exit-on-error", "--no-owner", "--no-acl"], createReadStream(rawPath));
    await dockerCompose(["exec", "-T", "postgres", "psql", "-U", "arena", "-d", database, "-v", "ON_ERROR_STOP=1", "-c", "select count(*) as migration_count from ai_arena_schema_migrations; select count(*) as user_count from arena_users; select count(*) as room_count from game_rooms;"]);
    console.log(`[restore-drill] 通过：${manifestPath}`);
  } finally {
    if (created) {
      await dockerCompose(["exec", "-T", "postgres", "psql", "-U", "arena", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", `drop database if exists ${database} with (force)`]).catch((error) => {
        console.error(`[restore-drill] 临时数据库清理失败：${error instanceof Error ? error.message : "未知错误"}`);
      });
    }
    await rm(scratch, { recursive: true, force: true });
  }
}

drill(process.argv[2]).catch((error) => {
  console.error(`[restore-drill] 失败：${error instanceof Error ? error.message : "未知错误"}`);
  process.exitCode = 1;
});
