import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/server/http";
import { listModelProfiles } from "@/server/rooms/service";
import { cachedQuery } from "@/server/operations/cache";
import { assertRateLimit, requestClientRateKey } from "@/server/security";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const limit = z.coerce.number().int().min(1).max(100).default(50).parse(new URL(request.url).searchParams.get("limit") ?? undefined);
    await assertRateLimit("public:model-list", requestClientRateKey(request), 120, 60_000);
    const profiles = await cachedQuery("public:model-list:100", 30_000, () => listModelProfiles(100));
    return NextResponse.json({ profiles: profiles.slice(0, limit) }, {
      headers: { "Cache-Control": "public, max-age=30, stale-while-revalidate=120" },
    });
  } catch (error) {
    return apiError(error);
  }
}
