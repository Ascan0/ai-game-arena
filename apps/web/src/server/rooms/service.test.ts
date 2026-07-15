import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { clearModelSeat, configureModelSeat, createRoom, getRoomView } from "./service";

describe("room model credential boundary", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("MODEL_CREDENTIALS_KEY", "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY");
    vi.stubEnv("DATABASE_URL", "");
  });

  it("returns configuration status to the host without returning plaintext or ciphertext credentials", async () => {
    const created = await createRoom({
      name: "credential-response-test",
      hostName: "host",
      humanCount: 1,
      llmCount: 11,
      isPublic: false,
    });
    const apiKey = "sk-test-response-boundary";
    await configureModelSeat(created.roomId, created.hostToken, 2, {
      provider: "openai",
      model: "test-model",
      apiKey,
      temperature: 0.5,
    });

    const response = await getRoomView(created.roomId, created.seatToken, created.hostToken);
    const serialized = JSON.stringify(response);
    expect(response.modelConfigurations.find((item) => item.seatId === 2)?.configured).toBe(true);
    expect(serialized).not.toContain(apiKey);
    expect(serialized).not.toContain("ciphertext");
    expect(serialized).not.toContain("authTag");

    await clearModelSeat(created.roomId, created.hostToken, 2);
    const cleared = await getRoomView(created.roomId, created.seatToken, created.hostToken);
    expect(cleared.modelConfigurations.find((item) => item.seatId === 2)?.configured).toBe(false);
  });
});
