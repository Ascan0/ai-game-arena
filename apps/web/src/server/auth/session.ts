import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { NextResponse } from "next/server";
import { getAuthRepository } from "./repository";
import type { AuthUser, UserSession } from "./types";

const SESSION_COOKIE = "ai_arena_session";
const GUEST_BACKUP_COOKIE = "ai_arena_guest_backup";
const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1_000;
const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1_000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export interface AuthContext {
  userId: string;
  kind: "guest" | "account";
  displayName: string;
  email?: string;
  userCreatedAt: string;
  sessionId: string;
  sessionExpiresAt: string;
}

export interface EnsuredSession {
  auth: AuthContext;
  newToken?: string;
  backupGuestToken?: string;
}

function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function readCookie(request: Request, name: string): string | null {
  const cookie = request.headers.get("cookie");
  if (!cookie) return null;
  for (const part of cookie.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) return decodeURIComponent(part.slice(separator + 1).trim());
  }
  return null;
}

function requestUserAgent(request: Request): string {
  return request.headers.get("user-agent")?.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 160) || "未知设备";
}

function toAuth(user: AuthUser, session: UserSession): AuthContext {
  return {
    userId: user.id,
    kind: user.kind,
    displayName: user.displayName,
    ...(user.kind === "account" && user.emailNormalized ? { email: user.emailNormalized } : {}),
    userCreatedAt: user.createdAt,
    sessionId: session.id,
    sessionExpiresAt: session.expiresAt,
  };
}

function createSession(userId: string, request: Request): { token: string; session: UserSession } {
  const now = new Date();
  const token = randomBytes(32).toString("base64url");
  return {
    token,
    session: {
      id: randomUUID(),
      idHash: hashSessionToken(token),
      userId,
      userAgent: requestUserAgent(request),
      createdAt: now.toISOString(),
      lastSeenAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + SESSION_LIFETIME_MS).toISOString(),
    },
  };
}

async function resolveSession(request: Request): Promise<{ user: AuthUser; session: UserSession } | null> {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token || !TOKEN_PATTERN.test(token)) return null;
  const repository = getAuthRepository();
  const found = await repository.getSession(hashSessionToken(token));
  if (!found) return null;
  const now = new Date();
  if (new Date(found.session.expiresAt) <= now) {
    await repository.deleteSession(found.session.idHash);
    return null;
  }
  if (now.getTime() - new Date(found.session.lastSeenAt).getTime() >= SESSION_TOUCH_INTERVAL_MS) {
    const expiresAt = new Date(now.getTime() + SESSION_LIFETIME_MS).toISOString();
    await repository.touchSession(found.session.idHash, now.toISOString(), expiresAt);
    found.session.lastSeenAt = now.toISOString();
    found.session.expiresAt = expiresAt;
  }
  return found;
}

export async function getOptionalSession(request: Request): Promise<AuthContext | null> {
  const found = await resolveSession(request);
  return found ? toAuth(found.user, found.session) : null;
}

export async function ensureGuestSession(request: Request): Promise<EnsuredSession> {
  const existing = await resolveSession(request);
  if (existing) return { auth: toAuth(existing.user, existing.session) };
  const now = new Date();
  const user: AuthUser = {
    id: randomUUID(),
    kind: "guest",
    displayName: `访客-${randomBytes(3).toString("hex").toUpperCase()}`,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  const created = createSession(user.id, request);
  await getAuthRepository().createGuest(user, created.session);
  return { auth: toAuth(user, created.session), newToken: created.token };
}

export async function upgradeGuestSession(
  request: Request,
  current: EnsuredSession,
  user: AuthUser,
): Promise<EnsuredSession> {
  const token = current.newToken ?? readCookie(request, SESSION_COOKIE);
  if (!token || !TOKEN_PATTERN.test(token) || current.auth.userId !== user.id) throw new Error("未登录或会话已过期");
  const created = createSession(user.id, request);
  await getAuthRepository().upgradeGuestToAccount(user, hashSessionToken(token), created.session);
  return { auth: toAuth(user, created.session), newToken: created.token };
}

export async function createAccountSession(request: Request, user: AuthUser): Promise<EnsuredSession> {
  const created = createSession(user.id, request);
  const repository = getAuthRepository();
  const previous = readCookie(request, SESSION_COOKIE);
  const previousSession = previous && TOKEN_PATTERN.test(previous)
    ? await repository.getSession(hashSessionToken(previous))
    : null;
  await repository.createSession(created.session);
  if (previousSession?.user.kind === "account") await repository.deleteSession(previousSession.session.idHash);
  return {
    auth: toAuth(user, created.session),
    newToken: created.token,
    ...(previousSession?.user.kind === "guest" && previous ? { backupGuestToken: previous } : {}),
  };
}

export async function deleteCurrentSession(request: Request): Promise<string | undefined> {
  const repository = getAuthRepository();
  const token = readCookie(request, SESSION_COOKIE);
  if (token && TOKEN_PATTERN.test(token)) await repository.deleteSession(hashSessionToken(token));
  const backup = readCookie(request, GUEST_BACKUP_COOKIE);
  if (!backup || !TOKEN_PATTERN.test(backup)) return undefined;
  const found = await repository.getSession(hashSessionToken(backup));
  if (!found || found.user.kind !== "guest" || new Date(found.session.expiresAt) <= new Date()) return undefined;
  return backup;
}

export function applySessionCookie(response: NextResponse, token?: string): NextResponse {
  if (!token) return response;
  const secure = process.env.SESSION_COOKIE_SECURE !== "false" && process.env.NODE_ENV === "production";
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(SESSION_LIFETIME_MS / 1_000),
  });
  return response;
}

export function applyAuthCookies(response: NextResponse, ensured: EnsuredSession): NextResponse {
  applySessionCookie(response, ensured.newToken);
  if (ensured.backupGuestToken) {
    response.cookies.set(GUEST_BACKUP_COOKIE, ensured.backupGuestToken, {
      httpOnly: true,
      secure: process.env.SESSION_COOKIE_SECURE !== "false" && process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: Math.floor(SESSION_LIFETIME_MS / 1_000),
    });
  }
  return response;
}

export function clearSessionCookie(response: NextResponse, restoredGuestToken?: string): NextResponse {
  if (restoredGuestToken) applySessionCookie(response, restoredGuestToken);
  else response.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    secure: process.env.SESSION_COOKIE_SECURE !== "false" && process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  response.cookies.set(GUEST_BACKUP_COOKIE, "", {
    httpOnly: true,
    secure: process.env.SESSION_COOKIE_SECURE !== "false" && process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return response;
}
