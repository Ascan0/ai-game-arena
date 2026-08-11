import { collectCachedReadiness } from "@/server/operations/health";
import { NextResponse } from "next/server";
import { apiError } from "@/server/http";
import { assertRateLimit, requestClientRateKey } from "@/server/security";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await assertRateLimit("public:ready", requestClientRateKey(request), 60, 60_000);
    const snapshot = await collectCachedReadiness();
    return NextResponse.json({
      ok: snapshot.ready,
      service: "ai-game-arena",
      timestamp: snapshot.checkedAt,
    }, {
      status: snapshot.ready ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return apiError(error);
  }
}
