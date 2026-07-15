import { apiError } from "@/server/http";
import { createRoom, listPublicRooms } from "@/server/rooms/service";
import { NextResponse } from "next/server";
import { z } from "zod";
import { mutationSession, sessionJson } from "@/server/auth/http";

export const dynamic = "force-dynamic";

const createRoomSchema = z.object({
  name: z.string().trim().min(1).max(50).default("经典狼人杀实验场"),
  hostName: z.string().trim().min(1).max(24).default("房主"),
  humanCount: z.number().int().min(1).max(12).default(1),
  llmCount: z.number().int().min(0).max(11).default(11),
  isPublic: z.boolean().default(true),
  autoStart: z.boolean().default(false),
  seed: z.string().max(100).optional(),
  maxModelTurns: z.number().int().min(10).max(2_000).default(300),
  maxModelTokens: z.number().int().min(10_000).max(50_000_000).default(2_000_000),
  model: z
    .object({ provider: z.string().min(1).max(40), model: z.string().min(1).max(100), temperature: z.number().min(0).max(2).optional() })
    .optional(),
  rulePackage: z.object({
    id: z.string().regex(/^RULE[A-F0-9]{10}$/),
    version: z.number().int().min(1),
  }).strict().optional(),
}).refine((input) => input.humanCount + input.llmCount === 12, {
  message: "API 模式下人类与模型席位必须合计 12 席",
  path: ["llmCount"],
});

export async function GET() {
  try {
    return NextResponse.json({ rooms: await listPublicRooms() });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const session = await mutationSession(request, { scope: "room:create", limit: 5, windowMs: 60_000, allowCreate: true });
    const input = createRoomSchema.parse(await request.json());
    return sessionJson(await createRoom(input, session.auth.userId), session, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
