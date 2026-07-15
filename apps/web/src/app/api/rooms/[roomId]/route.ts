import { apiError } from "@/server/http";
import { deleteRoom, getRoomView, updateModelBudget } from "@/server/rooms/service";
import { NextResponse } from "next/server";
import { z } from "zod";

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

export async function DELETE(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const { roomId } = await context.params;
    await deleteRoom(roomId.toUpperCase(), request.headers.get("x-host-token") ?? "");
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}

const budgetSchema = z.object({
  maxTurns: z.number().int().min(10).max(2_000),
  maxTokens: z.number().int().min(10_000).max(50_000_000),
});

export async function PATCH(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const { roomId } = await context.params;
    const input = budgetSchema.parse(await request.json());
    await updateModelBudget(roomId.toUpperCase(), request.headers.get("x-host-token") ?? "", input.maxTurns, input.maxTokens);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
