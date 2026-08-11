import { performance } from "node:perf_hooks";

const baseUrl = (process.env.LOAD_BASE_URL ?? "http://127.0.0.1:7860").replace(/\/$/, "");
const concurrency = positiveInteger("LOAD_CONCURRENCY", 20, 1, 500);
const durationSeconds = positiveInteger("LOAD_DURATION_SECONDS", 20, 1, 600);
const timeoutMs = positiveInteger("LOAD_TIMEOUT_MS", 5_000, 100, 60_000);
const endpoints = (process.env.LOAD_ENDPOINTS ?? "/,/api/health,/api/ready")
  .split(",")
  .map((value) => value.trim())
  .filter((value) => value.startsWith("/") && !value.startsWith("//"));

if (!/^https?:\/\//.test(baseUrl) || endpoints.length === 0) throw new Error("压测地址或端点配置不合法");

function positiveInteger(name, fallback, minimum, maximum) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error(`${name} 必须为 ${minimum}–${maximum} 的整数`);
  return value;
}

function percentile(sorted, ratio) {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1)];
}

const deadline = performance.now() + durationSeconds * 1_000;
const latencies = [];
const statuses = new Map();
let attempted = 0;
let failed = 0;

async function runner(offset) {
  let index = offset;
  while (performance.now() < deadline) {
    const endpoint = endpoints[index % endpoints.length];
    index += concurrency;
    attempted += 1;
    const startedAt = performance.now();
    try {
      const response = await fetch(`${baseUrl}${endpoint}`, {
        headers: { accept: endpoint.startsWith("/api/") ? "application/json" : "text/html" },
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
      await response.arrayBuffer();
      statuses.set(response.status, (statuses.get(response.status) ?? 0) + 1);
      if (!response.ok) failed += 1;
    } catch {
      failed += 1;
      statuses.set("network_error", (statuses.get("network_error") ?? 0) + 1);
    } finally {
      latencies.push(performance.now() - startedAt);
    }
  }
}

const startedAt = performance.now();
await Promise.all(Array.from({ length: concurrency }, (_, index) => runner(index)));
const elapsedSeconds = (performance.now() - startedAt) / 1_000;
latencies.sort((a, b) => a - b);

const result = {
  baseUrl,
  endpoints,
  concurrency,
  durationSeconds,
  attempted,
  failed,
  errorRate: attempted ? Number((failed / attempted).toFixed(6)) : 1,
  requestsPerSecond: Number((attempted / elapsedSeconds).toFixed(2)),
  latencyMs: {
    p50: Number(percentile(latencies, 0.5).toFixed(2)),
    p95: Number(percentile(latencies, 0.95).toFixed(2)),
    p99: Number(percentile(latencies, 0.99).toFixed(2)),
    max: Number((latencies.at(-1) ?? 0).toFixed(2)),
  },
  statuses: Object.fromEntries([...statuses.entries()].sort(([a], [b]) => String(a).localeCompare(String(b)))),
};

console.log(JSON.stringify(result, null, 2));
if (result.errorRate > Number(process.env.LOAD_MAX_ERROR_RATE ?? 0.01)) process.exitCode = 1;
