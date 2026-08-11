import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { backupFileState, restoreFileState } from "./state-snapshot.mjs";

const key = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "ai-arena-snapshot-"));
  const room = join(root, "state.json");
  const env = {
    ROOM_STORAGE_FILE: room,
    AUTH_STORAGE_FILE: `${room}.auth.json`,
    RULE_STORAGE_FILE: `${room}.rules.json`,
    SERIES_STORAGE_FILE: `${room}.series.json`,
    MODEL_CREDENTIALS_KEY: key,
  };
  const content = {
    rooms: { schemaVersion: 1, rooms: [{ id: "ROOM01" }] },
    auth: { version: 2, users: [{ id: "user-1" }], sessions: [] },
    rules: { schemaVersion: 1, packages: [], versions: [] },
    series: { schemaVersion: 1, series: [{ id: "SER000000000001" }] },
  };
  const paths = {
    rooms: env.ROOM_STORAGE_FILE,
    auth: env.AUTH_STORAGE_FILE,
    rules: env.RULE_STORAGE_FILE,
    series: env.SERIES_STORAGE_FILE,
  };
  for (const [component, value] of Object.entries(content)) {
    await writeFile(paths[component], JSON.stringify(value), { mode: 0o600 });
  }
  return { root, env, content };
}

test("backs up all file repositories and restores only after checksum verification", async () => {
  const { root, env, content } = await fixture();
  try {
    const backup = await backupFileState(join(root, "backups"), env);
    assert.equal(backup.manifest.files.length, 4);
    assert.equal(backup.manifest.missingComponents.length, 0);
    await writeFile(env.ROOM_STORAGE_FILE, JSON.stringify({ changed: true }));
    await assert.rejects(() => restoreFileState(backup.snapshotDirectory, {}, env), /恢复目标已存在/);
    const restored = await restoreFileState(backup.snapshotDirectory, { force: true }, env);
    assert.deepEqual(restored.restoredComponents.sort(), ["auth", "rooms", "rules", "series"]);
    assert.deepEqual(JSON.parse(await readFile(env.ROOM_STORAGE_FILE, "utf8")), content.rooms);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("refuses a tampered snapshot before changing destinations", async () => {
  const { root, env } = await fixture();
  try {
    const backup = await backupFileState(join(root, "backups"), env);
    const original = await readFile(env.ROOM_STORAGE_FILE, "utf8");
    await writeFile(join(backup.snapshotDirectory, "rooms.json"), JSON.stringify({ tampered: true }));
    await assert.rejects(() => restoreFileState(backup.snapshotDirectory, { force: true }, env), /快照校验失败/);
    assert.equal(await readFile(env.ROOM_STORAGE_FILE, "utf8"), original);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("refuses restore with a different credential master key", async () => {
  const { root, env } = await fixture();
  try {
    const backup = await backupFileState(join(root, "backups"), env);
    const original = await readFile(env.SERIES_STORAGE_FILE, "utf8");
    const wrongKey = Buffer.alloc(32, 9).toString("base64url");
    await assert.rejects(
      () => restoreFileState(backup.snapshotDirectory, { force: true }, { ...env, MODEL_CREDENTIALS_KEY: wrongKey }),
      /主密钥|指纹不匹配/,
    );
    assert.equal(await readFile(env.SERIES_STORAGE_FILE, "utf8"), original);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("refuses file snapshots when PostgreSQL is configured", async () => {
  const root = await mkdtemp(join(tmpdir(), "ai-arena-snapshot-db-"));
  try {
    await assert.rejects(() => backupFileState(root, { DATABASE_URL: "postgres://redacted" }), /pg_dump/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
