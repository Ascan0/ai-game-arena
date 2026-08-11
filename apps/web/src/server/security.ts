import "server-only";
import { createHash } from "node:crypto";
import { getPostgresClient } from "./postgres";

const globalLimits = globalThis as typeof globalThis & {
  __aiArenaRateLimits?: Map<string, { count: number; resetAt: number }>;
};

export class RateLimitError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super("请求过于频繁");
  }
}

function rateLimits(): Map<string, { count: number; resetAt: number }> {
  globalLimits.__aiArenaRateLimits ??= new Map();
  return globalLimits.__aiArenaRateLimits;
}

export function assertSameOriginMutation(request: Request): void {
  if (request.headers.get("x-ai-arena-action") !== "1") throw new Error("请求来源校验失败");
  if (process.env.NODE_ENV === "test") return;
  const origin = request.headers.get("origin");
  if (!origin) throw new Error("请求来源校验失败");
  const requestOrigin = new URL(request.url);
  const allowed = new Set([requestOrigin.origin]);
  if (process.env.APP_ORIGIN) allowed.add(new URL(process.env.APP_ORIGIN).origin);
  if (allowed.has(origin)) return;
  if (process.env.NODE_ENV !== "production") {
    const supplied = new URL(origin);
    const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
    if (
      loopback.has(requestOrigin.hostname) && loopback.has(supplied.hostname) &&
      requestOrigin.protocol === supplied.protocol && requestOrigin.port === supplied.port
    ) return;
  }
  throw new Error("请求来源校验失败");
}

function rateActorHash(scope: string, actorId: string): string {
  return createHash("sha256").update(`${scope}:${actorId}`, "utf8").digest("hex");
}

export function requestClientRateKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",").map((value) => value.trim()).filter(Boolean).at(-1);
  const address = forwarded || request.headers.get("x-real-ip")?.trim() || "direct";
  return createHash("sha256").update(address, "utf8").digest("hex");
}

async function assertPostgresRateLimit(scope: string, actorId: string, limit: number, windowMs: number): Promise<void> {
  const sql = getPostgresClient(process.env.DATABASE_URL!);
  const now = new Date();
  const resetAt = new Date(now.getTime() + windowMs);
  const rows = await sql<Array<{ count: number; resetAt: string | Date }>>`
    insert into rate_limit_windows (scope, actor_hash, count, reset_at, updated_at)
    values (${scope}, ${rateActorHash(scope, actorId)}, 1, ${resetAt.toISOString()}, ${now.toISOString()})
    on conflict (scope, actor_hash) do update set
      count = case when rate_limit_windows.reset_at <= ${now.toISOString()} then 1 else rate_limit_windows.count + 1 end,
      reset_at = case when rate_limit_windows.reset_at <= ${now.toISOString()} then ${resetAt.toISOString()} else rate_limit_windows.reset_at end,
      updated_at = ${now.toISOString()}
    returning count, reset_at as "resetAt"
  `;
  const row = rows[0];
  if (row && row.count > limit) {
    const retryAfter = Math.max(1, Math.ceil((new Date(row.resetAt).getTime() - now.getTime()) / 1_000));
    throw new RateLimitError(retryAfter);
  }
}

export async function assertRateLimit(scope: string, actorId: string, limit: number, windowMs: number): Promise<void> {
  if (!/^[a-z][a-z0-9:_.-]{1,63}$/.test(scope) || !actorId || !Number.isInteger(limit) || limit < 1 || !Number.isFinite(windowMs) || windowMs < 1_000) {
    throw new Error("限流参数不合法");
  }
  if (process.env.DATABASE_URL) return assertPostgresRateLimit(scope, actorId, limit, windowMs);
  const now = Date.now();
  const key = `${scope}:${actorId}`;
  const entries = rateLimits();
  const current = entries.get(key);
  if (!current || current.resetAt <= now) {
    entries.set(key, { count: 1, resetAt: now + windowMs });
    if (entries.size > 5_000) {
      for (const [candidate, value] of entries) if (value.resetAt <= now) entries.delete(candidate);
    }
    return;
  }
  if (current.count >= limit) throw new RateLimitError(Math.max(1, Math.ceil((current.resetAt - now) / 1_000)));
  current.count += 1;
}

export async function cleanupExpiredRateLimits(now = new Date()): Promise<number> {
  if (process.env.DATABASE_URL) {
    const sql = getPostgresClient(process.env.DATABASE_URL);
    const rows = await sql`delete from rate_limit_windows where reset_at <= ${now.toISOString()} returning actor_hash`;
    return rows.length;
  }
  const entries = rateLimits();
  let deleted = 0;
  for (const [key, value] of entries) {
    if (value.resetAt <= now.getTime()) {
      entries.delete(key);
      deleted += 1;
    }
  }
  return deleted;
}
