import "server-only";
import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { assertRateLimit, requestClientRateKey } from "../security";
import { logOperationalError, logOperationalEvent } from "../operations/logger";
import { assertAccountRegistrationReady, getAccountEmailDelivery } from "./email";
import { deleteOwnedAccountData } from "./privacy";
import { getAuthRepository } from "./repository";
import {
  createAccountSession,
  type AuthContext,
  type EnsuredSession,
} from "./session";
import type { UserSession } from "./types";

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

export const passwordResetRequestSchema = z.object({ email: emailSchema }).strict();
export const passwordResetConfirmSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{40,128}$/),
  password: passwordSchema,
}).strict();
export const emailVerificationSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{40,128}$/) }).strict();
export const deleteAccountSchema = z.object({
  password: passwordSchema,
  confirmation: z.literal("DELETE"),
}).strict();

const VERIFY_EMAIL_LIFETIME_MS = 24 * 60 * 60 * 1_000;
const REGISTER_ACCOUNT_LIFETIME_MS = 24 * 60 * 60 * 1_000;
const RESET_PASSWORD_LIFETIME_MS = 30 * 60 * 1_000;
const REGISTER_RESPONSE_FLOOR_MS = 350;
const RESET_RESPONSE_FLOOR_MS = 350;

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

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, milliseconds)));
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
): Promise<void> {
  const startedAt = performance.now();
  const parsed = registerAccountSchema.parse(input);
  assertAccountRegistrationReady();
  if (current.auth.kind !== "guest") throw new Error("当前身份已经是正式账号");
  await assertRateLimit("auth-register-email", rateKey(parsed.email), 4, 60 * 60 * 1_000);
  const repository = getAuthRepository();
  try {
    const passwordHash = await hashPassword(parsed.password);
    const existing = await repository.getUserByEmail(parsed.email);
    let message = {
      to: parsed.email,
      subject: "收到 AI 博弈场账号申请",
      text: "有人使用此邮箱申请 AI 博弈场账号。若你已有账号，无需执行任何操作；如需访问账号，请使用登录或密码重置功能。",
    };
    if (!existing) {
      const token = randomBytes(32).toString("base64url");
      const now = new Date();
      try {
        await repository.createPendingRegistration({
          idHash: hashActionToken(token),
          guestUserId: current.auth.userId,
          emailNormalized: parsed.email,
          displayName: parsed.displayName,
          passwordHash,
          createdAt: now.toISOString(),
          expiresAt: new Date(now.getTime() + REGISTER_ACCOUNT_LIFETIME_MS).toISOString(),
        });
        const url = new URL("/account/verify", canonicalOrigin(request));
        url.hash = token;
        message = {
          to: parsed.email,
          subject: "确认创建你的 AI 博弈场账号",
          text: `请在 24 小时内打开以下链接完成账号创建与邮箱验证：\n${url.toString()}\n\n如果不是你发起的操作，请忽略本邮件。`,
        };
      } catch (error) {
        if (!(error instanceof Error) || error.message !== "REGISTRATION_CONFLICT") throw error;
      }
    }
    void getAccountEmailDelivery().send(message)
      .then(() => logOperationalEvent("info", "auth.registration_email_sent"))
      .catch((error) => logOperationalError("auth.registration_delivery_failed", error));
  } catch (error) {
    logOperationalError("auth.registration_request_failed", error);
    throw error;
  } finally {
    await wait(REGISTER_RESPONSE_FLOOR_MS - (performance.now() - startedAt));
  }
}

export async function loginAccount(
  request: Request,
  input: unknown,
): Promise<EnsuredSession> {
  const parsed = loginAccountSchema.parse(input);
  await Promise.all([
    assertRateLimit("auth-login-email", rateKey(parsed.email), 8, 15 * 60 * 1_000),
    assertRateLimit("auth-login-client", requestClientRateKey(request), 30, 15 * 60 * 1_000),
  ]);
  const user = await getAuthRepository().getUserByEmail(parsed.email);
  const valid = await verifyPassword(parsed.password, user?.passwordHash);
  if (!user || user.kind !== "account" || !valid) throw new Error("邮箱或密码不正确");
  const session = await createAccountSession(request, user);
  logOperationalEvent("info", "auth.login_succeeded");
  return session;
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

function canonicalOrigin(request: Request): string {
  const configured = process.env.APP_ORIGIN?.replace(/\/$/, "");
  if (configured) return new URL(configured).origin;
  if (process.env.NODE_ENV === "production") throw new Error("账号邮件服务尚未配置");
  return new URL(request.url).origin;
}

function hashActionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function issueActionToken(userId: string, purpose: "verify_email" | "reset_password", lifetimeMs: number): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  await getAuthRepository().createActionToken({
    idHash: hashActionToken(token),
    userId,
    purpose,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + lifetimeMs).toISOString(),
  });
  return token;
}

