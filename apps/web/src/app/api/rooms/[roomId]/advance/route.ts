import { apiError } from "@/server/http";
import { advanceRoom } from "@/server/rooms/service";
import { NextResponse } from "next/server";

export async function POST(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const { roomId } = await context.params;
    await advanceRoom(roomId.toUpperCase(), request.headers.get("x-host-token") ?? "");
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
