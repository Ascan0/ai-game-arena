import type { ActionRequest, GameAction, GameView } from "@ai-arena/game-core";
import { z } from "zod";

const rawActionSchema = z.object({
  type: z.string(),
  targetId: z.number().int().nullable().optional(),
  choice: z.enum(["save", "poison", "pass"]).optional(),
  run: z.boolean().optional(),
  text: z.string().max(800).optional(),
  selfDestruct: z.boolean().optional(),
});

export const SYSTEM_PROMPT = `你是多人社交推理游戏中的一名玩家。你只能基于提供给你的公开信息与私人事实行动，不能声称看到了未提供的身份、内部状态或其他玩家私聊。你的目标是让所属阵营获胜，同时遵守当前动作约束。只返回一个 JSON 对象，不要 Markdown，不要解释。`;

export function buildTurnPrompt(view: GameView, request: ActionRequest, seatName: string): string {
  const events = view.events
    .slice(-40)
    .map((event) => `[第${event.day}天/${event.phase}] ${event.seatId ? `${event.seatId}号：` : ""}${event.message}`)
    .join("\n");
  return [
    `你是 ${request.seatId} 号（${seatName}）。`,
    `当前阶段：${view.phase}；当前天数：${view.day}。`,
    `私人事实：${view.privateFacts.join("；") || "无"}。`,
    `当前任务：${request.prompt}`,
    `允许目标：${request.allowedTargets.join("、") || "无"}；允许弃权：${request.canPass ? "是" : "否"}。`,
    "近期记录：",
    events || "暂无记录。",
    "输出字段按动作类型填写：targetId（目标或 null）、choice（save/poison/pass）、run（是否上警）、text（发言）、selfDestruct（是否自爆）。type 必须与当前任务一致。",
    `当前动作 type：${request.type}`,
  ].join("\n");
}

function extractJson(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error("模型没有返回有效 JSON");
  }
}

export function parseModelAction(rawText: string, request: ActionRequest): GameAction {
  const raw = rawActionSchema.parse(extractJson(rawText));
  if (raw.type !== request.type) throw new Error(`模型动作类型 ${raw.type} 与当前任务 ${request.type} 不一致`);
  const seatId = request.seatId;
  const target = raw.targetId ?? null;
  if (target !== null && !request.allowedTargets.includes(target)) throw new Error("模型选择了不允许的目标");

  switch (request.type) {
    case "wolf_vote":
      return { type: request.type, seatId, targetId: target };
    case "seer_check":
      return { type: request.type, seatId, targetId: target };
    case "witch_action":
      return { type: request.type, seatId, choice: raw.choice ?? "pass", targetId: target };
    case "sheriff_nominate":
      return { type: request.type, seatId, run: raw.run ?? false };
    case "sheriff_vote":
      return { type: request.type, seatId, targetId: target };
    case "speak":
      return { type: request.type, seatId, text: raw.text?.trim() || "本轮暂无补充。", selfDestruct: raw.selfDestruct };
    case "vote":
      return { type: request.type, seatId, targetId: target };
    case "hunter_shoot":
      return { type: request.type, seatId, targetId: target };
    case "badge_transfer":
      return { type: request.type, seatId, targetId: target };
  }
}
