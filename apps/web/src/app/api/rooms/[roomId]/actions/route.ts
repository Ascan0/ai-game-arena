import type { GameAction } from "@ai-arena/game-core";
import { apiError, parseRoomId } from "@/server/http";
import { submitRoomAction } from "@/server/rooms/service";
import { NextResponse } from "next/server";
import { z } from "zod";
import { mutationSession } from "@/server/auth/http";

const target = z.number().int().min(1).max(32).nullable();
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
  z.object({ type: z.literal("generic_action"), seatId: z.number().int(), actionId: z.string().trim().min(1).max(120) }),
]);
const bodySchema = z.object({
  action: actionSchema,
  expectedVersion: z.number().int().nonnegative().optional(),
  mutationId: z.string().uuid(),
});

export async function POST(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const session = await mutationSession(request, { scope: "room:action", limit: 120, windowMs: 60_000 });
    const { roomId } = await context.params;
    const input = bodySchema.parse(await request.json());
    await submitRoomAction(
      parseRoomId(roomId),
      session.auth.userId,
      input.action as GameAction,
      input.expectedVersion,
      input.mutationId,
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
