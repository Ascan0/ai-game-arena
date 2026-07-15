import { NextResponse } from "next/server";
import { z } from "zod";
import { optionalAuth } from "@/server/auth/http";
import { apiError } from "@/server/http";
import { listMatchHistory } from "@/server/rooms/service";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  scope: z.enum(["public", "mine"]).default("public"),
  cursor: z.string().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export async function GET(request: Request) {
  try {
    const auth = await optionalAuth(request);
    const url = new URL(request.url);
    const query = querySchema.parse(Object.fromEntries(url.searchParams));
    const result = await listMatchHistory({ ...query, actorUserId: auth?.userId });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    return apiError(error);
  }
}
