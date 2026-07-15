import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/server/http";
import { getModelProfile } from "@/server/rooms/service";

export const dynamic = "force-dynamic";

const profileIdSchema = z.string().regex(/^[a-f0-9]{16}$/);

export async function GET(_request: Request, context: { params: Promise<{ profileId: string }> }) {
  try {
    const { profileId } = await context.params;
    const profile = await getModelProfile(profileIdSchema.parse(profileId));
    return NextResponse.json(profile, {
      headers: { "Cache-Control": "public, max-age=30, stale-while-revalidate=120" },
    });
  } catch (error) {
    return apiError(error);
  }
}
