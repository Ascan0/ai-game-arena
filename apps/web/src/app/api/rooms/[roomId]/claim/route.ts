import { mutationSession, sessionJson } from "@/server/auth/http";
import { apiError, parseRoomId } from "@/server/http";
import { claimLegacyRoomAccess } from "@/server/rooms/service";
import { z } from "zod";

const bodySchema = z.object({
  legacyHostToken: z.string().min(12).max(256).optional(),
  legacySeatToken: z.string().min(12).max(256).optional(),
}).refine((input) => Boolean(input.legacyHostToken || input.legacySeatToken), { message: "至少提供一种旧版房间凭据" });

export async function POST(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const session = await mutationSession(request, { scope: "room:claim", limit: 10, windowMs: 60_000, allowCreate: true });
    const { roomId } = await context.params;
    const input = bodySchema.parse(await request.json());
    const result = await claimLegacyRoomAccess(
      parseRoomId(roomId),
      session.auth.userId,
      input.legacyHostToken,
      input.legacySeatToken,
    );
    return sessionJson(result, session);
  } catch (error) {
    return apiError(error);
  }
}
