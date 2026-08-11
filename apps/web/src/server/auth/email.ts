import "server-only";
import { appendFile, chmod, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

export interface AccountEmail {
  to: string;
  subject: string;
  text: string;
}

export interface AccountEmailDelivery {
  send(message: AccountEmail): Promise<void>;
}

function deliveryMode(): "resend" | "file" | "disabled" {
  const configured = process.env.EMAIL_DELIVERY_MODE?.trim().toLowerCase();
  if (configured === "resend" || configured === "file" || configured === "disabled") return configured;
  return process.env.NODE_ENV === "production" ? "disabled" : "file";
}

export function accountRegistrationEnabled(): boolean {
  return process.env.ACCOUNT_REGISTRATION_ENABLED !== "false";
}

export function emailDeliveryConfigured(): boolean {
  if (!accountRegistrationEnabled()) return true;
  if (process.env.NODE_ENV === "test") return true;
  const mode = deliveryMode();
  if (mode === "resend") {
    return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.includes("@"));
  }
  if (mode === "file") return process.env.NODE_ENV !== "production";
  return false;
}

export function assertAccountRegistrationReady(): void {
  if (!accountRegistrationEnabled()) throw new Error("账号注册暂未开放");
  if (!emailDeliveryConfigured()) throw new Error("账号邮件服务尚未配置");
}

class ResendDelivery implements AccountEmailDelivery {
  async send(message: AccountEmail): Promise<void> {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    const from = process.env.EMAIL_FROM?.trim();
    if (!apiKey || !from) throw new Error("账号邮件服务尚未配置");
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [message.to], subject: message.subject, text: message.text }),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`邮件服务返回 HTTP ${response.status}`);
  }
}

class FileDelivery implements AccountEmailDelivery {
  async send(message: AccountEmail): Promise<void> {
    if (process.env.NODE_ENV === "production") throw new Error("生产环境禁止文件邮件投递器");
    const path = resolve(process.env.EMAIL_OUTBOX_FILE || ".data/email-outbox.jsonl");
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await appendFile(path, `${JSON.stringify({ ...message, createdAt: new Date().toISOString() })}\n`, { encoding: "utf8", mode: 0o600 });
    await chmod(path, 0o600);
  }
}

const globalEmail = globalThis as typeof globalThis & { __aiArenaEmailDelivery?: AccountEmailDelivery };

export function getAccountEmailDelivery(): AccountEmailDelivery {
  if (globalEmail.__aiArenaEmailDelivery) return globalEmail.__aiArenaEmailDelivery;
  if (process.env.NODE_ENV === "test") return { send: async () => undefined };
  const mode = deliveryMode();
  if (mode === "resend") return new ResendDelivery();
  if (mode === "file") return new FileDelivery();
  return { send: async () => { throw new Error("账号邮件服务尚未配置"); } };
}

export function setAccountEmailDeliveryForTests(delivery: AccountEmailDelivery | undefined): void {
  if (process.env.NODE_ENV !== "test") throw new Error("仅测试环境可替换邮件投递器");
  globalEmail.__aiArenaEmailDelivery = delivery;
}
