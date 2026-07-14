import type { ModelProfile } from "@ai-arena/game-core";
import { AnthropicAdapter, GeminiAdapter, OpenAICompatibleAdapter } from "./adapters";
import { buildTurnPrompt, parseModelAction, SYSTEM_PROMPT } from "./prompt";
import type { ModelGateway, ModelTurnInput, ModelTurnResult, ProviderAdapter } from "./types";

export class DefaultModelGateway implements ModelGateway {
  private readonly adapters: Map<string, ProviderAdapter>;

  constructor(adapters: ProviderAdapter[]) {
    this.adapters = new Map(adapters.map((adapter) => [adapter.id, adapter]));
  }

  isConfigured(profile: ModelProfile): boolean {
    return this.adapters.get(profile.provider)?.isConfigured() ?? false;
  }

  async completeTurn(input: ModelTurnInput): Promise<ModelTurnResult> {
    const adapter = this.adapters.get(input.profile.provider);
    if (!adapter) throw new Error(`不支持模型提供商：${input.profile.provider}`);
    const startedAt = performance.now();
    const response = await adapter.generate(
      input.profile.model,
      SYSTEM_PROMPT,
      buildTurnPrompt(input.view, input.request, input.seatName),
      input.signal,
    );
    return {
      action: parseModelAction(response.text, input.request),
      rawText: response.text,
      provider: input.profile.provider,
      model: input.profile.model,
      latencyMs: Math.round(performance.now() - startedAt),
      usage: response.usage,
    };
  }
}

export function createModelGateway(
  env: Record<string, string | undefined> = process.env,
): DefaultModelGateway {
  return new DefaultModelGateway([
    new OpenAICompatibleAdapter("openai", env.OPENAI_API_KEY, env.OPENAI_BASE_URL ?? "https://api.openai.com/v1"),
    new AnthropicAdapter(env.ANTHROPIC_API_KEY),
    new GeminiAdapter(env.GEMINI_API_KEY),
    new OpenAICompatibleAdapter(
      "compatible",
      env.COMPATIBLE_API_KEY,
      env.COMPATIBLE_BASE_URL ?? "https://api.openai.com/v1",
    ),
  ]);
}
