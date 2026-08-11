import { apiError, parseRoomId } from "@/server/http";
import { deleteRoom, getRoomView, updateModelBudget } from "@/server/rooms/service";
import { NextResponse } from "next/server";
import { z } from "zod";
import { mutationSession, optionalAuth } from "@/server/auth/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const auth = await optionalAuth(request);
    const { roomId } = await context.params;
    const response = await getRoomView(parseRoomId(roomId), auth?.userId);
    return NextResponse.json(response, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const session = await mutationSession(request, { scope: "room:host", limit: 30, windowMs: 60_000 });
    const { roomId } = await context.params;
    await deleteRoom(parseRoomId(roomId), session.auth.userId);
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}

const budgetSchema = z.object({
  maxTurns: z.number().int().min(10).max(2_000),
  maxTokens: z.number().int().min(10_000).max(50_000_000),
  maxOutputTokensPerTurn: z.number().int().min(64).max(8_192).default(900),
});

export async function PATCH(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const session = await mutationSession(request, { scope: "room:host", limit: 60, windowMs: 60_000 });
    const { roomId } = await context.params;
    const input = budgetSchema.parse(await request.json());
    await updateModelBudget(parseRoomId(roomId), session.auth.userId, input.maxTurns, input.maxTokens, input.maxOutputTokensPerTurn);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
