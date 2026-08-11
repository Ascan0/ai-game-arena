import { AnthropicAdapter, GeminiAdapter, OpenAICompatibleAdapter } from "./adapters";
import { buildSystemPrompt, buildTurnPrompt, parseModelTurnOutput } from "./prompt";
import type { ModelGateway, ModelTurnInput, ModelTurnResult, ProviderAdapter } from "./types";

export interface ModelTurnBudgetEstimate {
  inputTokenUpperBound: number;
  outputTokenUpperBound: number;
  totalTokenUpperBound: number;
}

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/**
 * A deliberately conservative reservation. Each BPE token covers at least one
 * input byte, and the fixed allowance covers provider chat-message framing
 * plus the bounded repair reason appended on the second attempt.
 */
export function estimateModelTurnBudget(input: Pick<ModelTurnInput, "view" | "request" | "seatName" | "strategy" | "memory" | "maxOutputTokens">): ModelTurnBudgetEstimate {
  const system = buildSystemPrompt(input.view, input.request.seatId);
  const prompt = buildTurnPrompt(input.view, input.request, input.seatName, input.strategy, input.memory);
  const firstInput = utf8Bytes(system) + utf8Bytes(prompt) + 2_048;
  const repairInput = firstInput + 512;
  const inputTokenUpperBound = firstInput + repairInput;
  const outputTokenUpperBound = input.maxOutputTokens * 2;
  return { inputTokenUpperBound, outputTokenUpperBound, totalTokenUpperBound: inputTokenUpperBound + outputTokenUpperBound };
}

export class DefaultModelGateway implements ModelGateway {
  private readonly adapters: Map<string, ProviderAdapter>;

  constructor(adapters: ProviderAdapter[]) {
    this.adapters = new Map(adapters.map((adapter) => [adapter.id, adapter]));
  }

  async completeTurn(input: ModelTurnInput): Promise<ModelTurnResult> {
    const adapter = this.adapters.get(input.profile.provider);
    if (!adapter) throw new Error(`不支持模型提供商：${input.profile.provider}`);
    const startedAt = performance.now();
    const system = buildSystemPrompt(input.view, input.request.seatId);
    const prompt = buildTurnPrompt(input.view, input.request, input.seatName, input.strategy, input.memory);
    let response = await adapter.generate({
      model: input.profile.model,
      apiKey: input.credentials.apiKey,
      baseUrl: input.credentials.baseUrl,
      temperature: input.profile.temperature,
      maxOutputTokens: input.maxOutputTokens,
      system,
      prompt,
      signal: input.signal,
    });
    let output;
    try {
      output = parseModelTurnOutput(response.text, input.request);
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 160) : "输出无法解析";
      const repaired = await adapter.generate({
        model: input.profile.model,
        apiKey: input.credentials.apiKey,
        baseUrl: input.credentials.baseUrl,
        temperature: 0,
        maxOutputTokens: input.maxOutputTokens,
        system,
        prompt: `${prompt}\n\n上一次输出未通过裁判校验：${reason}。请重新返回唯一、合法的 JSON 对象。`,
        signal: input.signal,
      });
      response = {
        text: repaired.text,
        usage: {
          inputTokens: (response.usage?.inputTokens ?? 0) + (repaired.usage?.inputTokens ?? 0) || undefined,
          outputTokens: (response.usage?.outputTokens ?? 0) + (repaired.usage?.outputTokens ?? 0) || undefined,
        },
      };
      output = parseModelTurnOutput(response.text, input.request);
    }
    return {
      action: output.action,
      memory: output.memory,
      rawText: response.text,
      provider: input.profile.provider,
      model: input.profile.model,
      latencyMs: Math.round(performance.now() - startedAt),
      usage: response.usage,
    };
  }
}

export function createModelGateway(): DefaultModelGateway {
  return new DefaultModelGateway([
    new OpenAICompatibleAdapter("openai", "https://api.openai.com/v1", true),
    new AnthropicAdapter(),
    new GeminiAdapter(),
    new OpenAICompatibleAdapter("deepseek", "https://api.deepseek.com/v1"),
    new OpenAICompatibleAdapter("qwen", "https://dashscope.aliyuncs.com/compatible-mode/v1"),
    new OpenAICompatibleAdapter("moonshot", "https://api.moonshot.cn/v1"),
    new OpenAICompatibleAdapter("zhipu", "https://open.bigmodel.cn/api/paas/v4"),
    new OpenAICompatibleAdapter("compatible"),
  ]);
}
