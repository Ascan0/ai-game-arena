import "server-only";
import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { assertRateLimit } from "../security";
import { getAuthRepository } from "./repository";
import {
  createAccountSession,
  upgradeGuestSession,
  type AuthContext,
  type EnsuredSession,
} from "./session";
import type { AuthUser, UserSession } from "./types";

const SCRYPT_N = 32_768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_MAX_MEMORY = 64 * 1024 * 1024;

const emailSchema = z.string().trim().toLowerCase().max(254).email("请输入有效的邮箱地址");
const passwordSchema = z.string().min(10, "密码至少需要 10 个字符").max(128, "密码最多 128 个字符");
const displayNameSchema = z.string().trim().min(2, "昵称至少需要 2 个字符").max(30, "昵称最多 30 个字符")
  .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), "昵称包含非法字符");

export const registerAccountSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema,
}).strict();

export const loginAccountSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
}).strict();

export interface AccountSessionView {
  id: string;
  device: string;
  current: boolean;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

function rateKey(email: string): string {
  return createHash("sha256").update(email).digest("hex");
}

async function derivePassword(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, SCRYPT_KEY_LENGTH, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
      maxmem: SCRYPT_MAX_MEMORY,
    }, (error, derived) => error ? reject(error) : resolve(derived));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const validated = passwordSchema.parse(password);
  const salt = randomBytes(16);
  const derived = await derivePassword(validated, salt);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

export async function verifyPassword(password: string, encoded?: string): Promise<boolean> {
  const parts = encoded?.split("$") ?? [];
  const wellFormed = parts.length === 6 && parts[0] === "scrypt";
  const n = wellFormed ? Number(parts[1]) : SCRYPT_N;
  const r = wellFormed ? Number(parts[2]) : SCRYPT_R;
  const p = wellFormed ? Number(parts[3]) : SCRYPT_P;
  const acceptedParameters = n === SCRYPT_N && r === SCRYPT_R && p === SCRYPT_P;
  const salt = wellFormed && acceptedParameters ? Buffer.from(parts[4], "base64url") : Buffer.alloc(16, 0x5a);
  const expected = wellFormed && acceptedParameters ? Buffer.from(parts[5], "base64url") : Buffer.alloc(SCRYPT_KEY_LENGTH);
  const actual = await derivePassword(password.slice(0, 128), salt.length === 16 ? salt : Buffer.alloc(16, 0x5a));
  return wellFormed && acceptedParameters && expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function registerAccount(
  request: Request,
  current: EnsuredSession,
  input: unknown,
): Promise<EnsuredSession> {
  const parsed = registerAccountSchema.parse(input);
  if (current.auth.kind !== "guest") throw new Error("当前身份已经是正式账号");
  assertRateLimit("auth-register-email", rateKey(parsed.email), 4, 60 * 60 * 1_000);
  const repository = getAuthRepository();
  if (await repository.getUserByEmail(parsed.email)) throw new Error("该邮箱已注册");
  const now = new Date().toISOString();
  const user: AuthUser = {
    id: current.auth.userId,
    kind: "account",
    displayName: parsed.displayName,
    emailNormalized: parsed.email,
    passwordHash: await hashPassword(parsed.password),
    createdAt: current.auth.userCreatedAt,
    updatedAt: now,
  };
  return upgradeGuestSession(request, current, user);
}

export async function loginAccount(
  request: Request,
  input: unknown,
): Promise<EnsuredSession> {
  const parsed = loginAccountSchema.parse(input);
  assertRateLimit("auth-login-email", rateKey(parsed.email), 8, 15 * 60 * 1_000);
  const user = await getAuthRepository().getUserByEmail(parsed.email);
  const valid = await verifyPassword(parsed.password, user?.passwordHash);
  if (!user || user.kind !== "account" || !valid) throw new Error("邮箱或密码不正确");
  return createAccountSession(request, user);
}

function describeUserAgent(userAgent: string): string {
  const os = /iPhone|iPad/.test(userAgent) ? "iOS"
    : /Android/.test(userAgent) ? "Android"
      : /Windows/.test(userAgent) ? "Windows"
        : /Macintosh|Mac OS X/.test(userAgent) ? "macOS"
          : /Linux/.test(userAgent) ? "Linux"
            : "未知系统";
  const browser = /Edg\//.test(userAgent) ? "Edge"
    : /Firefox\//.test(userAgent) ? "Firefox"
      : /Chrome\//.test(userAgent) ? "Chrome"
        : /Safari\//.test(userAgent) ? "Safari"
          : "未知浏览器";
  return `${browser} · ${os}`;
}

function toSessionView(session: UserSession, currentSessionId: string): AccountSessionView {
  return {
    id: session.id,
    device: describeUserAgent(session.userAgent),
    current: session.id === currentSessionId,
    createdAt: session.createdAt,
    lastSeenAt: session.lastSeenAt,
    expiresAt: session.expiresAt,
  };
}

function assertAccount(auth: AuthContext): void {
  if (auth.kind !== "account") throw new Error("请先升级为正式账号");
}

export async function listAccountSessions(auth: AuthContext): Promise<AccountSessionView[]> {
  assertAccount(auth);
  const sessions = await getAuthRepository().listSessions(auth.userId);
  return sessions.map((session) => toSessionView(session, auth.sessionId));
}

export async function revokeAccountSession(auth: AuthContext, sessionId: string): Promise<{ revoked: boolean; current: boolean }> {
  assertAccount(auth);
  const revoked = await getAuthRepository().deleteUserSession(auth.userId, sessionId);
  return { revoked, current: sessionId === auth.sessionId };
}

export async function revokeOtherAccountSessions(auth: AuthContext): Promise<number> {
  assertAccount(auth);
  return getAuthRepository().deleteOtherSessions(auth.userId, auth.sessionId);
}
