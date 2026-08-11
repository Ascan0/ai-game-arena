import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rootEnvPath = resolve(root, ".env");
const webEnvPath = resolve(root, "apps/web/.env.local");

function secret(bytes = 32) {
  return randomBytes(bytes).toString("base64url");
}

async function readEnv(path) {
  try {
    const source = await readFile(path, "utf8");
    return Object.fromEntries(source.split(/\r?\n/).flatMap((line) => {
      const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
      return match ? [[match[1], match[2]]] : [];
    }));
  } catch (error) {
    if (error?.code === "ENOENT") return {};
    throw error;
  }
}

async function writeProtectedEnv(path, values) {
  await mkdir(dirname(path), { recursive: true });
  const source = `${Object.entries(values).map(([key, value]) => `${key}=${value}`).join("\n")}\n`;
  await writeFile(path, source, { encoding: "utf8", mode: 0o600 });
  await chmod(path, 0o600);
}

const existingRoot = await readEnv(rootEnvPath);
const databasePassword = existingRoot.POSTGRES_PASSWORD || secret(30);
const applicationDatabasePassword = existingRoot.POSTGRES_APP_PASSWORD || secret(30);
const credentialKey = existingRoot.MODEL_CREDENTIALS_KEY || secret(32);
const metricsToken = existingRoot.OPS_METRICS_TOKEN || secret(32);
const migrationDatabaseUrl = `postgres://arena:${databasePassword}@localhost:5432/arena`;
const applicationDatabaseUrl = `postgres://arena_app:${applicationDatabasePassword}@localhost:5432/arena`;
const testMigrationDatabaseUrl = `postgres://arena:${databasePassword}@localhost:5432/arena_test`;
const testApplicationDatabaseUrl = `postgres://arena_app:${applicationDatabasePassword}@localhost:5432/arena_test`;

await writeProtectedEnv(rootEnvPath, {
  ...existingRoot,
  POSTGRES_PASSWORD: databasePassword,
  POSTGRES_APP_PASSWORD: applicationDatabasePassword,
  MODEL_CREDENTIALS_KEY: credentialKey,
  OPS_METRICS_TOKEN: metricsToken,
  POSTGRES_PORT: existingRoot.POSTGRES_PORT || "5432",
  APP_ORIGIN: existingRoot.APP_ORIGIN || "http://localhost:3000",
});

const existingWeb = await readEnv(webEnvPath);
await writeProtectedEnv(webEnvPath, {
  ...existingWeb,
  DATABASE_MIGRATION_URL: migrationDatabaseUrl,
  DATABASE_URL: applicationDatabaseUrl,
  POSTGRES_TEST_MIGRATION_URL: testMigrationDatabaseUrl,
  POSTGRES_TEST_URL: testApplicationDatabaseUrl,
  POSTGRES_APP_PASSWORD: applicationDatabasePassword,
  MODEL_CREDENTIALS_KEY: credentialKey,
  OPS_METRICS_TOKEN: metricsToken,
  POSTGRES_POOL_MAX: existingWeb.POSTGRES_POOL_MAX || "5",
  APP_ORIGIN: existingWeb.APP_ORIGIN || "http://localhost:3000",
  SESSION_COOKIE_SECURE: existingWeb.SESSION_COOKIE_SECURE || "false",
});

console.log("[secrets] 本地数据库密码、凭据加密主密钥和运维令牌已写入受保护的 Git 忽略文件");
