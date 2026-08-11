import "server-only";

interface CacheEntry {
  expiresAt: number;
  value: Promise<unknown>;
}

const globalCache = globalThis as typeof globalThis & { __aiArenaPublicQueryCache?: Map<string, CacheEntry> };

function entries(): Map<string, CacheEntry> {
  globalCache.__aiArenaPublicQueryCache ??= new Map();
  return globalCache.__aiArenaPublicQueryCache;
}

export async function cachedQuery<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  const cache = entries();
  const now = Date.now();
  const current = cache.get(key);
  if (current && current.expiresAt > now) return current.value as Promise<T>;
  const value = loader();
  cache.set(key, { expiresAt: now + ttlMs, value });
  try {
    return await value;
  } catch (error) {
    if (cache.get(key)?.value === value) cache.delete(key);
    throw error;
  } finally {
    if (cache.size > 1_000) {
      for (const [candidate, entry] of cache) if (entry.expiresAt <= Date.now()) cache.delete(candidate);
    }
  }
}

export function resetQueryCacheForTests(): void {
  if (process.env.NODE_ENV !== "test") throw new Error("仅测试环境可重置缓存");
  globalCache.__aiArenaPublicQueryCache = new Map();
}
