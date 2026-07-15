import "server-only";
import { createHash } from "node:crypto";
import { replayGame, type Faction, type Role } from "@ai-arena/game-core";
import type { MatchArchive, MatchResult, RoomRecord } from "./types";

export function modelProfileId(provider: string, model: string): string {
  return createHash("sha256").update(`${provider}\0${model}`).digest("hex").slice(0, 16);
}

export function replayMatches(room: RoomRecord): boolean {
  if (!room.replayInitialGame) return false;
  try {
    const replayed = replayGame(room.replayInitialGame, room.actionHistory);
    return replayed.version === room.game.version
      && replayed.phase === room.game.phase
      && replayed.status === room.game.status
      && replayed.winner === room.game.winner
      && replayed.seats.every((seat, index) => seat.alive === room.game.seats[index]?.alive && seat.role === room.game.seats[index]?.role);
  } catch {
    return false;
  }
}

function factionFor(role: Role): Faction {
  return role === "wolf" ? "wolves" : "good";
}

function resultFor(winner: MatchArchive["winner"], faction: Faction): MatchResult {
  if (winner === "draw") return "draw";
  return winner === faction ? "win" : "loss";
}

export function buildMatchArchive(room: RoomRecord): MatchArchive | null {
  if (room.game.status !== "ended" || !room.game.winner || !room.game.winningReason) return null;
  const participants = room.access.flatMap((access) => access.userId ? [{ userId: access.userId, seatId: access.seatId }] : []);
  return {
    schemaVersion: 1,
    id: room.id,
    name: room.name,
    isPublic: room.isPublic,
    hostUserId: room.hostUserId ?? null,
    participants,
    createdAt: room.createdAt,
    endedAt: room.updatedAt,
    winner: room.game.winner,
    winningReason: room.game.winningReason,
    day: room.game.day,
    seed: room.game.seed,
    replayVerified: replayMatches(room),
    actionCount: room.actionHistory.length,
    rules: structuredClone(room.game.rules),
    rulePackage: room.rulePackage ? structuredClone(room.rulePackage) : undefined,
    seats: room.game.seats.map((seat) => {
      const runs = room.modelRuns.filter((run) => run.seatId === seat.id);
      const provider = seat.controller === "llm" ? seat.model?.provider : undefined;
      const model = seat.controller === "llm" ? seat.model?.model : undefined;
      const faction = factionFor(seat.role);
      return {
        seatId: seat.id,
        name: seat.name,
        controller: seat.controller,
        role: seat.role,
        faction,
        result: resultFor(room.game.winner!, faction),
        provider,
        model,
        profileId: provider && model ? modelProfileId(provider, model) : undefined,
        calls: runs.length,
        successfulCalls: runs.filter((run) => run.status === "success").length,
        inputTokens: runs.reduce((sum, run) => sum + (run.inputTokens ?? 0), 0),
        outputTokens: runs.reduce((sum, run) => sum + (run.outputTokens ?? 0), 0),
        latencyMs: runs.reduce((sum, run) => sum + run.latencyMs, 0),
      };
    }),
    publicEvents: structuredClone(room.game.events.filter((event) => event.visibility === "public")),
  };
}
