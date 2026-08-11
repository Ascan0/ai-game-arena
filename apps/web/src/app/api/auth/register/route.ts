import { registerAccount } from "@/server/auth/account";
import { mutationSession, sessionJson } from "@/server/auth/http";
import { apiError, readJsonBody } from "@/server/http";

export async function POST(request: Request) {
  try {
    const input = await readJsonBody(request);
    const current = await mutationSession(request, {
      scope: "auth-register-user",
      limit: 5,
      windowMs: 60 * 60 * 1_000,
      allowCreate: true,
    });
    await registerAccount(request, current, input);
    return sessionJson({ accepted: true }, current, {
      status: 202,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return apiError(error);
  }
}
