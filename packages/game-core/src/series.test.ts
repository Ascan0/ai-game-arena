import { describe, expect, it } from "vitest";
import { CLASSIC_ROLES, createGame } from "./engine";
import { coverageForEntrant, createFairSeriesSchedule, updateGlicko2 } from "./series";

const entrants = Array.from({ length: 12 }, (_, index) => `agent-${index + 1}`);

describe("fair series schedule", () => {
  it("gives every entrant one wolf, one villager and one special role in three rounds", () => {
    const rounds = createFairSeriesSchedule(entrants, "faction-3", "faction-cycle");
    expect(rounds).toHaveLength(3);
    for (const entrant of entrants) {
      const coverage = coverageForEntrant(rounds, entrant);
      expect(coverage.factions).toEqual({ wolves: 1, good: 2 });
      expect(coverage.roles.wolf).toBe(1);
      expect(coverage.roles.villager).toBe(1);
      expect(coverage.roles.seer + coverage.roles.witch + coverage.roles.hunter + coverage.roles.fool).toBe(1);
      expect(new Set(coverage.seats).size).toBe(3);
    }
  });

  it("covers every seat and the complete classic role multiset in twelve rounds", () => {
    const rounds = createFairSeriesSchedule(entrants, "roles-12", "full-cycle");
    for (const entrant of entrants) {
      const coverage = coverageForEntrant(rounds, entrant);
      expect(coverage.seats).toEqual(Array.from({ length: 12 }, (_, index) => index + 1));
      expect(coverage.roles).toEqual({ wolf: 4, villager: 4, seer: 1, witch: 1, hunter: 1, fool: 1 });
    }
    for (const round of rounds) {
      expect(round.assignments.map((item) => item.role).toSorted()).toEqual(CLASSIC_ROLES.toSorted());
    }
  });

  it("lets the server inject a validated secret role assignment into a game", () => {
    const round = createFairSeriesSchedule(entrants, "roles-12", "server-only-roles")[0];
    const game = createGame({
      seats: round.assignments.map((item) => ({ id: item.seatId, name: item.entrantId, controller: "llm" })),
      roles: round.assignments.map((item) => item.role),
    });
    expect(game.seats.map((seat) => seat.role)).toEqual(round.assignments.map((item) => item.role));
    expect(() => createGame({
      seats: round.assignments.map((item) => ({ id: item.seatId, name: item.entrantId, controller: "llm" })),
      roles: Array.from({ length: 12 }, () => "wolf"),
    })).toThrow("显式角色表");
  });
});

describe("Glicko-2", () => {
  it("matches the published reference calculation", () => {
    const updated = updateGlicko2(
      { rating: 1500, deviation: 200, volatility: 0.06, games: 0 },
      [
        { opponent: { rating: 1400, deviation: 30, volatility: 0.06, games: 1 }, score: 1 },
        { opponent: { rating: 1550, deviation: 100, volatility: 0.06, games: 1 }, score: 0 },
        { opponent: { rating: 1700, deviation: 300, volatility: 0.06, games: 1 }, score: 0 },
      ],
    );
    expect(updated.rating).toBeCloseTo(1464.06, 1);
    expect(updated.deviation).toBeCloseTo(151.52, 1);
    expect(updated.volatility).toBeCloseTo(0.059996, 4);
    expect(updated.games).toBe(1);
  });
});
