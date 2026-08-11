import { NextResponse } from "next/server";
import { optionalAuth } from "@/server/auth/http";
import { apiError } from "@/server/http";
import { getPlatformUsage } from "@/server/platform-usage";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await optionalAuth(request);
    if (!auth || auth.kind !== "account") throw new Error("未登录或会话已过期");
    return NextResponse.json({ usage: await getPlatformUsage(auth.userId) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
