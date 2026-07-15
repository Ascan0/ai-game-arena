import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { RateLimitError } from "./security";

const roomIdSchema = z.string().trim().regex(/^[A-Za-z0-9]{6,12}$/).transform((value) => value.toUpperCase());

export function parseRoomId(value: string): string {
  return roomIdSchema.parse(value);
}

export async function readJsonBody(request: Request, maxBytes = 16_384): Promise<unknown> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error("请求内容过大");
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) throw new Error("请求内容过大");
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Error("请求参数不合法");
  }
}

export function apiError(error: unknown): NextResponse {
  if (error instanceof ZodError) {
    return NextResponse.json({ error: "请求参数不合法", code: "VALIDATION_ERROR" }, { status: 400 });
  }
  if (error instanceof RateLimitError) {
    return NextResponse.json(
      { error: error.message, code: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(error.retryAfterSeconds) } },
    );
  }
  const message = error instanceof Error ? error.message : "服务器内部错误";
  const inferredStatus =
    message.includes("不存在") ? 404 :
    message.includes("未登录") || message.includes("邮箱或密码") ? 401 :
    message.includes("权限") || message.includes("邀请") || message.includes("来源") || message.includes("凭据") ? 403 :
    message.includes("CONFLICT") || message.includes("已注册") || message.includes("已经是正式账号") ? 409 :
    400;
  const safeMessage = /^(房间不存在|复盘不存在|模型档案不存在|规则包不存在|规则版本不存在|历史游标不合法|未登录或会话已过期|请求来源校验失败|请求参数不合法|请求内容过大|无房主权限|无席位权限|无房间访问权限|无复盘权限|无规则包权限|旧版房间凭据无效|游戏尚未结束|邀请已失效或不正确|该席位已经有人入座|该席位不是人类玩家|游戏已经开始|游戏未在进行中|仍有人类席位未入座|仍有模型席位未配置 API|规则名称必须为.+|规则说明不能超过.+|规则包未通过静态校验|规则沙盒仿真未通过|规则包尚未通过校验与仿真|不能更换规则基础包|RULE_PACKAGE_CONFLICT|RULE_VERSION_CONFLICT|API 模式下.+|模型回合预算必须为.+|Token 预算必须为.+|不能替其他席位行动|当前阶段不允许该动作|目标不合法|当前不能.+|GAME_VERSION_CONFLICT|ROOM_VERSION_CONFLICT|开局后不能更换模型配置|该席位不是模型玩家|不支持的模型提供商|OpenAI 兼容接口必须填写 API 地址|模型 API 地址.+|该兼容接口域名.+|首次配置必须填写 API Key|API Key 格式不正确|模型名称格式不正确|服务器尚未配置模型凭据加密密钥|当前身份已经是正式账号|该邮箱已注册|邮箱或密码不正确|请先升级为正式账号|账号不存在)$/.test(message)
    ? message
    : "服务器内部错误";
  const status = safeMessage === "服务器内部错误" ? 500 : inferredStatus;
  return NextResponse.json({ error: safeMessage, code: message.match(/[A-Z_]{5,}/)?.[0] }, { status });
}
