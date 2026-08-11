import { loginAccount } from "@/server/auth/account";
import { sessionJson } from "@/server/auth/http";
import { apiError, readJsonBody } from "@/server/http";
import { assertSameOriginMutation } from "@/server/security";

export async function POST(request: Request) {
  try {
    assertSameOriginMutation(request);
    const input = await readJsonBody(request);
    const ensured = await loginAccount(request, input);
    return sessionJson({
      user: {
        id: ensured.auth.userId,
        kind: ensured.auth.kind,
        displayName: ensured.auth.displayName,
        email: ensured.auth.email,
        emailVerified: ensured.auth.emailVerified,
      },
    }, ensured, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