export async function sendEmailVerification(auth: AuthContext, origin: string): Promise<{ sent: boolean; verified: boolean }> {
  assertAccount(auth);
  if (auth.emailVerified) return { sent: false, verified: true };
  await assertRateLimit("auth-verify-email", auth.userId, 3, 60 * 60 * 1_000);
  const user = await getAuthRepository().getUserById(auth.userId);
  if (!user?.emailNormalized) throw new Error("账号不存在");
  const token = await issueActionToken(user.id, "verify_email", VERIFY_EMAIL_LIFETIME_MS);
  const url = new URL("/account/verify", origin);
  url.hash = token;
  await getAccountEmailDelivery().send({
    to: user.emailNormalized,
    subject: "验证你的 AI 博弈场邮箱",
    text: `请在 24 小时内打开以下链接验证邮箱：\n${url.toString()}\n\n如果不是你发起的操作，请忽略本邮件。`,
  });
  logOperationalEvent("info", "auth.verification_sent");
  return { sent: true, verified: false };
}

export async function confirmEmailVerification(request: Request, input: unknown): Promise<EnsuredSession> {
  const parsed = emailVerificationSchema.parse(input);
  const tokenHash = hashActionToken(parsed.token);
  await assertRateLimit("auth-verify-client", requestClientRateKey(request), 12, 15 * 60 * 1_000);
  const repository = getAuthRepository();
  const now = new Date().toISOString();
  const registered = await repository.completePendingRegistration(tokenHash, now);
  const user = registered ?? await repository.verifyEmailToken(tokenHash, now);
  if (!user) throw new Error("验证链接无效或已过期");
  const session = await createAccountSession(request, user);
  if (registered) logOperationalEvent("info", "auth.account_registered");
  logOperationalEvent("info", "auth.email_verified");
  return session;
}

export async function requestPasswordReset(request: Request, input: unknown): Promise<void> {
  const startedAt = performance.now();
  const parsed = passwordResetRequestSchema.parse(input);
  await Promise.all([
    assertRateLimit("auth-reset-email", rateKey(parsed.email), 3, 60 * 60 * 1_000),
    assertRateLimit("auth-reset-client", requestClientRateKey(request), 12, 60 * 60 * 1_000),
  ]);
  try {
    const user = await getAuthRepository().getUserByEmail(parsed.email);
    if (user?.kind === "account") {
      const token = await issueActionToken(user.id, "reset_password", RESET_PASSWORD_LIFETIME_MS);
      const url = new URL("/account/reset", canonicalOrigin(request));
      url.hash = token;
      void getAccountEmailDelivery().send({
          to: parsed.email,
          subject: "重置你的 AI 博弈场密码",
          text: `请在 30 分钟内打开以下链接重置密码：\n${url.toString()}\n\n如果不是你发起的操作，请忽略本邮件。`,
        })
        .then(() => logOperationalEvent("info", "auth.password_reset_sent"))
        .catch((error) => logOperationalError("auth.password_reset_delivery_failed", error));
    }
  } finally {
    await wait(RESET_RESPONSE_FLOOR_MS - (performance.now() - startedAt));
  }
}

export async function confirmPasswordReset(request: Request, input: unknown): Promise<void> {
  const parsed = passwordResetConfirmSchema.parse(input);
  const tokenHash = hashActionToken(parsed.token);
  await assertRateLimit("auth-reset-confirm-client", requestClientRateKey(request), 10, 15 * 60 * 1_000);
  const repository = getAuthRepository();
  const now = new Date().toISOString();
  if (!await repository.getValidActionTokenUserId(tokenHash, "reset_password", now)) {
    throw new Error("重置链接无效或已过期");
  }
  const passwordHash = await hashPassword(parsed.password);
  const user = await repository.resetPasswordWithToken(tokenHash, passwordHash, now);
  if (!user) throw new Error("重置链接无效或已过期");
  logOperationalEvent("warn", "auth.password_reset_completed");
}

export async function deleteAccount(auth: AuthContext, input: unknown): Promise<void> {
  assertAccount(auth);
  const parsed = deleteAccountSchema.parse(input);
  const user = await getAuthRepository().getUserById(auth.userId);
  const valid = await verifyPassword(parsed.password, user?.passwordHash);
  if (!user || user.kind !== "account" || !valid) throw new Error("邮箱或密码不正确");
  const deletedContent = await deleteOwnedAccountData(auth.userId);
  if (!await getAuthRepository().deleteAccount(auth.userId)) throw new Error("账号不存在");
  logOperationalEvent("info", "auth.account_content_deleted", deletedContent);
  logOperationalEvent("warn", "auth.account_deleted");
}

export async function listAccountSessions(auth: AuthContext): Promise<AccountSessionView[]> {
  assertAccount(auth);
  const sessions = await getAuthRepository().listSessions(auth.userId);
  return sessions.map((session) => toSessionView(session, auth.sessionId));
}

export async function revokeAccountSession(auth: AuthContext, sessionId: string): Promise<{ revoked: boolean; current: boolean }> {
  assertAccount(auth);
  const revoked = await getAuthRepository().deleteUserSession(auth.userId, sessionId);
  if (revoked) logOperationalEvent("info", "auth.session_revoked", { current: sessionId === auth.sessionId });
  return { revoked, current: sessionId === auth.sessionId };
}

export async function revokeOtherAccountSessions(auth: AuthContext): Promise<number> {
  assertAccount(auth);
  const revoked = await getAuthRepository().deleteOtherSessions(auth.userId, auth.sessionId);
  if (revoked > 0) logOperationalEvent("info", "auth.other_sessions_revoked", { count: revoked });
  return revoked;
}
