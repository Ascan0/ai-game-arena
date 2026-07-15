import { optionalAuth } from "@/server/auth/http";
import { apiError } from "@/server/http";
import { getRulePackage } from "@/server/rules/service";
import { NextResponse } from "next/server";
import { z } from "zod";

const idSchema = z.string().regex(/^RULE[A-F0-9]{10}$/);

export async function GET(request: Request, { params }: { params: Promise<{ ruleId: string }> }) {
  try {
    const { ruleId } = await params;
    const id = idSchema.parse(ruleId);
    const rawVersion = new URL(request.url).searchParams.get("version");
    const version = rawVersion ? z.coerce.number().int().min(1).parse(rawVersion) : undefined;
    const auth = await optionalAuth(request);
    return NextResponse.json(await getRulePackage(id, auth?.userId, version));
  } catch (error) {
    return apiError(error);
  }
}
