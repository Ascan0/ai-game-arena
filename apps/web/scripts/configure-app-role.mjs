import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const localEnv = resolve(webRoot, ".env.local");
if (!process.env.DATABASE_MIGRATION_URL && existsSync(localEnv)) process.loadEnvFile(localEnv);

const primaryTarget = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL;
if (!primaryTarget) {
  console.log("[database] 未配置 PostgreSQL，跳过应用角色授权");
  process.exit(0);
}
const password = process.env.POSTGRES_APP_PASSWORD;
if (!password) {
  console.log("[database] 应用角色由外部数据库平台管理，跳过自动授权");
  process.exit(0);
}

const targets = [primaryTarget];
if (process.argv.includes("--include-test")) {
  targets.push(process.env.POSTGRES_TEST_MIGRATION_URL || process.env.POSTGRES_TEST_URL);
}

async function configure(url) {
  if (!url) throw new Error("数据库迁移连接未配置");
  const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 10 });
  try {
    const [{ database }] = await sql`select current_database() as database`;
    const [{ passwordLiteral }] = await sql`
      select quote_literal(${password}) as "passwordLiteral"
    `;
    const roles = await sql`select 1 from pg_roles where rolname = 'arena_app'`;
    if (roles.length === 0) {
      await sql.unsafe(`create role arena_app login nosuperuser nocreatedb nocreaterole noinherit password ${passwordLiteral}`);
    } else {
      await sql.unsafe(`alter role arena_app with login nosuperuser nocreatedb nocreaterole noinherit password ${passwordLiteral}`);
    }
    const databaseIdentifier = `"${database.replaceAll('"', '""')}"`;
    await sql.unsafe(`grant connect on database ${databaseIdentifier} to arena_app`);
    await sql`grant usage on schema public to arena_app`;
    await sql`grant select, insert, update, delete on all tables in schema public to arena_app`;
    await sql`grant usage, select on all sequences in schema public to arena_app`;
    await sql`alter default privileges in schema public grant select, insert, update, delete on tables to arena_app`;
    await sql`alter default privileges in schema public grant usage, select on sequences to arena_app`;
    console.log(`[database] 已为 ${database} 配置最小权限应用角色`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

for (const target of targets) await configure(target);
