import type { ProviderAdapter, ProviderResponse } from "./types";

async function checkedJson(response: Response): Promise<unknown> {
  if (!response.ok) {
    throw new Error(`模型服务返回 HTTP ${response.status}`);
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
    private readonly defaultBaseUrl?: string,
    private readonly jsonMode = false,
  ) {
    this.id = id;
  }

  async generate(input: {
    model: string;
    apiKey: string;
    baseUrl?: string;
    temperature?: number;
    system: string;
    prompt: string;
    signal?: AbortSignal;
  }): Promise<ProviderResponse> {
    const baseUrl = input.baseUrl ?? this.defaultBaseUrl;
    if (!baseUrl) throw new Error(`${this.id} 尚未配置 API 地址`);
    const timer = withTimeout(input.signal);
    try {
      const body: Record<string, unknown> = {
        model: input.model,
        temperature: input.temperature ?? 0.7,
        messages: [
          { role: "system", content: input.system },
          { role: "user", content: input.prompt },
        ],
      };
      if (this.jsonMode) body.response_format = { type: "json_object" };
      const data = (await checkedJson(
        await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${input.apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify(body),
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
  async generate(input: {
    model: string;
    apiKey: string;
    temperature?: number;
    system: string;
    prompt: string;
    signal?: AbortSignal;
  }): Promise<ProviderResponse> {
    const timer = withTimeout(input.signal);
    try {
      const data = (await checkedJson(
        await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "x-api-key": input.apiKey,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: input.model,
            max_tokens: 900,
            temperature: input.temperature ?? 0.7,
            system: input.system,
            messages: [{ role: "user", content: input.prompt }],
          }),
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
  async generate(input: {
    model: string;
    apiKey: string;
    temperature?: number;
    system: string;
    prompt: string;
    signal?: AbortSignal;
  }): Promise<ProviderResponse> {
    const timer = withTimeout(input.signal);
    try {
      const data = (await checkedJson(
        await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(input.model)}:generateContent?key=${encodeURIComponent(input.apiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: input.system }] },
              contents: [{ role: "user", parts: [{ text: input.prompt }] }],
              generationConfig: { temperature: input.temperature ?? 0.7, responseMimeType: "application/json" },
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
