import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { validateProviderConfig } from "./model-config";

describe("model endpoint allowlist", () => {
  beforeEach(() => vi.stubEnv("MODEL_COMPATIBLE_ALLOWED_HOSTS", "models.example.com"));

  it("allows only an explicitly listed HTTPS 443 compatible endpoint", () => {
    expect(validateProviderConfig("compatible", "https://models.example.com/v1").baseUrl)
      .toBe("https://models.example.com/v1");
    expect(() => validateProviderConfig("compatible", "http://models.example.com/v1")).toThrow(/HTTPS/);
    expect(() => validateProviderConfig("compatible", "https://127.0.0.1/v1")).toThrow(/允许列表/);
    expect(() => validateProviderConfig("compatible", "https://evil.example/v1")).toThrow(/允许列表/);
  });
});
