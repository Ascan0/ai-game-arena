import { apiError } from "@/server/http";
import { clearModelSeat, configureModelSeat } from "@/server/rooms/service";
import { NextResponse } from "next/server";
import { z } from "zod";

const configurationSchema = z.object({
  provider: z.string().trim().min(1).max(40),
  model: z.string().trim().min(1).max(120),
  apiKey: z.string().max(1_000).optional(),
  baseUrl: z.string().trim().max(300).optional(),
  temperature: z.number().min(0).max(2).default(0.7),
  strategy: z.string().trim().max(600).optional(),
});

export async function PUT(request: Request, context: { params: Promise<{ roomId: string; seatId: string }> }) {
  try {
    const { roomId, seatId: rawSeatId } = await context.params;
    const seatId = z.coerce.number().int().min(1).max(12).parse(rawSeatId);
    const input = configurationSchema.parse(await request.json());
    await configureModelSeat(
      roomId.toUpperCase(),
      request.headers.get("x-host-token") ?? "",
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
    const { roomId, seatId: rawSeatId } = await context.params;
    const seatId = z.coerce.number().int().min(1).max(12).parse(rawSeatId);
    await clearModelSeat(roomId.toUpperCase(), request.headers.get("x-host-token") ?? "", seatId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
