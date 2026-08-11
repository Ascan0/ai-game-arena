import { describe, expect, it } from "vitest";
import {
  CLASSIC_ROLES,
  advanceRuleBots,
  applyAction,
  createGame,
  getActionRequests,
  projectGame,
  startGame,
} from "./index";
import type { CreateGameSeat, GameAction, GameState } from "./types";

function seats(controller: CreateGameSeat["controller"] = "bot", count = 12): CreateGameSeat[] {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    name: `${(index + 1).toString().padStart(2, "0")}号玩家`,
    controller,
  }));
}

describe("classic 12-seat engine", () => {
  it("deals the classic 预女猎白 role deck deterministically", () => {
    const first = createGame({ seed: "fixed-seed", seats: seats() });
    const second = createGame({ seed: "fixed-seed", seats: seats() });

    expect(first.seats.map((seat) => seat.role)).toEqual(second.seats.map((seat) => seat.role));
    expect(first.seats.map((seat) => seat.role).toSorted()).toEqual(CLASSIC_ROLES.toSorted());
  });

  it("isolates private roles while allowing wolves to recognize teammates", () => {
    const state = startGame(createGame({ seed: "projection", seats: seats() }));
    const wolf = state.seats.find((seat) => seat.role === "wolf");
    expect(wolf).toBeDefined();

    const spectator = projectGame(state, null);
    expect(spectator.seats.every((seat) => seat.role === undefined)).toBe(true);

    const wolfView = projectGame(state, wolf!.id);
    const visibleWolves = wolfView.seats.filter((seat) => seat.role === "wolf");
    expect(visibleWolves).toHaveLength(4);
    expect(wolfView.seats.filter((seat) => seat.role && seat.role !== "wolf")).toHaveLength(0);
  });

  it("applies the sheriff's 1.5 vote weight during exile voting", () => {
    let state = startGame(createGame({ seed: "sheriff-weight", seats: seats() }));
    state = structuredClone(state);
    state.phase = "day_vote";
    state.pendingActions = {};
    state.seats[1].role = "villager";
    state.seats[11].sheriff = true;

    const actions: GameAction[] = [
      { type: "vote", seatId: 1, targetId: null },
      { type: "vote", seatId: 2, targetId: null },
      ...[3, 4, 5, 6, 7].map((seatId) => ({ type: "vote" as const, seatId, targetId: 1 })),
      ...[8, 9, 10, 11, 12].map((seatId) => ({ type: "vote" as const, seatId, targetId: 2 })),
    ];
    for (const action of actions) state = applyAction(state, action);

    expect(state.seats[1].alive).toBe(false);
    expect(state.events.some((event) => event.targetSeatId === 2 && event.type === "vote")).toBe(true);
  });

  it("can complete a deterministic match using local rule bots", () => {
    const started = startGame(createGame({ seed: "bot-match", seats: seats() }));
    const finished = advanceRuleBots(started, 3_000);

    expect(finished.status).toBe("ended");
    expect(finished.winner).not.toBeNull();
    expect(finished.events.at(-1)?.type).toBe("result");
  });

  it("runs a dynamic ten-seat deck without changing the fixed action protocol", () => {
    const roles = ["wolf", "wolf", "wolf", "villager", "villager", "villager", "seer", "witch", "hunter", "fool"] as const;
    const finished = advanceRuleBots(startGame(createGame({ seed: "ten-seat", seats: seats("bot", 10), roles: [...roles] })), 3_000);

    expect(finished.seats).toHaveLength(10);
    expect(finished.status).toBe("ended");
  });

  it("stops automation when a human decision is required", () => {
    const mixedSeats = seats();
    mixedSeats[0] = { ...mixedSeats[0], controller: "human" };
    const state: GameState = advanceRuleBots(startGame(createGame({ seed: "mixed", seats: mixedSeats })), 500);
    const pending = getActionRequests(state);

    expect(state.status).toBe("playing");
    expect(pending.length).toBeGreaterThan(0);
    expect(pending.every((request) => state.seats[request.seatId - 1].controller === "human")).toBe(true);
  });

  it("applies configurable deterministic tie breakers instead of treating rule flags as display-only", () => {
    const base = createGame({
      seed: "custom-tie-rules",
      seats: seats(),
      rules: { wolfTieMeansNoKill: false, exileTieMeansNoExile: false },
    });
    let night = startGame(base);
    const wolves = night.seats.filter((seat) => seat.role === "wolf");
    for (const [index, wolf] of wolves.entries()) {
      night = applyAction(night, { type: "wolf_vote", seatId: wolf.id, targetId: index < 2 ? 1 : 2 });
    }
    expect([1, 2]).toContain(night.night.wolfTarget);
    expect(night.events.some((event) => event.visibility === "wolves" && event.targetSeatId === night.night.wolfTarget)).toBe(true);

    let day = structuredClone(base);
    day.status = "playing";
    day.phase = "day_pk_vote";
    day.dayPkCandidates = [1, 2];
    day.pendingActions = {};
    for (const [index, seatId] of [3, 4, 5, 6, 7, 8, 9, 10, 11, 12].entries()) {
      day = applyAction(day, { type: "vote", seatId, targetId: index < 5 ? 1 : 2 });
    }
    expect(day.events.some((event) => event.message.includes("按规则种子执行确定性裁定"))).toBe(true);
    expect(day.events.some((event) => event.message.includes("成为放逐最高票"))).toBe(true);
  });

  it("locks simultaneous classic actions after the first submission", () => {
    const base = createGame({ seed: "locked-vote", seats: seats("human") });
    let state = structuredClone(base);
    state.status = "playing";
    state.phase = "day_vote";
    state.pendingActions = {};
    state = applyAction(state, { type: "vote", seatId: 1, targetId: 2 });
    const version = state.version;

    expect(() => applyAction(state, { type: "vote", seatId: 1, targetId: 3 })).toThrow("本阶段动作已经提交");
    expect(state.pendingActions[1]).toMatchObject({ targetId: 2 });
    expect(state.version).toBe(version);
  });
});
