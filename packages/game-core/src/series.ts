import { CLASSIC_ROLES } from "./engine";
import { seededShuffle } from "./random";
import type { Faction, Role } from "./types";

export type SeriesFormat = "faction-3" | "roles-12";

export interface SeriesSeatAssignment {
  entrantId: string;
  seatId: number;
  role: Role;
  faction: Faction;
}

export interface SeriesRoundPlan {
  round: number;
  seed: string;
  assignments: SeriesSeatAssignment[];
}

export interface SeriesCoverage {
  seats: number[];
  roles: Record<Role, number>;
  factions: Record<Faction, number>;
}

export interface Glicko2Rating {
  rating: number;
  deviation: number;
  volatility: number;
  games: number;
}

export interface Glicko2Result {
  opponent: Glicko2Rating;
  score: 0 | 0.5 | 1;
}

export const DEFAULT_GLICKO2_RATING: Glicko2Rating = Object.freeze({
  rating: 1500,
  deviation: 350,
  volatility: 0.06,
  games: 0,
});

function factionForRole(role: Role): Faction {
  return role === "wolf" ? "wolves" : "good";
}

function assertEntrants(entrantIds: readonly string[]): void {
  if (entrantIds.length !== 12) throw new Error("公平系列赛必须正好包含 12 名智能体");
  if (new Set(entrantIds).size !== 12 || entrantIds.some((id) => !id.trim())) {
    throw new Error("系列赛智能体 ID 必须非空且唯一");
  }
}

export function createFairSeriesSchedule(
  entrantIds: readonly string[],
  format: SeriesFormat,
  schedulingSeed: string,
): SeriesRoundPlan[] {
  assertEntrants(entrantIds);
  if (!schedulingSeed) throw new Error("系列赛调度种子不能为空");
  const roundCount = format === "roles-12" ? 12 : 3;
  const roleShifts = format === "roles-12" ? Array.from({ length: 12 }, (_, index) => index) : [0, 4, 8];
  const seatShifts = [...roleShifts];
  const roleEntrants = seededShuffle(entrantIds, `${schedulingSeed}:role-entrants`);
  const seatEntrants = seededShuffle(entrantIds, `${schedulingSeed}:seat-entrants`);
  const shuffledRoleShifts = seededShuffle(roleShifts, `${schedulingSeed}:role-rounds`);
  const shuffledSeatShifts = seededShuffle(seatShifts, `${schedulingSeed}:seat-rounds`);

  return Array.from({ length: roundCount }, (_, roundIndex) => {
    const rolesByEntrant = new Map<string, Role>();
    const seatsByEntrant = new Map<string, number>();
    for (let index = 0; index < 12; index += 1) {
      rolesByEntrant.set(roleEntrants[index], CLASSIC_ROLES[(index + shuffledRoleShifts[roundIndex]) % 12]);
      seatsByEntrant.set(seatEntrants[index], ((index + shuffledSeatShifts[roundIndex]) % 12) + 1);
    }
    const assignments = entrantIds.map((entrantId) => {
      const role = rolesByEntrant.get(entrantId);
      const seatId = seatsByEntrant.get(entrantId);
      if (!role || !seatId) throw new Error("系列赛调度生成失败");
      return { entrantId, seatId, role, faction: factionForRole(role) };
    }).toSorted((left, right) => left.seatId - right.seatId);
    return {
      round: roundIndex + 1,
      seed: `${schedulingSeed}:game:${roundIndex + 1}`,
      assignments,
    };
  });
}

export function coverageForEntrant(rounds: readonly SeriesRoundPlan[], entrantId: string): SeriesCoverage {
  const coverage: SeriesCoverage = {
    seats: [],
    roles: { wolf: 0, villager: 0, seer: 0, witch: 0, hunter: 0, fool: 0 },
    factions: { wolves: 0, good: 0 },
  };
  for (const round of rounds) {
    const assignment = round.assignments.find((item) => item.entrantId === entrantId);
    if (!assignment) throw new Error("系列赛轮次缺少智能体分配");
    coverage.seats.push(assignment.seatId);
    coverage.roles[assignment.role] += 1;
    coverage.factions[assignment.faction] += 1;
  }
  coverage.seats.sort((left, right) => left - right);
  return coverage;
}

const GLICKO_SCALE = 173.7178;

function scaleRating(rating: Glicko2Rating): { mu: number; phi: number } {
  return { mu: (rating.rating - 1500) / GLICKO_SCALE, phi: rating.deviation / GLICKO_SCALE };
}

function g(phi: number): number {
  return 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
}

function expected(mu: number, opponentMu: number, opponentPhi: number): number {
  return 1 / (1 + Math.exp(-g(opponentPhi) * (mu - opponentMu)));
}

function updatedVolatility(phi: number, delta: number, variance: number, sigma: number, tau: number): number {
  const epsilon = 0.000001;
  const alpha = Math.log(sigma * sigma);
  const f = (x: number) => {
    const exponential = Math.exp(x);
    const numerator = exponential * (delta * delta - phi * phi - variance - exponential);
    const denominator = 2 * (phi * phi + variance + exponential) ** 2;
    return numerator / denominator - (x - alpha) / (tau * tau);
  };
  let a = alpha;
  let b: number;
  if (delta * delta > phi * phi + variance) {
    b = Math.log(delta * delta - phi * phi - variance);
  } else {
    let k = 1;
    while (f(alpha - k * tau) < 0) k += 1;
    b = alpha - k * tau;
  }
  let fa = f(a);
  let fb = f(b);
  while (Math.abs(b - a) > epsilon) {
    const c = a + ((a - b) * fa) / (fb - fa);
    const fc = f(c);
    if (fc * fb <= 0) {
      a = b;
      fa = fb;
    } else {
      fa /= 2;
    }
    b = c;
    fb = fc;
  }
  return Math.exp(a / 2);
}

export function updateGlicko2(
  current: Glicko2Rating,
  results: readonly Glicko2Result[],
  tau = 0.5,
): Glicko2Rating {
  const { mu, phi } = scaleRating(current);
  if (results.length === 0) {
    const phiStar = Math.sqrt(phi * phi + current.volatility * current.volatility);
    return { ...current, deviation: Math.min(350, phiStar * GLICKO_SCALE) };
  }
  const scaled = results.map((result) => ({ ...scaleRating(result.opponent), score: result.score }));
  const variance = 1 / scaled.reduce((sum, result) => {
    const estimate = expected(mu, result.mu, result.phi);
    return sum + g(result.phi) ** 2 * estimate * (1 - estimate);
  }, 0);
  const improvement = variance * scaled.reduce((sum, result) => (
    sum + g(result.phi) * (result.score - expected(mu, result.mu, result.phi))
  ), 0);
  const volatility = updatedVolatility(phi, improvement, variance, current.volatility, tau);
  const phiStar = Math.sqrt(phi * phi + volatility * volatility);
  const nextPhi = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / variance);
  const nextMu = mu + nextPhi * nextPhi * scaled.reduce((sum, result) => (
    sum + g(result.phi) * (result.score - expected(mu, result.mu, result.phi))
  ), 0);
  return {
    rating: 1500 + GLICKO_SCALE * nextMu,
    deviation: GLICKO_SCALE * nextPhi,
    volatility,
    games: current.games + 1,
  };
}
