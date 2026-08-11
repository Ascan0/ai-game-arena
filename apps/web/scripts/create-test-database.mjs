import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const localEnv = resolve(webRoot, ".env.local");
if (!process.env.DATABASE_MIGRATION_URL && existsSync(localEnv)) process.loadEnvFile(localEnv);

const migrationUrl = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL;
if (!migrationUrl) throw new Error("DATABASE_MIGRATION_URL 未配置");
const sql = postgres(migrationUrl, { max: 1, prepare: false, connect_timeout: 10 });

try {
  const rows = await sql`select 1 from pg_database where datname = 'arena_test'`;
  if (rows.length === 0) {
    await sql.unsafe("create database arena_test");
    console.log("[database] 已创建隔离测试库 arena_test");
  } else {
    console.log("[database] 隔离测试库 arena_test 已存在");
  }
} finally {
  await sql.end({ timeout: 5 });
}
