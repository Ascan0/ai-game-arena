import "server-only";
import { emailDeliveryConfigured } from "../auth/email";
import { getAuthRepository } from "../auth/repository";
import { getRoomRepository } from "../rooms/repository";
import { getRulePackageRepository } from "../rules/repository";
import { getSeriesRepository } from "../series/repository";
import { cachedQuery } from "./cache";

export interface ReadinessSnapshot {
  ready: boolean;
  checkedAt: string;
  latencyMs: number;
  checks: Record<"configuration" | "rooms" | "auth" | "rules" | "series", boolean>;
}

function validCredentialKey(): boolean {
  const value = process.env.MODEL_CREDENTIALS_KEY;
  if (process.env.NODE_ENV !== "production") return true;
  if (!value) return false;
  try {
    return Buffer.from(value, "base64url").length === 32;
  } catch {
    return false;
  }
}

function validStorageConfiguration(): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  return Boolean(process.env.DATABASE_URL || process.env.ROOM_STORAGE_FILE);
}

function validOperationalConfiguration(): boolean {
  const token = process.env.OPS_METRICS_TOKEN;
  if (token && (token.length < 32 || /[\r\n]/.test(token))) return false;
  const origin = process.env.APP_ORIGIN;
  if (!origin) return process.env.NODE_ENV !== "production";
  try {
    const parsed = new URL(origin);
    if (parsed.origin !== origin.replace(/\/$/, "")) return false;
    if (process.env.NODE_ENV !== "production") return parsed.protocol === "http:" || parsed.protocol === "https:";
    if (parsed.protocol === "https:") return true;
    const localHttpOverride = process.env.SESSION_COOKIE_SECURE === "false"
      && parsed.protocol === "http:"
      && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
    return localHttpOverride;
  } catch {
    return false;
  }
}

async function bounded(check: () => Promise<void>, timeoutMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      check(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("readiness timeout")), timeoutMs);
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function collectReadiness(timeoutMs = 5_000): Promise<ReadinessSnapshot> {
  const startedAt = performance.now();
  const rooms = getRoomRepository();
  const auth = getAuthRepository();
  const rules = getRulePackageRepository();
  const series = getSeriesRepository();
  const configuration = validCredentialKey() && validStorageConfiguration() && validOperationalConfiguration() && emailDeliveryConfigured();
  const [roomsReady, authReady, rulesReady, seriesReady] = await Promise.all([
    bounded(() => rooms.healthCheck(), timeoutMs),
    bounded(() => auth.healthCheck(), timeoutMs),
    bounded(() => rules.healthCheck(), timeoutMs),
    bounded(() => series.healthCheck(), timeoutMs),
  ]);
  const checks = { configuration, rooms: roomsReady, auth: authReady, rules: rulesReady, series: seriesReady };
  return {
    ready: Object.values(checks).every(Boolean),
    checkedAt: new Date().toISOString(),
    latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
    checks,
  };
}

export function collectCachedReadiness(timeoutMs = 5_000): Promise<ReadinessSnapshot> {
  return cachedQuery("readiness", 5_000, () => collectReadiness(timeoutMs));
}
