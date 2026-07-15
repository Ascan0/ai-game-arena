import { getRoomRepository } from "@/server/rooms/repository";
import { NextResponse } from "next/server";
import { getAuthRepository } from "@/server/auth/repository";

export const dynamic = "force-dynamic";

export async function GET() {
  const repository = getRoomRepository();
  return NextResponse.json({
    ok: true,
    service: "ai-game-arena",
    storage: repository.kind,
    authStorage: getAuthRepository().kind,
    queuedModelTurns: await repository.queueDepth(),
    timestamp: new Date().toISOString(),
  });
}
