import { createHash, randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";

const COMPONENTS = Object.freeze({
  rooms: "rooms.json",
  auth: "auth.json",
  rules: "rules.json",
  series: "series.json",
});

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function configuredPaths(env) {
  if (env.DATABASE_URL?.trim()) {
    throw new Error("检测到 DATABASE_URL：请使用 pg_dump/pg_restore 与托管数据库 PITR，不能使用文件快照工具");
  }
  const rooms = env.ROOM_STORAGE_FILE?.trim();
  if (!rooms) throw new Error("文件快照要求配置 ROOM_STORAGE_FILE");
  return {
    rooms: resolve(rooms),
    auth: resolve(env.AUTH_STORAGE_FILE?.trim() || `${rooms}.auth.json`),
    rules: resolve(env.RULE_STORAGE_FILE?.trim() || `${rooms}.rules.json`),
    series: resolve(env.SERIES_STORAGE_FILE?.trim() || `${rooms}.series.json`),
  };
}

async function readRegularJson(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error(`快照源必须是普通文件：${basename(path)}`);
  const data = await readFile(path);
  JSON.parse(data.toString("utf8"));
  return data;
}

function keyFingerprint(env) {
  const key = env.MODEL_CREDENTIALS_KEY?.trim();
  if (!key) return null;
  const decoded = Buffer.from(key, "base64url");
  if (decoded.length !== 32) throw new Error("MODEL_CREDENTIALS_KEY 必须是 32 字节的 Base64URL 密钥");
  return sha256(decoded).slice(0, 16);
}

export async function backupFileState(destinationRoot, env = process.env) {
  const paths = configuredPaths(env);
  const root = resolve(destinationRoot);
  await mkdir(root, { recursive: true, mode: 0o700 });
  const rootInfo = await lstat(root);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error("备份根目录必须是普通目录，不能是符号链接");
  await chmod(root, 0o700);
  const timestamp = new Date().toISOString().replaceAll(/[-:.]/g, "");
  const snapshotDirectory = resolve(root, `${timestamp}-${randomBytes(4).toString("hex")}`);
  await mkdir(snapshotDirectory, { mode: 0o700 });
  const files = [];
  const missingComponents = [];
  const credentialKeyFingerprint = keyFingerprint(env);
  try {
    for (const [component, file] of Object.entries(COMPONENTS)) {
      let data;
      try {
        data = await readRegularJson(paths[component]);
      } catch (error) {
        if (error?.code === "ENOENT") {
          missingComponents.push(component);
          continue;
        }
        throw error;
      }
      if (!credentialKeyFingerprint && data.includes(Buffer.from('"ciphertext"')) && data.includes(Buffer.from('"authTag"'))) {
        throw new Error("状态包含加密凭据，但未提供 MODEL_CREDENTIALS_KEY；该备份将无法恢复");
      }
      await writeFile(resolve(snapshotDirectory, file), data, { mode: 0o600, flag: "wx" });
      files.push({ component, file, bytes: data.byteLength, sha256: sha256(data) });
    }
    if (!files.length) throw new Error("没有找到可备份的状态文件");
    const manifest = {
      schemaVersion: 1,
      format: "ai-game-arena-file-state",
      createdAt: new Date().toISOString(),
      consistentOnlyWhenApplicationStopped: true,
      credentialKeyFingerprint,
      files,
      missingComponents,
    };
    await writeFile(resolve(snapshotDirectory, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    return { snapshotDirectory, manifest };
  } catch (error) {
    await rm(snapshotDirectory, { recursive: true, force: true });
    throw error;
  }
}

function parseManifest(value) {
  const manifest = JSON.parse(value);
  if (manifest?.schemaVersion !== 1 || manifest.format !== "ai-game-arena-file-state"
    || !Array.isArray(manifest.files) || !manifest.files.length || !Array.isArray(manifest.missingComponents)) {
    throw new Error("快照清单格式不正确");
  }
  const seen = new Set();
  for (const entry of manifest.files) {
    if (!entry || typeof entry.component !== "string" || COMPONENTS[entry.component] !== entry.file
      || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || !/^[a-f0-9]{64}$/.test(entry.sha256)
      || seen.has(entry.component)) {
      throw new Error("快照文件条目不正确");
    }
    seen.add(entry.component);
  }
  const missing = new Set();
  for (const component of manifest.missingComponents) {
    if (!(component in COMPONENTS) || seen.has(component) || missing.has(component)) throw new Error("快照缺失组件条目不正确");
    missing.add(component);
  }
  return manifest;
}

async function existingRegularFile(path) {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error(`恢复目标必须是普通文件：${basename(path)}`);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

export async function restoreFileState(snapshotDirectoryInput, options = {}, env = process.env) {
  const paths = configuredPaths(env);
  const snapshotDirectory = resolve(snapshotDirectoryInput);
  const manifest = parseManifest((await readRegularJson(resolve(snapshotDirectory, "manifest.json"))).toString("utf8"));
  const fingerprint = keyFingerprint(env);
  if (manifest.credentialKeyFingerprint && manifest.credentialKeyFingerprint !== fingerprint) {
    throw new Error("MODEL_CREDENTIALS_KEY 与快照指纹不匹配，拒绝恢复不可解密的凭据");
  }
  const prepared = [];
  for (const entry of manifest.files) {
    const source = resolve(snapshotDirectory, entry.file);
    if (dirname(source) !== snapshotDirectory) throw new Error("快照路径越界");
    const data = await readRegularJson(source);
    if (data.byteLength !== entry.bytes || sha256(data) !== entry.sha256) throw new Error(`快照校验失败：${entry.component}`);
    const destination = paths[entry.component];
    const exists = await existingRegularFile(destination);
    if (exists && !options.force) throw new Error(`恢复目标已存在：${entry.component}；确认停服后使用 --force`);
    prepared.push({ ...entry, data, destination, exists });
  }

  const transactionId = randomBytes(6).toString("hex");
  const staged = [];
  const committed = [];
  try {
    for (const entry of prepared) {
      await mkdir(dirname(entry.destination), { recursive: true });
      const temporary = `${entry.destination}.restore-${transactionId}.tmp`;
      await writeFile(temporary, entry.data, { mode: 0o600, flag: "wx" });
      staged.push({ ...entry, temporary, rollback: `${entry.destination}.restore-${transactionId}.bak` });
    }
    for (const entry of staged) {
      if (entry.exists) await rename(entry.destination, entry.rollback);
      try {
        await rename(entry.temporary, entry.destination);
      } catch (error) {
        if (entry.exists) await rename(entry.rollback, entry.destination);
        throw error;
      }
      committed.push(entry);
      await chmod(entry.destination, 0o600);
    }
  } catch (error) {
    for (const entry of committed.toReversed()) {
      await rm(entry.destination, { force: true });
      if (entry.exists) await rename(entry.rollback, entry.destination);
    }
    for (const entry of staged) await rm(entry.temporary, { force: true });
    throw error;
  }
  for (const entry of committed) if (entry.exists) await rm(entry.rollback, { force: true });
  return { restoredComponents: committed.map((entry) => entry.component), missingComponents: manifest.missingComponents };
}
