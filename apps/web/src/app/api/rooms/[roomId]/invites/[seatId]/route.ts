import { mutationSession } from "@/server/auth/http";
import { apiError, parseRoomId } from "@/server/http";
import { rotateSeatInvite } from "@/server/rooms/service";
import { NextResponse } from "next/server";
import { z } from "zod";

export async function POST(request: Request, context: { params: Promise<{ roomId: string; seatId: string }> }) {
  try {
    const session = await mutationSession(request, { scope: "room:invite", limit: 30, windowMs: 60_000 });
    const { roomId, seatId: rawSeatId } = await context.params;
    const seatId = z.coerce.number().int().min(1).max(32).parse(rawSeatId);
    return NextResponse.json(await rotateSeatInvite(parseRoomId(roomId), session.auth.userId, seatId), {
      headers: { "Cache-Control": "no-store, private" },
    });
  } catch (error) {
    return apiError(error);
  }
}
