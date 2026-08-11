import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createMemoryAuthRepository, setAuthRepositoryForTests } from "../auth/repository";
import { createMemoryRoomRepository, setRoomRepositoryForTests } from "../rooms/repository";
import { createMemoryRulePackageRepository, setRulePackageRepositoryForTests } from "../rules/repository";
import { createMemorySeriesRepository, setSeriesRepositoryForTests } from "../series/repository";
import { collectReadiness } from "./health";
import { resetQueryCacheForTests } from "./cache";
import {
  authorizeMetricsRequest,
  observeModelTurn,
  observeApiError,
  observeWorkerEvent,
  renderPrometheusMetrics,
  resetMetricsForTests,
} from "./metrics";
import { GET as healthRoute } from "../../app/api/health/route";
import { GET as readyRoute } from "../../app/api/ready/route";
import { GET as metricsRoute } from "../../app/api/ops/metrics/route";

const metricsToken = "ops-metrics-token-with-at-least-thirty-two-characters";

describe("operations health and metrics", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("ROOM_STORAGE_FILE", "");
    vi.stubEnv("MODEL_CREDENTIALS_KEY", "");
    vi.stubEnv("OPS_METRICS_TOKEN", metricsToken);
    vi.stubEnv("APP_ORIGIN", "");
    setAuthRepositoryForTests(createMemoryAuthRepository());
    setRoomRepositoryForTests(createMemoryRoomRepository());
    setRulePackageRepositoryForTests(createMemoryRulePackageRepository());
    setSeriesRepositoryForTests(createMemorySeriesRepository());
    resetMetricsForTests();
    resetQueryCacheForTests();
  });

  afterEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    setAuthRepositoryForTests(undefined);
    setRoomRepositoryForTests(undefined);
    setRulePackageRepositoryForTests(undefined);
    setSeriesRepositoryForTests(undefined);
    vi.unstubAllEnvs();
  });

  it("checks every repository without exposing component details in the public snapshot contract", async () => {
    const snapshot = await collectReadiness(100);
    expect(snapshot).toMatchObject({
      ready: true,
      checks: { configuration: true, rooms: true, auth: true, rules: true, series: true },
    });
    expect(snapshot.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("fails production readiness when durable storage or the credential key is missing", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const snapshot = await collectReadiness(100);
    expect(snapshot.ready).toBe(false);
    expect(snapshot.checks.configuration).toBe(false);
  });

  it("allows an explicit insecure-cookie override only for local production smoke tests", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ROOM_STORAGE_FILE", "/tmp/arena-state.json");
    vi.stubEnv("MODEL_CREDENTIALS_KEY", "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY");
    vi.stubEnv("APP_ORIGIN", "http://localhost:3000");
    vi.stubEnv("SESSION_COOKIE_SECURE", "false");
    vi.stubEnv("ACCOUNT_REGISTRATION_ENABLED", "false");
    expect((await collectReadiness(100)).checks.configuration).toBe(true);
    vi.stubEnv("APP_ORIGIN", "http://arena.example");
    expect((await collectReadiness(100)).checks.configuration).toBe(false);
  });

  it("keeps public probes generic and protects detailed metrics", async () => {
    const healthResponse = await healthRoute();
    const healthBody = await healthResponse.json();
    expect(healthResponse.status).toBe(200);
    expect(healthBody).toMatchObject({ ok: true, service: "ai-game-arena" });
    expect(healthBody).not.toHaveProperty("storage");
    expect(healthBody).not.toHaveProperty("queuedModelTurns");

    const readyResponse = await readyRoute(new Request("https://arena.example/api/ready", {
      headers: { "x-forwarded-for": "198.51.100.20" },
    }));
    expect(readyResponse.status).toBe(200);
    expect(await readyResponse.json()).toEqual(expect.objectContaining({ ok: true, service: "ai-game-arena" }));

    const unauthorized = await metricsRoute(new Request("https://arena.example/api/ops/metrics"));
    expect(unauthorized.status).toBe(401);
    const authorized = await metricsRoute(new Request("https://arena.example/api/ops/metrics", {
      headers: { authorization: `Bearer ${metricsToken}` },
    }));
    expect(authorized.status).toBe(200);
    expect(await authorized.text()).not.toContain(metricsToken);
  });

  it("rejects malformed optional operational settings", async () => {
    vi.stubEnv("OPS_METRICS_TOKEN", "too-short");
    expect((await collectReadiness(100)).checks.configuration).toBe(false);
    vi.stubEnv("OPS_METRICS_TOKEN", "");
    vi.stubEnv("APP_ORIGIN", "not-a-url");
    expect((await collectReadiness(100)).checks.configuration).toBe(false);
  });

  it("uses a long bearer token and exports only bounded labels", async () => {
    const accepted = new Request("https://arena.example/api/ops/metrics", {
      headers: { authorization: `Bearer ${metricsToken}` },
    });
    const rejected = new Request("https://arena.example/api/ops/metrics", {
      headers: { authorization: "Bearer wrong-token-that-is-still-long-enough-to-compare" },
    });
    expect(authorizeMetricsRequest(accepted)).toBe(true);
    expect(authorizeMetricsRequest(rejected)).toBe(false);
    observeModelTurn("success");
    observeModelTurn("provider_error");
    observeWorkerEvent("job_claimed", 2);
    observeApiError("validation");
    const output = await renderPrometheusMetrics();
    expect(output).toContain('ai_arena_model_turns_total{outcome="success"} 1');
    expect(output).toContain('ai_arena_model_turns_total{outcome="provider_error"} 1');
    expect(output).toContain('ai_arena_worker_events_total{event="job_claimed"} 2');
    expect(output).toContain('ai_arena_api_errors_total{category="validation"} 1');
    expect(output).toContain('ai_arena_storage_backend{component="rooms",kind="memory"} 1');
    expect(output).not.toContain(metricsToken);
  });
});
