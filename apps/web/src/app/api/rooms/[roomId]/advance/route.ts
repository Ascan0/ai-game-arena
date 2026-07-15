import { apiError, parseRoomId } from "@/server/http";
import { advanceRoom } from "@/server/rooms/service";
import { NextResponse } from "next/server";
import { z } from "zod";
import { mutationSession } from "@/server/auth/http";

const bodySchema = z.object({ force: z.boolean().default(false) });

export async function POST(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const session = await mutationSession(request, { scope: "room:host", limit: 60, windowMs: 60_000 });
    const { roomId } = await context.params;
    const input = bodySchema.parse(await request.json().catch(() => ({})));
    await advanceRoom(parseRoomId(roomId), session.auth.userId, input.force);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
