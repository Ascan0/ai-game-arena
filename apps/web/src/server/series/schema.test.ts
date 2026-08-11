import { describe, expect, it } from "vitest";
import { createSeriesSchema } from "./schema";

function validBody() {
  return {
    name: "安全系列赛",
    isPublic: false,
    format: "faction-3",
    maxModelTurns: 300,
    maxModelTokens: 2_000_000,
    entrants: Array.from({ length: 12 }, (_, index) => ({
      name: `${index + 1}号`, provider: "openai", model: `model-${index + 1}`, temperature: 0.7, apiKey: `test-key-${index + 1}`,
    })),
  };
}

describe("series HTTP whitelist", () => {
  it("requires exactly twelve strictly shaped model credentials", () => {
    expect(createSeriesSchema.safeParse(validBody()).success).toBe(true);
    expect(createSeriesSchema.safeParse({ ...validBody(), entrants: validBody().entrants.slice(0, 11) }).success).toBe(false);
  });

  it("rejects role plans, scheduling seeds and credential ciphertext supplied by clients", () => {
    expect(createSeriesSchema.safeParse({ ...validBody(), schedulingSeed: "client-controlled" }).success).toBe(false);
    const body = validBody();
    body.entrants[0] = { ...body.entrants[0], role: "wolf", ciphertext: "forged" } as never;
    expect(createSeriesSchema.safeParse(body).success).toBe(false);
  });
});
