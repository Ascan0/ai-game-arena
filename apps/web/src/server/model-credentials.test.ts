import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { decryptApiKey, decryptSeriesApiKey, encryptApiKey, encryptSeriesApiKey } from "./model-credentials";

describe("per-seat model credential encryption", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("MODEL_CREDENTIALS_KEY", "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY");
  });

  it("encrypts the key at rest and binds it to the room and seat", () => {
    const plain = "sk-test-secret-never-persisted";
    const encrypted = encryptApiKey(plain, "ROOM1234", 5);

    expect(JSON.stringify(encrypted)).not.toContain(plain);
    expect(decryptApiKey(encrypted, "ROOM1234", 5)).toBe(plain);
    expect(() => decryptApiKey(encrypted, "ROOM1234", 6)).toThrow();
    expect(() => decryptApiKey(encrypted, "OTHER", 5)).toThrow();
  });

  it("uses a separate series-and-entrant AAD namespace", () => {
    const plain = "series-secret-never-persisted";
    const encrypted = encryptSeriesApiKey(plain, "SER123456789ABC", "A03");
    expect(JSON.stringify(encrypted)).not.toContain(plain);
    expect(decryptSeriesApiKey(encrypted, "SER123456789ABC", "A03")).toBe(plain);
    expect(() => decryptSeriesApiKey(encrypted, "SER123456789ABC", "A04")).toThrow();
    expect(() => decryptApiKey(encrypted, "SER123456789ABC", 3)).toThrow();
  });
});
