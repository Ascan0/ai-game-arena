import "server-only";
import { isModelProvider, type ModelProviderId } from "../lib/model-providers";

function compatibleHosts(): Set<string> {
  return new Set(
    (process.env.MODEL_COMPATIBLE_ALLOWED_HOSTS ?? "")
      .split(",")
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function validateProviderConfig(provider: string, baseUrl?: string): {
  provider: ModelProviderId;
  baseUrl?: string;
} {
  if (!isModelProvider(provider)) throw new Error("不支持的模型提供商");
  if (provider !== "compatible") return { provider };
  if (!baseUrl) throw new Error("OpenAI 兼容接口必须填写 API 地址");
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error("模型 API 地址格式不正确");
  }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) {
    throw new Error("模型 API 地址必须是无凭据的 HTTPS 443 地址");
  }
  const allowed = compatibleHosts();
  if (!allowed.has(url.hostname.toLowerCase())) {
    throw new Error("该兼容接口域名尚未被服务器管理员加入允许列表");
  }
  url.hash = "";
  url.search = "";
  return { provider, baseUrl: url.toString().replace(/\/$/, "") };
}
