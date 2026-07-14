import type { ProviderAdapter, ProviderResponse } from "./types";

async function checkedJson(response: Response): Promise<unknown> {
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`模型服务返回 ${response.status}：${body.slice(0, 300)}`);
  }
  return response.json();
}

function withTimeout(signal?: AbortSignal): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("模型请求超时")), 45_000);
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  return {
    signal: controller.signal,
    clear: () => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
    },
  };
}

export class OpenAICompatibleAdapter implements ProviderAdapter {
  readonly id: string;
  constructor(
    id: string,
    private readonly apiKey: string | undefined,
    private readonly baseUrl: string,
  ) {
    this.id = id;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  async generate(model: string, system: string, prompt: string, signal?: AbortSignal): Promise<ProviderResponse> {
    if (!this.apiKey) throw new Error(`${this.id} 尚未配置 API Key`);
    const timer = withTimeout(signal);
    try {
      const data = (await checkedJson(
        await fetch(`${this.baseUrl.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            temperature: 0.7,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: system },
              { role: "user", content: prompt },
            ],
          }),
          signal: timer.signal,
        }),
      )) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const text = data.choices?.[0]?.message?.content;
      if (!text) throw new Error("模型响应缺少文本内容");
      return {
        text,
        usage: { inputTokens: data.usage?.prompt_tokens, outputTokens: data.usage?.completion_tokens },
      };
    } finally {
      timer.clear();
    }
  }
}

export class AnthropicAdapter implements ProviderAdapter {
  readonly id = "anthropic";
  constructor(private readonly apiKey: string | undefined) {}
  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }
  async generate(model: string, system: string, prompt: string, signal?: AbortSignal): Promise<ProviderResponse> {
    if (!this.apiKey) throw new Error("Anthropic 尚未配置 API Key");
    const timer = withTimeout(signal);
    try {
      const data = (await checkedJson(
        await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "x-api-key": this.apiKey,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ model, max_tokens: 700, system, messages: [{ role: "user", content: prompt }] }),
          signal: timer.signal,
        }),
      )) as {
        content?: Array<{ type: string; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const text = data.content?.find((item) => item.type === "text")?.text;
      if (!text) throw new Error("Anthropic 响应缺少文本内容");
      return { text, usage: { inputTokens: data.usage?.input_tokens, outputTokens: data.usage?.output_tokens } };
    } finally {
      timer.clear();
    }
  }
}

export class GeminiAdapter implements ProviderAdapter {
  readonly id = "gemini";
  constructor(private readonly apiKey: string | undefined) {}
  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }
  async generate(model: string, system: string, prompt: string, signal?: AbortSignal): Promise<ProviderResponse> {
    if (!this.apiKey) throw new Error("Gemini 尚未配置 API Key");
    const timer = withTimeout(signal);
    try {
      const data = (await checkedJson(
        await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: system }] },
              contents: [{ role: "user", parts: [{ text: prompt }] }],
              generationConfig: { temperature: 0.7, responseMimeType: "application/json" },
            }),
            signal: timer.signal,
          },
        ),
      )) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      const text = data.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("");
      if (!text) throw new Error("Gemini 响应缺少文本内容");
      return {
        text,
        usage: {
          inputTokens: data.usageMetadata?.promptTokenCount,
          outputTokens: data.usageMetadata?.candidatesTokenCount,
        },
      };
    } finally {
      timer.clear();
    }
  }
}
