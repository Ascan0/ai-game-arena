import "server-only";
import { NextResponse } from "next/server";
import { assertRateLimit, assertSameOriginMutation, requestClientRateKey } from "../security";
import { applyAuthCookies, ensureGuestSession, getOptionalSession, type AuthContext, type EnsuredSession } from "./session";

export async function mutationSession(
  request: Request,
  options: { scope: string; limit: number; windowMs: number; allowCreate?: boolean },
): Promise<EnsuredSession> {
  assertSameOriginMutation(request);
  await assertRateLimit(`${options.scope}:client`, requestClientRateKey(request), Math.max(options.limit * 4, 12), options.windowMs);
  const ensured = options.allowCreate
    ? await ensureGuestSession(request)
    : { auth: await getOptionalSession(request) };
  if (!ensured.auth) throw new Error("未登录或会话已过期");
  await assertRateLimit(options.scope, ensured.auth.userId, options.limit, options.windowMs);
  return ensured as EnsuredSession;
}

export async function optionalAuth(request: Request): Promise<AuthContext | null> {
  return getOptionalSession(request);
}

export function assertVerifiedAccount(auth: AuthContext): void {
  if (auth.kind !== "account") throw new Error("请先升级为正式账号");
  if (!auth.emailVerified) throw new Error("请先完成邮箱验证");
}

export function sessionJson(data: unknown, ensured: EnsuredSession, init?: ResponseInit): NextResponse {
  return applyAuthCookies(NextResponse.json(data, init), ensured);
}
