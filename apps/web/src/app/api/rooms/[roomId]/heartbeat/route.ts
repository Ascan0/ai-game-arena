import { mutationSession } from "@/server/auth/http";
import { apiError, parseRoomId } from "@/server/http";
import { heartbeatRoom } from "@/server/rooms/service";
import { NextResponse } from "next/server";

export async function POST(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const session = await mutationSession(request, { scope: "room:heartbeat", limit: 12, windowMs: 60_000 });
    const { roomId } = await context.params;
    return NextResponse.json(await heartbeatRoom(parseRoomId(roomId), session.auth.userId));
  } catch (error) {
    return apiError(error);
  }
}
