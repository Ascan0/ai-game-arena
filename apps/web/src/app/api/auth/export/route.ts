import { NextResponse } from "next/server";
import { optionalAuth } from "@/server/auth/http";
import { exportAccountData } from "@/server/auth/privacy";
import { apiError } from "@/server/http";
import { assertRateLimit } from "@/server/security";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await optionalAuth(request);
    if (!auth) throw new Error("未登录或会话已过期");
    await assertRateLimit("auth-data-export", auth.userId, 3, 60 * 60 * 1_000);
    const data = await exportAccountData(auth);
    return new NextResponse(`${JSON.stringify(data, null, 2)}\n`, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="ai-arena-export-${new Date().toISOString().slice(0, 10)}.json"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
