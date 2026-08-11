import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/server/http";
import { getModelProfile } from "@/server/rooms/service";
import { cachedQuery } from "@/server/operations/cache";
import { assertRateLimit, requestClientRateKey } from "@/server/security";

export const dynamic = "force-dynamic";

const profileIdSchema = z.string().regex(/^[a-f0-9]{16}$/);

export async function GET(request: Request, context: { params: Promise<{ profileId: string }> }) {
  try {
    const { profileId } = await context.params;
    await assertRateLimit("public:model-detail", requestClientRateKey(request), 120, 60_000);
    const id = profileIdSchema.parse(profileId);
    const profile = await cachedQuery(`public:model-detail:${id}`, 30_000, () => getModelProfile(id));
    return NextResponse.json(profile, {
      headers: { "Cache-Control": "public, max-age=30, stale-while-revalidate=120" },
    });
  } catch (error) {
    return apiError(error);
  }
}
