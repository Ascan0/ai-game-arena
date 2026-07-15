import { apiError, parseRoomId } from "@/server/http";
import { startRoom } from "@/server/rooms/service";
import { NextResponse } from "next/server";
import { mutationSession } from "@/server/auth/http";

export async function POST(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const session = await mutationSession(request, { scope: "room:host", limit: 30, windowMs: 60_000 });
    const { roomId } = await context.params;
    await startRoom(parseRoomId(roomId), session.auth.userId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
