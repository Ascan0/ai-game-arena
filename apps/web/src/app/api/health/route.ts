import { getRoomRepository } from "@/server/rooms/repository";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "ai-game-arena",
    storage: getRoomRepository().kind,
    timestamp: new Date().toISOString(),
  });
}
