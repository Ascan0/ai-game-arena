import { NextResponse } from "next/server";
import { listAccountSessions, revokeOtherAccountSessions } from "@/server/auth/account";
import { mutationSession, optionalAuth } from "@/server/auth/http";
import { apiError } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await optionalAuth(request);
    if (!auth) throw new Error("未登录或会话已过期");
    const sessions = await listAccountSessions(auth);
    return NextResponse.json({ sessions }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const { auth } = await mutationSession(request, {
      scope: "auth-revoke-other-sessions",
      limit: 5,
      windowMs: 60_000,
    });
    const revoked = await revokeOtherAccountSessions(auth);
    return NextResponse.json({ revoked }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
