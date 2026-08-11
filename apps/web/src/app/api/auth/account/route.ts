import { NextResponse } from "next/server";
import { deleteAccount } from "@/server/auth/account";
import { mutationSession } from "@/server/auth/http";
import { clearSessionCookie, deleteCurrentSession } from "@/server/auth/session";
import { apiError, readJsonBody } from "@/server/http";

export async function DELETE(request: Request) {
  try {
    const { auth } = await mutationSession(request, { scope: "auth-delete-account", limit: 3, windowMs: 24 * 60 * 60 * 1_000 });
    await deleteAccount(auth, await readJsonBody(request, 2_048));
    const restoredGuestToken = await deleteCurrentSession(request);
    return clearSessionCookie(NextResponse.json({ deleted: true }, { headers: { "Cache-Control": "private, no-store" } }), restoredGuestToken);
  } catch (error) {
    return apiError(error);
  }
}
