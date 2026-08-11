import { apiError } from "@/server/http";
import { listRuleRatings } from "@/server/series/service";
import { NextResponse } from "next/server";
import { z } from "zod";

const ruleIdSchema = z.string().regex(/^(?:RULE[A-F0-9]{10}|builtin-classic-werewolf-12)$/);

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const rawRuleId = url.searchParams.get("ruleId");
    const rawVersion = url.searchParams.get("version");
    const rule = rawRuleId && rawVersion
      ? { id: ruleIdSchema.parse(rawRuleId), version: z.coerce.number().int().min(1).parse(rawVersion) }
      : undefined;
    return NextResponse.json({ ratings: await listRuleRatings(rule) }, {
      headers: { "Cache-Control": "public, max-age=30, stale-while-revalidate=120" },
    });
  } catch (error) {
    return apiError(error);
  }
}
