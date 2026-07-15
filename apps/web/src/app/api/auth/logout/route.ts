import { NextResponse } from "next/server";
import { mutationSession } from "@/server/auth/http";
import { clearSessionCookie, deleteCurrentSession } from "@/server/auth/session";
import { apiError } from "@/server/http";

export async function POST(request: Request) {
  try {
    await mutationSession(request, { scope: "auth-logout", limit: 10, windowMs: 60_000 });
    const restoredGuestToken = await deleteCurrentSession(request);
    return clearSessionCookie(NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "private, no-store" } },
    ), restoredGuestToken);
  } catch (error) {
    return apiError(error);
  }
}
