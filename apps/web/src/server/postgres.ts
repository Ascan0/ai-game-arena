import "server-only";
import postgres from "postgres";

type PostgresClient = ReturnType<typeof postgres>;

const globalPostgres = globalThis as typeof globalThis & {
  __aiArenaPostgresClients?: Map<string, PostgresClient>;
};

function poolSize(): number {
  const configured = Number.parseInt(process.env.POSTGRES_POOL_MAX ?? "5", 10);
  if (!Number.isFinite(configured)) return 5;
  return Math.min(20, Math.max(1, configured));
}

/**
 * 每个 Node.js 进程和数据库地址只维护一个小型连接池。
 * prepare=false 可兼容生产环境常见的 transaction-mode PgBouncer。
 */
export function getPostgresClient(url: string): PostgresClient {
  if (!url.trim()) throw new Error("DATABASE_URL 未配置");
  globalPostgres.__aiArenaPostgresClients ??= new Map();
  const existing = globalPostgres.__aiArenaPostgresClients.get(url);
  if (existing) return existing;

  const client = postgres(url, {
    max: poolSize(),
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: false,
  });
  globalPostgres.__aiArenaPostgresClients.set(url, client);
  return client;
}

export async function closePostgresClientsForTests(): Promise<void> {
  if (process.env.NODE_ENV !== "test") throw new Error("仅测试环境可关闭共享数据库连接");
  const clients = [...(globalPostgres.__aiArenaPostgresClients?.values() ?? [])];
  globalPostgres.__aiArenaPostgresClients?.clear();
  await Promise.all(clients.map((client) => client.end({ timeout: 5 })));
}
