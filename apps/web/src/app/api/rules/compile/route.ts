import { assertVerifiedAccount, mutationSession, sessionJson } from "@/server/auth/http";
import { apiError, readJsonBody } from "@/server/http";
import { compileRuleDescription } from "@/server/rules/authoring";
import { compileRulePromptSchema } from "@/server/rules/schema";
import { assertRateLimit } from "@/server/security";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const session = await mutationSession(request, { scope: "rule:compile", limit: 5, windowMs: 60_000 });
    assertVerifiedAccount(session.auth);
    await assertRateLimit("rule:compile:daily", session.auth.userId, 20, 24 * 60 * 60 * 1_000);
    const input = compileRulePromptSchema.parse(await readJsonBody(request, 16_384));
    return sessionJson(await compileRuleDescription(input), session);
  } catch (error) {
    return apiError(error);
  }
}
