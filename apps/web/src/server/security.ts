import "server-only";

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

export function assertRateLimit(scope: string, actorId: string, limit: number, windowMs: number): void {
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
