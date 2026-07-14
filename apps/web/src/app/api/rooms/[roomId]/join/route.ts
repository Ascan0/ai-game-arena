import { apiError } from "@/server/http";
import { joinRoom } from "@/server/rooms/service";
import { NextResponse } from "next/server";
import { z } from "zod";

const schema = z.object({ inviteToken: z.string().min(12), playerName: z.string().trim().min(1).max(24) });

export async function POST(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const { roomId } = await context.params;
    const input = schema.parse(await request.json());
    return NextResponse.json(await joinRoom(roomId.toUpperCase(), input.inviteToken, input.playerName));
  } catch (error) {
    return apiError(error);
  }
}
