import { NextResponse } from "next/server";
import { optionalAuth } from "@/server/auth/http";
import { apiError, parseRoomId } from "@/server/http";
import { getMatchReplay } from "@/server/rooms/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ matchId: string }> }) {
  try {
    const auth = await optionalAuth(request);
    const { matchId } = await context.params;
    const replay = await getMatchReplay(parseRoomId(matchId), auth?.userId);
    return NextResponse.json(replay, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    return apiError(error);
  }
}
