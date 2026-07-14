import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAICompatibleAdapter } from "./adapters";

describe("model provider adapter", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses the seat key only as an authorization header and never places it in the prompt body", async () => {
    const apiKey = "sk-seat-specific-secret";
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${apiKey}`);
      expect(String(init?.body)).not.toContain(apiKey);
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"type":"speak","text":"hello"}' } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const adapter = new OpenAICompatibleAdapter("openai", "https://api.openai.com/v1", true);
    const response = await adapter.generate({
      model: "test-model",
      apiKey,
      system: "system",
      prompt: "visible game state",
    });

    expect(response.text).toContain("speak");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("does not expose provider response bodies through errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("upstream-secret-detail", { status: 401 })));
    const adapter = new OpenAICompatibleAdapter("openai", "https://api.openai.com/v1", true);

    await expect(adapter.generate({ model: "test", apiKey: "secret", system: "s", prompt: "p" }))
      .rejects.toThrow("模型服务返回 HTTP 401");
  });
});
