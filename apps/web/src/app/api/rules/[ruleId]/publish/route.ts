import { mutationSession, sessionJson } from "@/server/auth/http";
import { apiError, readJsonBody } from "@/server/http";
import { publishRulePackage } from "@/server/rules/service";
import { z } from "zod";

const idSchema = z.string().regex(/^RULE[A-F0-9]{10}$/);
const bodySchema = z.object({ version: z.number().int().min(1) }).strict();

export async function POST(request: Request, { params }: { params: Promise<{ ruleId: string }> }) {
  try {
    const session = await mutationSession(request, { scope: "rule:publish", limit: 5, windowMs: 60_000 });
    if (session.auth.kind !== "account") throw new Error("请先升级为正式账号");
    const { ruleId } = await params;
    const id = idSchema.parse(ruleId);
    const input = bodySchema.parse(await readJsonBody(request, 2_048));
    return sessionJson(await publishRulePackage(id, session.auth.userId, input.version), session);
  } catch (error) {
    return apiError(error);
  }
}
