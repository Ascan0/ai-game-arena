import { apiError } from "@/server/http";
import { getRoomView } from "@/server/rooms/service";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const { roomId } = await context.params;
    const response = await getRoomView(
      roomId.toUpperCase(),
      request.headers.get("x-seat-token"),
      request.headers.get("x-host-token"),
    );
    return NextResponse.json(response, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    return apiError(error);
  }
}
