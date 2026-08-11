import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const localEnv = resolve(webRoot, ".env.local");

if (!process.env.DATABASE_URL && existsSync(localEnv)) process.loadEnvFile(localEnv);

export async function migratePostgres(url = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL) {
  if (!url) {
    console.log("[database] DATABASE_URL 未配置，跳过 PostgreSQL 迁移");
    return { applied: [], current: [] };
  }

  const migrationsDirectory = resolve(webRoot, "infra/migrations");
  const names = (await readdir(migrationsDirectory))
    .filter((name) => /^\d+_[a-z0-9_]+\.sql$/i.test(name))
    .sort((left, right) => left.localeCompare(right));
  const migrations = await Promise.all(names.map(async (name) => {
    const source = await readFile(resolve(migrationsDirectory, name), "utf8");
    return { name, source, checksum: createHash("sha256").update(source).digest("hex") };
  }));

  const sql = postgres(url, {
    max: 1,
    idle_timeout: 5,
    connect_timeout: 10,
    prepare: false,
  });
  const applied = [];

  try {
    await sql.begin(async (transaction) => {
      await transaction`select pg_advisory_xact_lock(hashtext('ai-game-arena:schema-migrations'))`;
      await transaction`
        create table if not exists ai_arena_schema_migrations (
          name text primary key,
          checksum text not null,
          applied_at timestamptz not null default now()
        )
      `;

      for (const migration of migrations) {
        const rows = await transaction`
          select checksum from ai_arena_schema_migrations where name = ${migration.name} limit 1
        `;
        if (rows[0]) {
          if (rows[0].checksum !== migration.checksum) {
            throw new Error(`已执行迁移 ${migration.name} 的校验和发生变化`);
          }
          continue;
        }

        await transaction.unsafe(migration.source);
        await transaction`
          insert into ai_arena_schema_migrations (name, checksum)
          values (${migration.name}, ${migration.checksum})
        `;
        applied.push(migration.name);
      }
    });
    for (const name of applied) console.log(`[database] 已执行 ${name}`);
    console.log(`[database] 迁移完成，共 ${migrations.length} 个版本`);
    return { applied, current: names };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const targetUrl = process.argv.includes("--test")
    ? process.env.POSTGRES_TEST_MIGRATION_URL || process.env.POSTGRES_TEST_URL
    : process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL;
  migratePostgres(targetUrl).catch((error) => {
    console.error(`[database] 迁移失败：${error instanceof Error ? error.message : "未知错误"}`);
    process.exitCode = 1;
  });
}
