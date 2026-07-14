import { NextResponse } from "next/server";
import { ZodError } from "zod";

export function apiError(error: unknown): NextResponse {
  if (error instanceof ZodError) {
    return NextResponse.json({ error: "请求参数不合法", code: "VALIDATION_ERROR", details: error.issues }, { status: 400 });
  }
  const message = error instanceof Error ? error.message : "服务器内部错误";
  const status =
    message.includes("不存在") ? 404 :
    message.includes("权限") || message.includes("邀请") ? 403 :
    message.includes("CONFLICT") ? 409 :
    400;
  return NextResponse.json({ error: message, code: message.match(/[A-Z_]{5,}/)?.[0] }, { status });
}
