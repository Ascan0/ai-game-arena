import { NextResponse } from "next/server";
import { z } from "zod";
import { revokeAccountSession } from "@/server/auth/account";
import { mutationSession } from "@/server/auth/http";
import { clearSessionCookie, deleteCurrentSession } from "@/server/auth/session";
import { apiError } from "@/server/http";

const sessionIdSchema = z.string().regex(/^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i);

export async function DELETE(request: Request, context: { params: Promise<{ sessionId: string }> }) {
  try {
    const { auth } = await mutationSession(request, {
      scope: "auth-revoke-session",
      limit: 12,
      windowMs: 60_000,
    });
    const sessionId = sessionIdSchema.parse((await context.params).sessionId);
    const result = await revokeAccountSession(auth, sessionId);
    const response = NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
    if (!result.current || !result.revoked) return response;
    const restoredGuestToken = await deleteCurrentSession(request);
    return clearSessionCookie(response, restoredGuestToken);
  } catch (error) {
    return apiError(error);
  }
}
