import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { RateLimitError } from "./security";
import { logOperationalError } from "./operations/logger";
import { observeApiError } from "./operations/metrics";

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
    observeApiError("validation");
    return NextResponse.json({ error: "请求参数不合法", code: "VALIDATION_ERROR" }, { status: 400 });
  }
  if (error instanceof RateLimitError) {
    observeApiError("rate_limit");
    return NextResponse.json(
      { error: error.message, code: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(error.retryAfterSeconds) } },
    );
  }
  const message = error instanceof Error ? error.message : "服务器内部错误";
  const inferredStatus =
    message.includes("平台规则模型尚未配置") || message.includes("账号邮件服务尚未配置") || message.includes("账号注册暂未开放") ? 503 :
    message.includes("不存在") ? 404 :
    message.includes("未登录") || message.includes("邮箱或密码") ? 401 :
    message.includes("权限") || message.includes("邀请") || message.includes("来源") || message.includes("凭据") ? 403 :
    message.includes("CONFLICT") || message.includes("已经是正式账号") || message.includes("尚未结束") ? 409 :
    400;
  const safeMessage = /^(房间不存在|复盘不存在|模型档案不存在|规则包不存在|规则版本不存在|系列赛不存在|历史游标不合法|未登录或会话已过期|请求来源校验失败|请求参数不合法|请求内容过大|无房主权限|无席位权限|无房间访问权限|无复盘权限|无规则包权限|无系列赛权限|旧版房间凭据无效|游戏尚未结束|当前系列赛对局尚未结束|系列赛已经完成|复盘校验未通过，不能计入系列赛|系列赛对局归属校验失败|邀请已失效或不正确|该席位已经有人入座|该席位不是人类玩家|游戏已经开始|游戏未在进行中|仍有人类席位未入座|仍有模型席位未配置 API|规则名称必须为.+|规则说明不能超过.+|规则包未通过静态校验|规则沙盒仿真未通过|规则包尚未通过校验与仿真|不能更换规则基础包|RULE_PACKAGE_CONFLICT|RULE_VERSION_CONFLICT|SERIES_CONFLICT|SERIES_VERSION_CONFLICT|系列赛必须配置 12 名智能体|系列赛中的提供商与模型组合必须唯一|系列赛名称格式不正确|智能体名称格式不正确|API 模式下.+|当前玩法要求.+|公平系列赛当前只支持.+|系列赛每局必须.+|模型回合预算必须为.+|Token 预算必须为.+|不能替其他席位行动|当前阶段不允许该动作|本阶段动作已经提交，不能重复覆盖|目标不合法|当前不能.+|GAME_VERSION_CONFLICT|ROOM_VERSION_CONFLICT|开局后不能更换模型配置|该席位不是模型玩家|不支持的模型提供商|OpenAI 兼容接口必须填写 API 地址|模型 API 地址.+|该兼容接口域名.+|首次配置必须填写 API Key|API Key 格式不正确|模型名称格式不正确|服务器尚未配置模型凭据加密密钥|平台规则模型尚未配置.+|平台规则模型返回 HTTP \d{3}|平台规则模型没有返回.+|生成的玩法提示包含越权或数据泄漏指令，已拒绝采用|生成规则未通过校验：.+|当前身份已经是正式账号|邮箱或密码不正确|请先升级为正式账号|请先完成邮箱验证|账号不存在|账号注册暂未开放|账号邮件服务尚未配置|验证链接无效或已过期|重置链接无效或已过期|平台托管模型仅对已验证账号开放|平台模型每日回合配额已耗尽|平台模型每日 Token 配额不足)$/.test(message)
    ? message
    : "服务器内部错误";
  const status = safeMessage === "服务器内部错误" ? 500 : inferredStatus;
  observeApiError(status >= 500 ? "server" : status === 401 || status === 403 ? "authentication" : status === 409 ? "conflict" : "client");
  if (status >= 500) logOperationalError("api.unhandled_error", error);
  return NextResponse.json({ error: safeMessage, code: message.match(/[A-Z_]{5,}/)?.[0] }, { status });
}
