import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { NextResponse } from "next/server";
import { getAuthRepository } from "./repository";
import type { GuestUser, UserSession } from "./types";

const SESSION_COOKIE = "ai_arena_session";
const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1_000;
const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1_000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export interface AuthContext {
  userId: string;
  displayName: string;
  sessionExpiresAt: string;
}

export interface EnsuredSession {
  auth: AuthContext;
  newToken?: string;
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

function toAuth(user: GuestUser, session: UserSession): AuthContext {
  return { userId: user.id, displayName: user.displayName, sessionExpiresAt: session.expiresAt };
}

export async function getOptionalSession(request: Request): Promise<AuthContext | null> {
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
  return toAuth(found.user, found.session);
}

export async function ensureGuestSession(request: Request): Promise<EnsuredSession> {
  const existing = await getOptionalSession(request);
  if (existing) return { auth: existing };
  const now = new Date();
  const token = randomBytes(32).toString("base64url");
  const user: GuestUser = {
    id: randomUUID(),
    kind: "guest",
    displayName: `访客-${randomBytes(3).toString("hex").toUpperCase()}`,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  const session: UserSession = {
    idHash: hashSessionToken(token),
    userId: user.id,
    createdAt: now.toISOString(),
    lastSeenAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + SESSION_LIFETIME_MS).toISOString(),
  };
  await getAuthRepository().createGuest(user, session);
  return { auth: toAuth(user, session), newToken: token };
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

