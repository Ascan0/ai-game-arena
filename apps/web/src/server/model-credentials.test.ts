import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { decryptApiKey, encryptApiKey } from "./model-credentials";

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
});
