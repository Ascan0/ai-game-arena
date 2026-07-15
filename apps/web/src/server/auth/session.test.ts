import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createFileAuthRepository, createMemoryAuthRepository, setAuthRepositoryForTests } from "./repository";
import { applySessionCookie, ensureGuestSession, getOptionalSession } from "./session";
import { assertRateLimit, assertSameOriginMutation, RateLimitError } from "../security";

describe("opaque guest sessions", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("SESSION_COOKIE_SECURE", "false");
    setAuthRepositoryForTests(createMemoryAuthRepository());
  });

  afterEach(() => vi.unstubAllEnvs());

  it("sets an HttpOnly cookie and resolves the same server-side identity", async () => {
    const ensured = await ensureGuestSession(new Request("http://localhost/api/rooms"));
    expect(ensured.newToken).toBeTruthy();
    const response = applySessionCookie(NextResponse.json({ ok: true }), ensured.newToken);
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("ai_arena_session=");
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");

    const cookie = setCookie.split(";", 1)[0];
    const restored = await getOptionalSession(new Request("http://localhost/api/rooms", { headers: { cookie } }));
    expect(restored?.userId).toBe(ensured.auth.userId);
  });

  it("stores only a session hash in the atomic file repository", async () => {
    const directory = await mkdtemp(join(tmpdir(), "ai-arena-auth-"));
    const path = join(directory, "auth.json");
    try {
      setAuthRepositoryForTests(createFileAuthRepository(path));
      const ensured = await ensureGuestSession(new Request("http://localhost/api/rooms"));
      const raw = await readFile(path, "utf8");
      expect(raw).not.toContain(ensured.newToken!);
      expect(raw).toContain(ensured.auth.userId);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("mutation request defenses", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("requires the custom action header and an exact same origin", () => {
    vi.stubEnv("NODE_ENV", "production");
    const valid = new Request("https://arena.example/api/rooms", {
      method: "POST",
      headers: { origin: "https://arena.example", "x-ai-arena-action": "1" },
    });
    expect(() => assertSameOriginMutation(valid)).not.toThrow();
    const crossSite = new Request("https://arena.example/api/rooms", {
      method: "POST",
      headers: { origin: "https://evil.example", "x-ai-arena-action": "1" },
    });
    expect(() => assertSameOriginMutation(crossSite)).toThrow("请求来源校验失败");
  });

  it("allows loopback host aliases only outside production", () => {
    vi.stubEnv("NODE_ENV", "development");
    const localAlias = new Request("http://localhost:3100/api/auth/register", {
      method: "POST",
      headers: { origin: "http://127.0.0.1:3100", "x-ai-arena-action": "1" },
    });
    expect(() => assertSameOriginMutation(localAlias)).not.toThrow();
    vi.stubEnv("NODE_ENV", "production");
    expect(() => assertSameOriginMutation(localAlias)).toThrow("请求来源校验失败");
  });

  it("limits repeated actions per server-side actor", () => {
    const scope = `test-${crypto.randomUUID()}`;
    assertRateLimit(scope, "actor", 2, 60_000);
    assertRateLimit(scope, "actor", 2, 60_000);
    expect(() => assertRateLimit(scope, "actor", 2, 60_000)).toThrow(RateLimitError);
  });
});
