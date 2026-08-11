import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { getAuthRepository } from "../auth/repository";
import { getRoomRepository } from "../rooms/repository";
import { getRulePackageRepository } from "../rules/repository";
import { getSeriesRepository } from "../series/repository";
import { collectReadiness } from "./health";

export type ModelTurnOutcome = "success" | "provider_error" | "budget_exhausted" | "discarded" | "conflict";
export type WorkerEvent = "job_claimed" | "loop_error" | "rooms_cleaned" | "sessions_cleaned" | "rate_limits_cleaned";
export type ApiErrorCategory = "validation" | "rate_limit" | "authentication" | "conflict" | "client" | "server";

interface MetricsState {
  modelTurns: Record<ModelTurnOutcome, number>;
  workerEvents: Record<WorkerEvent, number>;
  apiErrors: Record<ApiErrorCategory, number>;
  workerLastPollAt: number;
  workerLastSuccessAt: number;
}

const initialState = (): MetricsState => ({
  modelTurns: { success: 0, provider_error: 0, budget_exhausted: 0, discarded: 0, conflict: 0 },
  workerEvents: { job_claimed: 0, loop_error: 0, rooms_cleaned: 0, sessions_cleaned: 0, rate_limits_cleaned: 0 },
  apiErrors: { validation: 0, rate_limit: 0, authentication: 0, conflict: 0, client: 0, server: 0 },
  workerLastPollAt: 0,
  workerLastSuccessAt: 0,
});

const globalMetrics = globalThis as typeof globalThis & { __aiArenaMetrics?: MetricsState };

function state(): MetricsState {
  globalMetrics.__aiArenaMetrics ??= initialState();
  return globalMetrics.__aiArenaMetrics;
}

export function observeModelTurn(outcome: ModelTurnOutcome): void {
  state().modelTurns[outcome] += 1;
}

export function observeWorkerEvent(event: WorkerEvent, count = 1): void {
  if (!Number.isFinite(count) || count <= 0) return;
  state().workerEvents[event] += Math.floor(count);
}

export function observeWorkerPoll(succeeded = false): void {
  const now = Math.floor(Date.now() / 1_000);
  state().workerLastPollAt = now;
  if (succeeded) state().workerLastSuccessAt = now;
}

export function observeApiError(category: ApiErrorCategory): void {
  state().apiErrors[category] += 1;
}

function tokenHash(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export function authorizeMetricsRequest(request: Request): boolean {
  const configured = process.env.OPS_METRICS_TOKEN;
  if (!configured || configured.length < 32 || /[\r\n]/.test(configured)) return false;
  const header = request.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return false;
  const supplied = header.slice(7);
  return supplied.length >= 32 && timingSafeEqual(tokenHash(supplied), tokenHash(configured));
}

function metric(name: string, value: number, labels?: Record<string, string>): string {
  const suffix = labels
    ? `{${Object.entries(labels).map(([key, item]) => `${key}="${item.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`).join(",")}}`
    : "";
  return `${name}${suffix} ${Number.isFinite(value) ? value : 0}`;
}

export async function renderPrometheusMetrics(): Promise<string> {
  const rooms = getRoomRepository();
  const auth = getAuthRepository();
  const rules = getRulePackageRepository();
  const series = getSeriesRepository();
  const [readiness, queueDepth] = await Promise.all([collectReadiness(), rooms.queueDepth()]);
  const memory = process.memoryUsage();
  const current = state();
  const lines = [
    "# HELP ai_arena_ready Whether all configured repositories and production prerequisites are ready.",
    "# TYPE ai_arena_ready gauge",
    metric("ai_arena_ready", readiness.ready ? 1 : 0),
    "# HELP ai_arena_readiness_latency_milliseconds Time spent checking readiness.",
    "# TYPE ai_arena_readiness_latency_milliseconds gauge",
    metric("ai_arena_readiness_latency_milliseconds", readiness.latencyMs),
    "# HELP ai_arena_model_turn_queue_depth Pending or leased model-turn jobs.",
    "# TYPE ai_arena_model_turn_queue_depth gauge",
    metric("ai_arena_model_turn_queue_depth", queueDepth),
    "# HELP ai_arena_worker_last_poll_timestamp_seconds Last durable-worker poll timestamp.",
    "# TYPE ai_arena_worker_last_poll_timestamp_seconds gauge",
    metric("ai_arena_worker_last_poll_timestamp_seconds", current.workerLastPollAt),
    "# HELP ai_arena_worker_last_success_timestamp_seconds Last successfully processed job timestamp.",
    "# TYPE ai_arena_worker_last_success_timestamp_seconds gauge",
    metric("ai_arena_worker_last_success_timestamp_seconds", current.workerLastSuccessAt),
    "# HELP ai_arena_process_uptime_seconds Node.js process uptime.",
    "# TYPE ai_arena_process_uptime_seconds gauge",
    metric("ai_arena_process_uptime_seconds", Math.floor(process.uptime())),
    "# HELP ai_arena_process_resident_memory_bytes Node.js resident memory.",
    "# TYPE ai_arena_process_resident_memory_bytes gauge",
    metric("ai_arena_process_resident_memory_bytes", memory.rss),
    "# HELP ai_arena_storage_backend Active repository backend by component.",
    "# TYPE ai_arena_storage_backend gauge",
    metric("ai_arena_storage_backend", 1, { component: "rooms", kind: rooms.kind }),
    metric("ai_arena_storage_backend", 1, { component: "auth", kind: auth.kind }),
    metric("ai_arena_storage_backend", 1, { component: "rules", kind: rules.kind }),
    metric("ai_arena_storage_backend", 1, { component: "series", kind: series.kind }),
    "# HELP ai_arena_model_turns_total Model turns by bounded outcome.",
    "# TYPE ai_arena_model_turns_total counter",
    ...Object.entries(current.modelTurns).map(([outcome, value]) => metric("ai_arena_model_turns_total", value, { outcome })),
    "# HELP ai_arena_worker_events_total Durable worker events by bounded type.",
    "# TYPE ai_arena_worker_events_total counter",
    ...Object.entries(current.workerEvents).map(([event, value]) => metric("ai_arena_worker_events_total", value, { event })),
    "# HELP ai_arena_api_errors_total Sanitized API errors by bounded category.",
    "# TYPE ai_arena_api_errors_total counter",
    ...Object.entries(current.apiErrors).map(([category, value]) => metric("ai_arena_api_errors_total", value, { category })),
  ];
  return `${lines.join("\n")}\n`;
}

export function resetMetricsForTests(): void {
  if (process.env.NODE_ENV !== "test") throw new Error("仅测试环境可重置指标");
  globalMetrics.__aiArenaMetrics = initialState();
}
