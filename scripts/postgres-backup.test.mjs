import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { backupKey, createManifest, decryptBackup, encryptBackup, validateManifest, verifyBackup, writeManifest } from "./postgres-backup-lib.mjs";

const encodedKey = Buffer.alloc(32, 7).toString("base64url");

test("encrypts, authenticates and decrypts PostgreSQL backup artifacts", async () => {
  const root = await mkdtemp(join(tmpdir(), "ai-arena-pg-backup-"));
  try {
    const source = join(root, "source.dump");
    const encrypted = join(root, "arena-20260810T120000Z-deadbeef.dump.enc");
    const manifestPath = join(root, "arena-20260810T120000Z-deadbeef.manifest.json");
    const restored = join(root, "restored.dump");
    const original = Buffer.concat([Buffer.from("PGDMP"), Buffer.alloc(8_192, 0x4a)]);
    const key = backupKey({ BACKUP_ENCRYPTION_KEY: encodedKey });
    await writeFile(source, original);
    await encryptBackup(source, encrypted, key);
    const manifest = await createManifest(encrypted, "2026-08-10T12:00:00.000Z", key);
    await writeManifest(manifestPath, manifest);
    validateManifest(JSON.stringify(manifest), key);
    await verifyBackup(manifestPath, key);
    await decryptBackup(encrypted, restored, key);
    assert.deepEqual(await readFile(restored), original);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects tampered encrypted backups and manifests", async () => {
  const root = await mkdtemp(join(tmpdir(), "ai-arena-pg-tamper-"));
  try {
    const source = join(root, "source.dump");
    const encrypted = join(root, "arena-20260810T120000Z-cafebabe.dump.enc");
    const manifestPath = join(root, "arena-20260810T120000Z-cafebabe.manifest.json");
    const key = backupKey({ BACKUP_ENCRYPTION_KEY: encodedKey });
    await writeFile(source, Buffer.from("PGDMP-original"));
    await encryptBackup(source, encrypted, key);
    const manifest = await createManifest(encrypted, "2026-08-10T12:00:00.000Z", key);
    await writeManifest(manifestPath, manifest);
    const ciphertext = await readFile(encrypted);
    ciphertext[20] ^= 0xff;
    await writeFile(encrypted, ciphertext);
    await assert.rejects(() => verifyBackup(manifestPath, key), /校验和/);
    assert.throws(() => validateManifest({ ...manifest, bytes: manifest.bytes + 1 }, key), /签名/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
