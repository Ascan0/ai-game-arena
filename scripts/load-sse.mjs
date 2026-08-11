import { performance } from "node:perf_hooks";

const baseUrl = (process.env.LOAD_BASE_URL ?? "http://127.0.0.1:7860").replace(/\/$/, "");
const roomId = process.env.LOAD_ROOM_ID?.trim() ?? "";
const connections = Number(process.env.LOAD_SSE_CONNECTIONS ?? 20);
const holdSeconds = Number(process.env.LOAD_DURATION_SECONDS ?? 20);
const cookie = process.env.LOAD_COOKIE?.trim();

if (!/^https?:\/\//.test(baseUrl) || !/^[A-Za-z0-9_-]{4,64}$/.test(roomId)) throw new Error("必须提供合法的 LOAD_BASE_URL 与 LOAD_ROOM_ID");
if (!Number.isSafeInteger(connections) || connections < 1 || connections > 400) throw new Error("LOAD_SSE_CONNECTIONS 必须为 1–400");
if (!Number.isSafeInteger(holdSeconds) || holdSeconds < 1 || holdSeconds > 600) throw new Error("LOAD_DURATION_SECONDS 必须为 1–600");

async function connect(index) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), holdSeconds * 1_000);
  const startedAt = performance.now();
  try {
    const response = await fetch(`${baseUrl}/api/rooms/${encodeURIComponent(roomId)}/events`, {
      headers: {
        accept: "text/event-stream",
        "user-agent": `ai-arena-load-sse/${index}`,
        ...(cookie ? { cookie } : {}),
      },
      signal: controller.signal,
    });
    if (!response.ok || !response.body) return { ok: false, status: response.status, connectMs: performance.now() - startedAt };
    const reader = response.body.getReader();
    const first = await reader.read();
    const connectMs = performance.now() - startedAt;
    try {
      while (!(await reader.read()).done) { /* 保持连接并消费心跳。 */ }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
    }
    return { ok: !first.done, status: response.status, connectMs };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return { ok: true, status: 200, connectMs: performance.now() - startedAt };
    return { ok: false, status: "network_error", connectMs: performance.now() - startedAt };
  } finally {
    clearTimeout(timer);
  }
}

const results = await Promise.all(Array.from({ length: connections }, (_, index) => connect(index)));
const successful = results.filter((result) => result.ok).length;
const sorted = results.map((result) => result.connectMs).sort((a, b) => a - b);
console.log(JSON.stringify({
  connections,
  successful,
  failed: connections - successful,
  connectLatencyMs: {
    p50: Number(sorted[Math.ceil(sorted.length * 0.5) - 1].toFixed(2)),
    p95: Number(sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(2)),
    max: Number(sorted.at(-1).toFixed(2)),
  },
  statuses: Object.fromEntries(results.reduce((map, item) => map.set(item.status, (map.get(item.status) ?? 0) + 1), new Map())),
}, null, 2));
if (successful !== connections) process.exitCode = 1;
