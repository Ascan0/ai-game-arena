import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/server/http";
import { listModelProfiles } from "@/server/rooms/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const limit = z.coerce.number().int().min(1).max(100).default(50).parse(new URL(request.url).searchParams.get("limit") ?? undefined);
    return NextResponse.json({ profiles: await listModelProfiles(limit) }, {
      headers: { "Cache-Control": "public, max-age=30, stale-while-revalidate=120" },
    });
  } catch (error) {
    return apiError(error);
  }
}
