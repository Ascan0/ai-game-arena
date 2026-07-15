import { apiError, parseRoomId } from "@/server/http";
import { getRoomReplay } from "@/server/rooms/service";
import { NextResponse } from "next/server";
import { optionalAuth } from "@/server/auth/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const auth = await optionalAuth(request);
    const { roomId } = await context.params;
    const validatedRoomId = parseRoomId(roomId);
    const replay = await getRoomReplay(validatedRoomId, auth?.userId);
    return NextResponse.json(replay, {
      headers: {
        "Cache-Control": "no-store, private",
        "Content-Disposition": `attachment; filename="ai-arena-${validatedRoomId}-replay.json"`,
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
