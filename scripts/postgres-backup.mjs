import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { chmod, mkdir, readdir, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { finished } from "node:stream/promises";
import { backupKey, createManifest, encryptBackup, writeManifest } from "./postgres-backup-lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = resolve(process.env.PRODUCTION_ENV_FILE || `${root}/.env.production`);
const composeFile = resolve(root, "docker-compose.prod.yml");

function run(command, args, options = {}) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: options.stdio ?? ["ignore", "inherit", "pipe"] });
    let errorText = "";
    child.stderr?.on("data", (chunk) => { if (errorText.length < 4_000) errorText += String(chunk); });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolveRun(child) : reject(new Error(`${command} 退出码 ${code}：${errorText.trim()}`)));
    if (options.onChild) options.onChild(child);
  });
}

async function rotateBackups(directory) {
  const retentionDays = Math.max(1, Math.min(3650, Number(process.env.BACKUP_RETENTION_DAYS || 30)));
  const minimumCopies = Math.max(1, Math.min(100, Number(process.env.BACKUP_MINIMUM_COPIES || 7)));
  const names = (await readdir(directory)).filter((name) => /^arena-.*\.manifest\.json$/.test(name)).sort().reverse();
  const cutoff = Date.now() - retentionDays * 86_400_000;
  for (const [index, name] of names.entries()) {
    const timestamp = name.match(/^arena-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(?:\d{3})?Z-/);
    const created = timestamp ? Date.parse(`${timestamp[1]}-${timestamp[2]}-${timestamp[3]}T${timestamp[4]}:${timestamp[5]}:${timestamp[6]}Z`) : Number.NaN;
    if (index < minimumCopies || !Number.isFinite(created) || created >= cutoff) continue;
    const manifestPath = resolve(directory, name);
    const encryptedPath = resolve(directory, name.replace(".manifest.json", ".dump.enc"));
    await rm(manifestPath, { force: true });
    await rm(encryptedPath, { force: true });
  }
}

async function uploadRemote(paths) {
  const remote = process.env.BACKUP_RCLONE_REMOTE?.trim();
  if (!remote) return;
  if (!/^[A-Za-z0-9_.-]+:[A-Za-z0-9_./-]*$/.test(remote) || remote.includes("..")) throw new Error("BACKUP_RCLONE_REMOTE 格式不安全");
  for (const path of paths) {
    const name = path.split("/").at(-1);
    await run("rclone", ["copyto", "--immutable", path, `${remote.replace(/\/$/, "")}/${name}`]);
  }
}

export async function backupPostgres() {
  const key = backupKey();
  const backupDirectory = resolve(process.env.BACKUP_DIR || `${root}/backups/postgres`);
  await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
  await chmod(backupDirectory, 0o700);
  const createdAt = new Date().toISOString();
  const stamp = createdAt.replaceAll(/[-:.]/g, "");
  const basename = `arena-${stamp}-${randomBytes(4).toString("hex")}`;
  const rawPath = resolve(backupDirectory, `${basename}.dump.tmp`);
  const encryptedPath = resolve(backupDirectory, `${basename}.dump.enc`);
  const manifestPath = resolve(backupDirectory, `${basename}.manifest.json`);
  const output = createWriteStream(rawPath, { flags: "wx", mode: 0o600 });
  try {
    await run("docker", ["compose", "--env-file", envFile, "-f", composeFile, "exec", "-T", "postgres", "pg_dump", "-U", "arena", "-d", "arena", "--format=custom", "--compress=6", "--no-owner", "--no-acl"], {
      stdio: ["ignore", "pipe", "pipe"],
      onChild: (child) => child.stdout.pipe(output),
    });
    await finished(output);
    await encryptBackup(rawPath, encryptedPath, key);
    const manifest = await createManifest(encryptedPath, createdAt, key);
    await writeManifest(manifestPath, manifest);
    await uploadRemote([encryptedPath, manifestPath]);
    await rotateBackups(backupDirectory);
    console.log(`[backup] PostgreSQL 备份完成：${manifestPath}`);
    return { manifestPath, encryptedPath };
  } finally {
    await rm(rawPath, { force: true });
  }
}

backupPostgres().catch((error) => {
  console.error(`[backup] 失败：${error instanceof Error ? error.message : "未知错误"}`);
  process.exitCode = 1;
});
