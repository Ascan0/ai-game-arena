export const MODEL_PROVIDERS = [
  { id: "openai", label: "OpenAI", defaultModel: "gpt-4.1-mini" },
  { id: "anthropic", label: "Anthropic", defaultModel: "claude-sonnet-4-5" },
  { id: "gemini", label: "Google Gemini", defaultModel: "gemini-2.5-flash" },
  { id: "deepseek", label: "DeepSeek", defaultModel: "deepseek-chat" },
  { id: "qwen", label: "通义千问（DashScope）", defaultModel: "qwen-plus" },
  { id: "moonshot", label: "Moonshot / Kimi", defaultModel: "moonshot-v1-8k" },
  { id: "zhipu", label: "智谱 GLM", defaultModel: "glm-4-flash" },
  { id: "compatible", label: "OpenAI 兼容接口", defaultModel: "" },
] as const;

export type ModelProviderId = (typeof MODEL_PROVIDERS)[number]["id"];

export function isModelProvider(value: string): value is ModelProviderId {
  return MODEL_PROVIDERS.some((provider) => provider.id === value);
}
