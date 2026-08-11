import { NextResponse } from "next/server";
import { requestPasswordReset } from "@/server/auth/account";
import { apiError, readJsonBody } from "@/server/http";
import { assertSameOriginMutation } from "@/server/security";

export async function POST(request: Request) {
  try {
    assertSameOriginMutation(request);
    await requestPasswordReset(request, await readJsonBody(request, 2_048));
    return NextResponse.json({ accepted: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
