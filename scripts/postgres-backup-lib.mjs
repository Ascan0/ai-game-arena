import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, lstat, readFile, stat, writeFile } from "node:fs/promises";
import { finished, pipeline } from "node:stream/promises";

const MAGIC = Buffer.from("AIABAK01", "ascii");
const IV_BYTES = 12;
const TAG_BYTES = 16;

export function backupKey(env = process.env) {
  const encoded = env.BACKUP_ENCRYPTION_KEY?.trim();
  if (!encoded) throw new Error("BACKUP_ENCRYPTION_KEY 未配置");
  const key = Buffer.from(encoded, "base64url");
  if (key.length !== 32) throw new Error("BACKUP_ENCRYPTION_KEY 必须解码为 32 字节");
  return key;
}

export function keyFingerprint(key) {
  return createHash("sha256").update(key).digest("hex").slice(0, 16);
}

function manifestPayload(manifest) {
  return JSON.stringify({
    schemaVersion: manifest.schemaVersion,
    format: manifest.format,
    createdAt: manifest.createdAt,
    database: manifest.database,
    file: manifest.file,
    bytes: manifest.bytes,
    sha256: manifest.sha256,
    keyFingerprint: manifest.keyFingerprint,
  });
}

export function signManifest(manifest, key) {
  return createHmac("sha256", key).update(manifestPayload(manifest)).digest("hex");
}

export function validateManifest(value, key) {
  const manifest = typeof value === "string" ? JSON.parse(value) : value;
  if (manifest?.schemaVersion !== 1 || manifest.format !== "ai-game-arena-postgres-aes256gcm"
    || typeof manifest.createdAt !== "string" || manifest.database !== "arena"
    || !/^arena-[0-9TZ]+-[a-f0-9]{8}\.dump\.enc$/.test(manifest.file)
    || !Number.isSafeInteger(manifest.bytes) || manifest.bytes <= MAGIC.length + IV_BYTES + TAG_BYTES
    || !/^[a-f0-9]{64}$/.test(manifest.sha256) || !/^[a-f0-9]{16}$/.test(manifest.keyFingerprint)
    || !/^[a-f0-9]{64}$/.test(manifest.hmac)) {
    throw new Error("PostgreSQL 备份清单格式不正确");
  }
  if (manifest.keyFingerprint !== keyFingerprint(key)) throw new Error("备份加密密钥指纹不匹配");
  const expected = signManifest(manifest, key);
  if (expected !== manifest.hmac) throw new Error("PostgreSQL 备份清单签名无效");
  return manifest;
}

export async function encryptBackup(source, destination, key) {
  const sourceInfo = await lstat(source);
  if (!sourceInfo.isFile() || sourceInfo.isSymbolicLink()) throw new Error("备份源必须是普通文件");
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const output = createWriteStream(destination, { flags: "wx", mode: 0o600 });
  output.write(Buffer.concat([MAGIC, iv]));
  createReadStream(source).pipe(cipher).pipe(output, { end: false });
  await finished(cipher);
  output.end(cipher.getAuthTag());
  await finished(output);
  await chmod(destination, 0o600);
}

export async function decryptBackup(source, destination, key) {
  const info = await lstat(source);
  if (!info.isFile() || info.isSymbolicLink() || info.size <= MAGIC.length + IV_BYTES + TAG_BYTES) {
    throw new Error("加密备份文件不正确");
  }
  const header = Buffer.alloc(MAGIC.length + IV_BYTES);
  const trailer = Buffer.alloc(TAG_BYTES);
  const handle = await import("node:fs/promises").then(({ open }) => open(source, "r"));
  try {
    await handle.read(header, 0, header.length, 0);
    await handle.read(trailer, 0, trailer.length, info.size - TAG_BYTES);
  } finally {
    await handle.close();
  }
  if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("加密备份文件标识不正确");
  const decipher = createDecipheriv("aes-256-gcm", key, header.subarray(MAGIC.length));
  decipher.setAuthTag(trailer);
  const output = createWriteStream(destination, { flags: "wx", mode: 0o600 });
  try {
    await pipeline(createReadStream(source, { start: header.length, end: info.size - TAG_BYTES - 1 }), decipher, output);
    await chmod(destination, 0o600);
  } catch (error) {
    await import("node:fs/promises").then(({ rm }) => rm(destination, { force: true }));
    throw new Error(`备份解密或认证失败：${error instanceof Error ? error.message : "未知错误"}`);
  }
}

export async function createManifest(encryptedPath, createdAt, key) {
  const info = await stat(encryptedPath);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(encryptedPath)) hash.update(chunk);
  const manifest = {
    schemaVersion: 1,
    format: "ai-game-arena-postgres-aes256gcm",
    createdAt,
    database: "arena",
    file: encryptedPath.split("/").at(-1),
    bytes: info.size,
    sha256: hash.digest("hex"),
    keyFingerprint: keyFingerprint(key),
  };
  return { ...manifest, hmac: signManifest(manifest, key) };
}

export async function verifyBackup(manifestPath, key) {
  const manifest = validateManifest(await readFile(manifestPath, "utf8"), key);
  const directory = manifestPath.slice(0, manifestPath.lastIndexOf("/")) || ".";
  const encryptedPath = `${directory}/${manifest.file}`;
  const info = await lstat(encryptedPath);
  if (!info.isFile() || info.isSymbolicLink() || info.size !== manifest.bytes) throw new Error("PostgreSQL 备份文件大小不匹配");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(encryptedPath)) hash.update(chunk);
  const digest = hash.digest("hex");
  if (digest !== manifest.sha256) throw new Error("PostgreSQL 备份文件校验和不匹配");
  return { manifest, encryptedPath };
}

export async function writeManifest(path, manifest) {
  await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx", mode: 0o600 });
}
