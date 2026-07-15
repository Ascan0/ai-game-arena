import { apiError, parseRoomId } from "@/server/http";
import { joinRoom } from "@/server/rooms/service";
import { z } from "zod";
import { mutationSession, sessionJson } from "@/server/auth/http";

const schema = z.object({ inviteToken: z.string().min(12), playerName: z.string().trim().min(1).max(24) });

export async function POST(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const session = await mutationSession(request, { scope: "room:join", limit: 20, windowMs: 60_000, allowCreate: true });
    const { roomId } = await context.params;
    const input = schema.parse(await request.json());
    return sessionJson(await joinRoom(parseRoomId(roomId), session.auth.userId, input.inviteToken, input.playerName), session);
  } catch (error) {
    return apiError(error);
  }
}
