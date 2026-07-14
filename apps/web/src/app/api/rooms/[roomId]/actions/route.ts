import type { GameAction } from "@ai-arena/game-core";
import { apiError } from "@/server/http";
import { submitRoomAction } from "@/server/rooms/service";
import { NextResponse } from "next/server";
import { z } from "zod";

const target = z.number().int().min(1).max(12).nullable();
const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("wolf_vote"), seatId: z.number().int(), targetId: target }),
  z.object({ type: z.literal("seer_check"), seatId: z.number().int(), targetId: target }),
  z.object({ type: z.literal("witch_action"), seatId: z.number().int(), choice: z.enum(["save", "poison", "pass"]), targetId: target.optional() }),
  z.object({ type: z.literal("sheriff_nominate"), seatId: z.number().int(), run: z.boolean() }),
  z.object({ type: z.literal("sheriff_vote"), seatId: z.number().int(), targetId: target }),
  z.object({ type: z.literal("speak"), seatId: z.number().int(), text: z.string().max(800), selfDestruct: z.boolean().optional() }),
  z.object({ type: z.literal("vote"), seatId: z.number().int(), targetId: target }),
  z.object({ type: z.literal("hunter_shoot"), seatId: z.number().int(), targetId: target }),
  z.object({ type: z.literal("badge_transfer"), seatId: z.number().int(), targetId: target }),
]);
const bodySchema = z.object({ action: actionSchema, expectedVersion: z.number().int().nonnegative().optional() });

export async function POST(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const { roomId } = await context.params;
    const input = bodySchema.parse(await request.json());
    await submitRoomAction(
      roomId.toUpperCase(),
      request.headers.get("x-seat-token") ?? "",
      input.action as GameAction,
      input.expectedVersion,
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
