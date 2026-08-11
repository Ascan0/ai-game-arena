import { assertVerifiedAccount, mutationSession, sessionJson } from "@/server/auth/http";
import { apiError, readJsonBody } from "@/server/http";
import { ruleConfigSchema } from "@/server/rules/schema";
import { inspectRuleConfig } from "@/server/rules/service";
import { z } from "zod";

const bodySchema = z.object({ config: ruleConfigSchema }).strict();

export async function POST(request: Request) {
  try {
    const session = await mutationSession(request, { scope: "rule:validate", limit: 8, windowMs: 60_000 });
    assertVerifiedAccount(session.auth);
    const input = bodySchema.parse(await readJsonBody(request, 8_192));
    return sessionJson(inspectRuleConfig(input.config), session);
  } catch (error) {
    return apiError(error);
  }
}
