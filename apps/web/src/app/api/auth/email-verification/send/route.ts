import { NextResponse } from "next/server";
import { sendEmailVerification } from "@/server/auth/account";
import { mutationSession } from "@/server/auth/http";
import { apiError } from "@/server/http";

export async function POST(request: Request) {
  try {
    const { auth } = await mutationSession(request, { scope: "auth-verify-send", limit: 3, windowMs: 60 * 60 * 1_000 });
    const result = await sendEmailVerification(auth, process.env.APP_ORIGIN || new URL(request.url).origin);
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
