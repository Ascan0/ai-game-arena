import "server-only";
import { validateProviderConfig } from "./model-config";
import { platformUsageLimits } from "./platform-usage";

export interface PlatformModelPublicConfig {
  available: boolean;
  label: string;
  provider?: string;
  model?: string;
  maxTurnsPerRoom: number;
  maxTokensPerRoom: number;
  maxTurnsPerUserDay: number;
  maxTokensPerUserDay: number;
  billingNotice: string;
  billingMode: "sponsored";
}

export interface PlatformModelConfig extends PlatformModelPublicConfig {
  available: true;
  provider: string;
  model: string;
  baseUrl?: string;
  apiKey: string;
}

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function getPlatformModelConfig(): PlatformModelConfig | null {
  const apiKey = process.env.PLATFORM_LLM_API_KEY?.trim();
  const provider = process.env.PLATFORM_LLM_PROVIDER?.trim();
  const model = process.env.PLATFORM_LLM_MODEL?.trim();
  if (!apiKey || !provider || !model) return null;
  if (process.env.NODE_ENV === "production" && process.env.PLATFORM_LLM_BILLING_MODE !== "sponsored") return null;
  let endpoint: ReturnType<typeof validateProviderConfig>;
  try {
    endpoint = validateProviderConfig(provider, process.env.PLATFORM_LLM_BASE_URL?.trim() || undefined);
  } catch {
    return null;
  }
  return {
    available: true,
    label: process.env.PLATFORM_LLM_LABEL?.trim() || "平台托管模型",
    provider: endpoint.provider,
    model,
    baseUrl: endpoint.baseUrl,
    apiKey,
    maxTurnsPerRoom: positiveInteger(process.env.PLATFORM_LLM_MAX_TURNS_PER_ROOM, 100),
    maxTokensPerRoom: positiveInteger(process.env.PLATFORM_LLM_MAX_TOKENS_PER_ROOM, 500_000),
    ...platformUsageLimits(),
    billingNotice: process.env.PLATFORM_LLM_BILLING_NOTICE?.trim().slice(0, 240) || "平台赞助测试额度，不向用户收取费用；额度耗尽后不会继续调用。",
    billingMode: "sponsored",
  };
}

export function getPlatformModelPublicConfig(): PlatformModelPublicConfig {
  const configured = getPlatformModelConfig();
  if (configured) {
    return {
      available: true,
      label: configured.label,
      provider: configured.provider,
      model: configured.model,
      maxTurnsPerRoom: configured.maxTurnsPerRoom,
      maxTokensPerRoom: configured.maxTokensPerRoom,
      maxTurnsPerUserDay: configured.maxTurnsPerUserDay,
      maxTokensPerUserDay: configured.maxTokensPerUserDay,
      billingNotice: configured.billingNotice,
      billingMode: configured.billingMode,
    };
  }
  return {
    available: false,
    label: process.env.PLATFORM_LLM_LABEL?.trim() || "平台托管模型",
    maxTurnsPerRoom: positiveInteger(process.env.PLATFORM_LLM_MAX_TURNS_PER_ROOM, 100),
    maxTokensPerRoom: positiveInteger(process.env.PLATFORM_LLM_MAX_TOKENS_PER_ROOM, 500_000),
    ...platformUsageLimits(),
    billingNotice: process.env.PLATFORM_LLM_BILLING_NOTICE?.trim().slice(0, 240) || "平台赞助测试额度，不向用户收取费用；额度耗尽后不会继续调用。",
    billingMode: "sponsored",
  };
}

export function requirePlatformModelConfig(): PlatformModelConfig {
  const configured = getPlatformModelConfig();
  if (!configured) throw new Error("平台模型服务尚未配置或暂不可用");
  return configured;
}
