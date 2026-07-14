import { deterministicPick } from "./random";
import { applyAction, defaultActionForRequest, getActionRequests } from "./engine";
import type { ActionRequest, GameAction, GameState, Seat } from "./types";

const SPEECHES = [
  "我先记录警徽和昨夜信息，今天重点看发言前后是否一致。",
  "目前公开信息还不够，我更关注投票时谁在跟票、谁在回避责任。",
  "我会保留判断，建议大家给出明确怀疑对象和理由。",
  "这轮不要只报身份，先解释你的行为和上一轮票型。",
  "我的视角里有两处矛盾，等后置位发言后再给最终票。",
];

function seatFor(state: GameState, id: number): Seat {
  const seat = state.seats.find((item) => item.id === id);
  if (!seat) throw new Error(`席位 ${id} 不存在`);
  return seat;
}

export function chooseBotAction(state: GameState, request: ActionRequest): GameAction {
  const seat = seatFor(state, request.seatId);
  const seed = `${state.seed}:${state.version}:${request.seatId}:${request.type}:bot`;
  const pick = <T>(items: readonly T[]) => deterministicPick(items, seed);

  switch (request.type) {
    case "wolf_vote": {
      const preferred = request.allowedTargets.filter((id) => seatFor(state, id).role !== "wolf");
      return { type: "wolf_vote", seatId: seat.id, targetId: pick(preferred) ?? pick(request.allowedTargets) };
    }
    case "seer_check": {
      const unchecked = request.allowedTargets.filter((id) => seat.seerChecks[id] === undefined);
      return { type: "seer_check", seatId: seat.id, targetId: pick(unchecked) ?? pick(request.allowedTargets) };
    }
    case "witch_action": {
      const target = state.night.wolfTarget;
      if (state.witchAntidoteAvailable && target !== null && state.day <= 2 && seatFor(state, target).role !== "wolf") {
        return { type: "witch_action", seatId: seat.id, choice: "save" };
      }
      if (state.witchPoisonAvailable && state.day >= 2) {
        const poisonTargets = request.allowedTargets.filter((id) => seatFor(state, id).role === "wolf");
        const poison = pick(poisonTargets);
        if (poison !== null) return { type: "witch_action", seatId: seat.id, choice: "poison", targetId: poison };
      }
      return { type: "witch_action", seatId: seat.id, choice: "pass" };
    }
    case "sheriff_nominate":
      return { type: "sheriff_nominate", seatId: seat.id, run: ["seer", "wolf", "villager"].includes(seat.role) && seat.id % 2 === 1 };
    case "sheriff_vote": {
      const goodCandidate = request.allowedTargets.find((id) => seatFor(state, id).role !== "wolf");
      const wolfCandidate = request.allowedTargets.find((id) => seatFor(state, id).role === "wolf");
      const target = seat.role === "wolf" ? wolfCandidate ?? pick(request.allowedTargets) : goodCandidate ?? pick(request.allowedTargets);
      return { type: "sheriff_vote", seatId: seat.id, targetId: target };
    }
    case "speak": {
      const speech = pick(SPEECHES) ?? SPEECHES[0];
      return { type: "speak", seatId: seat.id, text: speech };
    }
    case "vote": {
      const preferred = request.allowedTargets.filter((id) =>
        seat.role === "wolf" ? seatFor(state, id).role !== "wolf" : seatFor(state, id).role === "wolf",
      );
      return { type: "vote", seatId: seat.id, targetId: pick(preferred) ?? pick(request.allowedTargets) };
    }
    case "hunter_shoot": {
      const wolves = request.allowedTargets.filter((id) => seatFor(state, id).role === "wolf");
      return { type: "hunter_shoot", seatId: seat.id, targetId: pick(wolves) };
    }
    case "badge_transfer": {
      const good = request.allowedTargets.filter((id) => seatFor(state, id).role !== "wolf");
      return { type: "badge_transfer", seatId: seat.id, targetId: pick(good) ?? pick(request.allowedTargets) };
    }
    default:
      return defaultActionForRequest(state, request);
  }
}

export function advanceRuleBots(state: GameState, maxActions = 200): GameState {
  let current = state;
  for (let count = 0; count < maxActions; count += 1) {
    const request = current
      .status === "playing"
      ? (getActionRequests(current).find((item) => seatFor(current, item.seatId).controller === "bot") ?? null)
      : null;
    if (!request) return current;
    current = applyAction(current, chooseBotAction(current, request));
  }
  throw new Error("规则 Bot 自动推进超过安全上限");
}
