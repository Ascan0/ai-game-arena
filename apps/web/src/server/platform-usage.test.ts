import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  cancelPlatformUsage,
  getPlatformUsage,
  PlatformUsageLimitError,
  reservePlatformUsage,
  resetPlatformUsageForTests,
  settlePlatformUsage,
} from "./platform-usage";

describe("platform daily usage ledger", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("PLATFORM_LLM_MAX_TURNS_PER_USER_DAY", "2");
    vi.stubEnv("PLATFORM_LLM_MAX_TOKENS_PER_USER_DAY", "1000");
    resetPlatformUsageForTests();
  });

  afterEach(() => vi.unstubAllEnvs());

  it("keeps the conservative reservation as the minimum charge and releases cancelled work", async () => {
    await reservePlatformUsage("reservation-a", "user-1", 400);
    await reservePlatformUsage("reservation-b", "user-1", 500);
    await expect(reservePlatformUsage("reservation-c", "user-1", 101)).rejects.toThrow(PlatformUsageLimitError);
    await settlePlatformUsage("reservation-a", 100);
    await cancelPlatformUsage("reservation-b");
    await expect(getPlatformUsage("user-1")).resolves.toMatchObject({ turnsStarted: 1, reservedTokens: 0, chargedTokens: 400 });
    await expect(reservePlatformUsage("reservation-c", "user-1", 900)).rejects.toThrow(PlatformUsageLimitError);
  });

  it("is idempotent for repeated reservation and settlement delivery", async () => {
    await reservePlatformUsage("reservation-idempotent", "user-2", 250);
    await reservePlatformUsage("reservation-idempotent", "user-2", 250);
    await settlePlatformUsage("reservation-idempotent", 75);
    await settlePlatformUsage("reservation-idempotent", 75);
    await expect(getPlatformUsage("user-2")).resolves.toMatchObject({ turnsStarted: 1, reservedTokens: 0, chargedTokens: 250 });
  });
});
