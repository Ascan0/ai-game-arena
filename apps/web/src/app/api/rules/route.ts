import { assertVerifiedAccount, optionalAuth, mutationSession, sessionJson } from "@/server/auth/http";
import { apiError, readJsonBody } from "@/server/http";
import { listRulePackages, saveRuleDraft } from "@/server/rules/service";
import { saveRuleDraftSchema } from "@/server/rules/schema";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const scope = url.searchParams.get("scope") === "public" ? "public" : "mine";
    const auth = await optionalAuth(request);
    return NextResponse.json({ rules: await listRulePackages(auth?.userId ?? null, scope) });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const session = await mutationSession(request, { scope: "rule:save", limit: 12, windowMs: 60_000 });
    assertVerifiedAccount(session.auth);
    const input = saveRuleDraftSchema.parse(await readJsonBody(request, 12_288));
    return sessionJson(await saveRuleDraft(input, session.auth.userId), session, { status: input.id ? 200 : 201 });
  } catch (error) {
    return apiError(error);
  }
}
