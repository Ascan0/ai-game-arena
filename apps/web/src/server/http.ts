import { NextResponse } from "next/server";
import { ZodError } from "zod";

export function apiError(error: unknown): NextResponse {
  if (error instanceof ZodError) {
    return NextResponse.json({ error: "请求参数不合法", code: "VALIDATION_ERROR" }, { status: 400 });
  }
  const message = error instanceof Error ? error.message : "服务器内部错误";
  const inferredStatus =
    message.includes("不存在") ? 404 :
    message.includes("权限") || message.includes("邀请") ? 403 :
    message.includes("CONFLICT") ? 409 :
    400;
  const safeMessage = /^(房间不存在|无房主权限|无席位权限|无复盘权限|游戏尚未结束|邀请已失效或不正确|游戏已经开始|游戏未在进行中|仍有人类席位未入座|仍有模型席位未配置 API|API 模式下.+|模型回合预算必须为.+|Token 预算必须为.+|不能替其他席位行动|当前阶段不允许该动作|目标不合法|当前不能.+|GAME_VERSION_CONFLICT|ROOM_VERSION_CONFLICT|开局后不能更换模型配置|该席位不是模型玩家|不支持的模型提供商|OpenAI 兼容接口必须填写 API 地址|模型 API 地址.+|该兼容接口域名.+|首次配置必须填写 API Key|API Key 格式不正确|模型名称格式不正确|服务器尚未配置模型凭据加密密钥)$/.test(message)
    ? message
    : "服务器内部错误";
  const status = safeMessage === "服务器内部错误" ? 500 : inferredStatus;
  return NextResponse.json({ error: safeMessage, code: message.match(/[A-Z_]{5,}/)?.[0] }, { status });
}
