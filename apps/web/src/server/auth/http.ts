import "server-only";
import { NextResponse } from "next/server";
import { assertRateLimit, assertSameOriginMutation } from "../security";
import { applySessionCookie, ensureGuestSession, getOptionalSession, type AuthContext, type EnsuredSession } from "./session";

export async function mutationSession(
  request: Request,
  options: { scope: string; limit: number; windowMs: number; allowCreate?: boolean },
): Promise<EnsuredSession> {
  assertSameOriginMutation(request);
  const ensured = options.allowCreate
    ? await ensureGuestSession(request)
    : { auth: await getOptionalSession(request) };
  if (!ensured.auth) throw new Error("未登录或会话已过期");
  assertRateLimit(options.scope, ensured.auth.userId, options.limit, options.windowMs);
  return ensured as EnsuredSession;
}

export async function optionalAuth(request: Request): Promise<AuthContext | null> {
  return getOptionalSession(request);
}

export function sessionJson(data: unknown, ensured: EnsuredSession, init?: ResponseInit): NextResponse {
  return applySessionCookie(NextResponse.json(data, init), ensured.newToken);
}

