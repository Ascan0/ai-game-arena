import { NextResponse } from "next/server";
import { optionalAuth } from "@/server/auth/http";
import { apiError } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await optionalAuth(request);
    return NextResponse.json({
      user: auth ? {
        id: auth.userId,
        kind: auth.kind,
        displayName: auth.displayName,
        email: auth.email,
        emailVerified: auth.emailVerified,
        createdAt: auth.userCreatedAt,
      } : null,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
