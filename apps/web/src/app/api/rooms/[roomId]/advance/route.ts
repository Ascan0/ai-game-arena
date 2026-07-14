import { apiError } from "@/server/http";
import { advanceRoom } from "@/server/rooms/service";
import { NextResponse } from "next/server";
import { z } from "zod";

const bodySchema = z.object({ force: z.boolean().default(false) });

export async function POST(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const { roomId } = await context.params;
    const input = bodySchema.parse(await request.json().catch(() => ({})));
    await advanceRoom(roomId.toUpperCase(), request.headers.get("x-host-token") ?? "", input.force);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
