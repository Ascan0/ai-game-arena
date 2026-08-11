import { getActionRequests } from "./engine";
import { projectGenericGame } from "./generic-engine";
import type { GameEvent, GameState, GameView, Role } from "./types";

const ROLE_NAMES: Record<Role, string> = {
  wolf: "狼人",
  villager: "村民",
  seer: "预言家",
  witch: "女巫",
  hunter: "猎人",
  fool: "白痴",
};

function canSeeRole(state: GameState, viewerSeatId: number | null, targetSeatId: number, omniscient: boolean): boolean {
  if (omniscient || state.status === "ended" || viewerSeatId === targetSeatId) return true;
  const viewer = state.seats.find((seat) => seat.id === viewerSeatId);
  const target = state.seats.find((seat) => seat.id === targetSeatId);
  if (!viewer || !target) return false;
  if (viewer.role === "wolf" && target.role === "wolf") return true;
  return target.foolRevealed;
}

function canSeeEvent(event: GameEvent, viewerSeatId: number | null, viewerRole: Role | null, omniscient: boolean): boolean {
  if (omniscient || event.visibility === "public") return true;
  if (event.visibility === "system") return false;
  if (event.visibility === "wolves") return viewerRole === "wolf";
  return event.visibility === "seat" && event.seatId === viewerSeatId;
}

export function projectGame(state: GameState, viewerSeatId: number | null, omniscient = false): GameView {
  if (state.generic) return projectGenericGame(state, viewerSeatId);
  const viewer = state.seats.find((seat) => seat.id === viewerSeatId) ?? null;
  const actionRequest = viewerSeatId
    ? (getActionRequests(state).find((request) => request.seatId === viewerSeatId) ?? null)
    : null;
  const privateFacts: string[] = [];
  if (viewer) {
    privateFacts.push(`你的身份：${ROLE_NAMES[viewer.role]}`);
    if (viewer.role === "wolf") {
      privateFacts.push(
        `狼队友：${state.seats
          .filter((seat) => seat.role === "wolf" && seat.id !== viewer.id)
          .map((seat) => `${seat.id.toString().padStart(2, "0")}号`)
          .join("、")}`,
      );
    }
    if (viewer.role === "seer") {
      for (const [id, faction] of Object.entries(viewer.seerChecks)) {
        privateFacts.push(`${Number(id).toString().padStart(2, "0")}号：${faction === "wolves" ? "狼人" : "好人"}阵营`);
      }
    }
    if (viewer.role === "witch") {
      privateFacts.push(`解药：${state.witchAntidoteAvailable ? "可用" : "已用"}；毒药：${state.witchPoisonAvailable ? "可用" : "已用"}`);
    }
  }

  return {
    id: state.id,
    version: state.version,
    status: state.status,
    phase: state.phase,
    day: state.day,
    seats: state.seats.map((seat) => ({
      id: seat.id,
      name: seat.name,
      controller: seat.controller,
      model: seat.model,
      alive: seat.alive,
      sheriff: seat.sheriff,
      foolRevealed: seat.foolRevealed,
      canVote: seat.canVote,
      connected: seat.connected,
      delegated: seat.delegated,
      role: canSeeRole(state, viewerSeatId, seat.id, omniscient) ? seat.role : undefined,
    })),
    events: state.events.filter((event) => canSeeEvent(event, viewerSeatId, viewer?.role ?? null, omniscient)),
    actionRequest,
    privateFacts,
    winner: state.winner,
    winningReason: state.winningReason,
    rules: state.rules,
  };
}
