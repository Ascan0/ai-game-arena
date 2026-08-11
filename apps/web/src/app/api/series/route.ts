import { mutationSession, optionalAuth, sessionJson } from "@/server/auth/http";
import { apiError, readJsonBody } from "@/server/http";
import { createSeriesSchema } from "@/server/series/schema";
import { createSeries, listSeries } from "@/server/series/service";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const scope = new URL(request.url).searchParams.get("scope") === "public" ? "public" : "mine";
    const auth = await optionalAuth(request);
    return NextResponse.json({ series: await listSeries(auth?.userId ?? null, scope) }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const session = await mutationSession(request, { scope: "series:create", limit: 3, windowMs: 60_000 });
    if (session.auth.kind !== "account") throw new Error("请先升级为正式账号");
    const input = createSeriesSchema.parse(await readJsonBody(request, 32_768));
    return sessionJson(await createSeries(input, session.auth.userId), session, {
      status: 201,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return apiError(error);
  }
}
