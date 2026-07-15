import { apiError } from "@/server/http";
import { getRoomReplay } from "@/server/rooms/service";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const { roomId } = await context.params;
    const replay = await getRoomReplay(
      roomId.toUpperCase(),
      request.headers.get("x-seat-token"),
      request.headers.get("x-host-token"),
    );
    return NextResponse.json(replay, {
      headers: {
        "Cache-Control": "no-store, private",
        "Content-Disposition": `attachment; filename="ai-arena-${roomId.toUpperCase()}-replay.json"`,
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
