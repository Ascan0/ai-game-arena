import { apiError, parseRoomId } from "@/server/http";
import { clearModelSeat, configureModelSeat } from "@/server/rooms/service";
import { NextResponse } from "next/server";
import { z } from "zod";
import { mutationSession } from "@/server/auth/http";

const configurationSchema = z.object({
  source: z.enum(["user", "platform"]).default("user"),
  provider: z.string().trim().min(1).max(40).optional(),
  model: z.string().trim().min(1).max(120).optional(),
  apiKey: z.string().max(1_000).optional(),
  baseUrl: z.string().trim().max(300).optional(),
  temperature: z.number().min(0).max(2).default(0.7),
  strategy: z.string().trim().max(600).optional(),
});

export async function PUT(request: Request, context: { params: Promise<{ roomId: string; seatId: string }> }) {
  try {
    const session = await mutationSession(request, { scope: "room:model-config", limit: 30, windowMs: 60_000 });
    const { roomId, seatId: rawSeatId } = await context.params;
    const seatId = z.coerce.number().int().min(1).max(32).parse(rawSeatId);
    const input = configurationSchema.parse(await request.json());
    await configureModelSeat(
      parseRoomId(roomId),
      session.auth.userId,
      seatId,
      input,
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}


export async function DELETE(request: Request, context: { params: Promise<{ roomId: string; seatId: string }> }) {
  try {
    const session = await mutationSession(request, { scope: "room:model-config", limit: 30, windowMs: 60_000 });
    const { roomId, seatId: rawSeatId } = await context.params;
    const seatId = z.coerce.number().int().min(1).max(32).parse(rawSeatId);
    await clearModelSeat(parseRoomId(roomId), session.auth.userId, seatId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
