import { afterEach, describe, expect, it, vi } from "vitest";
import { checkedJson, MAX_PROVIDER_RESPONSE_BYTES, OpenAICompatibleAdapter } from "./adapters";

describe("model provider adapter", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses the seat key only as an authorization header and never places it in the prompt body", async () => {
    const apiKey = "sk-seat-specific-secret";
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${apiKey}`);
      expect(String(init?.body)).not.toContain(apiKey);
      expect(JSON.parse(String(init?.body))).toMatchObject({ max_completion_tokens: 256 });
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
      maxOutputTokens: 256,
    });

    expect(response.text).toContain("speak");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("does not expose provider response bodies through errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("upstream-secret-detail", { status: 401 })));
    const adapter = new OpenAICompatibleAdapter("openai", "https://api.openai.com/v1", true);

    await expect(adapter.generate({ model: "test", apiKey: "secret", system: "s", prompt: "p", maxOutputTokens: 256 }))
      .rejects.toThrow("模型服务返回 HTTP 401");
  });

  it("rejects provider bodies above the byte limit before JSON parsing", async () => {
    const response = new Response("{}", { headers: { "Content-Length": String(MAX_PROVIDER_RESPONSE_BYTES + 1) } });
    await expect(checkedJson(response)).rejects.toThrow("模型服务响应超过大小上限");
  });

  it("disables redirects on provider requests", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.redirect).toBe("error");
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"type":"speak","text":"ok"}' } }] }));
    });
    vi.stubGlobal("fetch", fetchMock);
    await new OpenAICompatibleAdapter("openai", "https://api.openai.com/v1", true).generate({
      model: "test", apiKey: "secret", system: "s", prompt: "p", maxOutputTokens: 64,
    });
  });
});
