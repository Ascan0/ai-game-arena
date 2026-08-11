import { confirmEmailVerification } from "@/server/auth/account";
import { sessionJson } from "@/server/auth/http";
import { apiError, readJsonBody } from "@/server/http";
import { assertSameOriginMutation } from "@/server/security";

export async function POST(request: Request) {
  try {
    assertSameOriginMutation(request);
    const ensured = await confirmEmailVerification(request, await readJsonBody(request, 2_048));
    return sessionJson({ verified: ensured.auth.emailVerified }, ensured, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return apiError(error);
  }
}
