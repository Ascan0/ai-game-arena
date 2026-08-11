import "server-only";
import { createHash, randomBytes } from "node:crypto";
import {
  CLASSIC_RULE_PACK_ID,
  DEFAULT_GLICKO2_RATING,
  coverageForEntrant,
  createFairSeriesSchedule,
  updateGlicko2,
  type Faction,
  type Glicko2Rating,
  type Role,
} from "@ai-arena/game-core";
import { decryptSeriesApiKey, encryptSeriesApiKey } from "../model-credentials";
import { validateProviderConfig } from "../model-config";
import { modelProfileId } from "../rooms/archive";
import { getRoomRepository } from "../rooms/repository";
import { createAutomatedSeriesRoom, deleteRoom } from "../rooms/service";
import type { MatchArchive, MatchResult } from "../rooms/types";
import { resolveRulePackageForRoom } from "../rules/service";
import type { RulePackageReference } from "../rules/types";
import { getSeriesRepository } from "./repository";
import type {
  CreateSeriesOptions,
  RuleRatingEntry,
  SeriesEntrantRecord,
  SeriesEntrantStanding,
  SeriesRecord,
  SeriesResponse,
  SeriesRoundRecord,
  SeriesRoundView,
} from "./types";

const EMPTY_ROLES: Record<Role, number> = { wolf: 0, villager: 0, seer: 0, witch: 0, hunter: 0, fool: 0 };

function seriesId(): string {
  return `SER${randomBytes(6).toString("hex").toUpperCase()}`;
}

function roundRoomId(id: string, round: number): string {
  return createHash("sha256").update(`${id}:${round}:room`).digest("hex").slice(0, 8).toUpperCase();
}

function cleanText(value: string, label: string, max: number): string {
  const cleaned = value.trim();
  if (!cleaned || cleaned.length > max || /[\r\n]/.test(cleaned)) throw new Error(`${label}格式不正确`);
  return cleaned;
}

function ruleKey(reference: RulePackageReference): string {
  return `${reference.id}@${reference.version}`;
}

function resultFor(winner: MatchArchive["winner"], faction: Faction): MatchResult {
  if (winner === "draw") return "draw";
  return winner === faction ? "win" : "loss";
}

function scoreFor(result: MatchResult): 0 | 0.5 | 1 {
  return result === "win" ? 1 : result === "draw" ? 0.5 : 0;
}

function cloneDefaultRating(): Glicko2Rating {
  return { ...DEFAULT_GLICKO2_RATING };
}

function computeStandings(record: SeriesRecord): SeriesEntrantStanding[] {
  const state = new Map(record.entrants.map((entrant) => [entrant.id, {
    entrantId: entrant.id,
    games: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    rating: cloneDefaultRating(),
    completedRoles: { ...EMPTY_ROLES },
    completedSeats: [] as number[],
  }]));
  for (const round of record.rounds) {
    if (round.status !== "completed" || !round.winner || !round.replayVerified) continue;
    const before = new Map([...state].map(([id, item]) => [id, { ...item.rating }]));
    for (const assignment of round.assignments) {
      const item = state.get(assignment.entrantId);
      if (!item) continue;
      const result = resultFor(round.winner, assignment.faction);
      const opponents = round.assignments.filter((other) => other.faction !== assignment.faction);
      item.rating = updateGlicko2(item.rating, opponents.map((opponent) => ({
        opponent: before.get(opponent.entrantId) ?? cloneDefaultRating(),
        score: scoreFor(result),
      })));
      item.games += 1;
      item.wins += result === "win" ? 1 : 0;
      item.draws += result === "draw" ? 1 : 0;
      item.losses += result === "loss" ? 1 : 0;
      item.completedRoles[assignment.role] += 1;
      item.completedSeats.push(assignment.seatId);
    }
  }
  return record.entrants.map((entrant) => {
    const current = state.get(entrant.id)!;
    const target = coverageForEntrant(record.rounds, entrant.id);
    return {
      ...current,
      targetRoles: target.roles,
      targetSeats: target.seats,
      completedSeats: current.completedSeats.toSorted((left, right) => left - right),
    };
  }).toSorted((left, right) => right.rating.rating - left.rating.rating || left.entrantId.localeCompare(right.entrantId));
}

function roundView(round: SeriesRoundRecord): SeriesRoundView {
  const seats = round.status === "scheduled" ? undefined : round.assignments.map((assignment) => ({
    seatId: assignment.seatId,
    entrantId: assignment.entrantId,
    role: round.status === "completed" ? assignment.role : undefined,
    result: round.status === "completed" && round.winner ? resultFor(round.winner, assignment.faction) : undefined,
  }));
  return {
    round: round.round,
    status: round.status,
    roomId: round.roomId,
    winner: round.winner,
    replayVerified: round.replayVerified,
    endedAt: round.endedAt,
    seats,
  };
}

function response(record: SeriesRecord, actorUserId?: string | null): SeriesResponse {
  return {
    id: record.id,
    revision: record.revision,
    name: record.name,
    description: record.description,
    isPublic: record.isPublic,
    status: record.status,
    format: record.format,
    rulePackage: structuredClone(record.rulePackage),
    entrants: record.entrants.map((entrant) => ({
      id: entrant.id,
      name: entrant.name,
      provider: entrant.provider,
      model: entrant.model,
      temperature: entrant.temperature,
      configured: true,
      hasStrategy: Boolean(entrant.strategy),
    })),
    rounds: record.rounds.map(roundView),
    standings: computeStandings(record),
    completedRounds: record.rounds.filter((round) => round.status === "completed").length,
    verifiedRounds: record.rounds.filter((round) => round.status === "completed" && round.replayVerified).length,
    owned: Boolean(actorUserId && actorUserId === record.ownerUserId),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function validateEntrants(options: CreateSeriesOptions, id: string): SeriesEntrantRecord[] {
  if (options.entrants.length !== 12) throw new Error("系列赛必须配置 12 名智能体");
  const profiles = new Set<string>();
  return options.entrants.map((input, index) => {
    const endpoint = validateProviderConfig(input.provider, input.baseUrl);
    const model = cleanText(input.model, "模型名称", 120);
    const profile = `${endpoint.provider}\0${model}`;
    if (profiles.has(profile)) throw new Error("系列赛中的提供商与模型组合必须唯一");
    profiles.add(profile);
    const apiKey = input.apiKey.trim();
    if (apiKey.length < 8 || apiKey.length > 1_000 || /[\r\n]/.test(apiKey)) throw new Error("API Key 格式不正确");
    const entrantId = `A${String(index + 1).padStart(2, "0")}`;
    return {
      id: entrantId,
      name: cleanText(input.name, "智能体名称", 40),
      provider: endpoint.provider,
      model,
      temperature: input.temperature,
      baseUrl: endpoint.baseUrl,
      strategy: input.strategy?.trim().slice(0, 500) || undefined,
      apiKey: encryptSeriesApiKey(apiKey, id, entrantId),
    };
  });
}

export async function createSeries(options: CreateSeriesOptions, actorUserId: string): Promise<SeriesResponse> {
  const id = seriesId();
  const entrants = validateEntrants(options, id);
  const resolvedRule = options.rulePackage ? await resolveRulePackageForRoom(actorUserId, options.rulePackage) : null;
  if (resolvedRule && resolvedRule.playerCount !== 12) throw new Error("公平系列赛当前只支持 12 人玩法；动态人数玩法可用于普通房间");
  const selectedRule = resolvedRule?.reference
    ?? { id: "builtin-classic-werewolf-12", version: 1, base: CLASSIC_RULE_PACK_ID, name: "经典预女猎白" };
  const schedule = createFairSeriesSchedule(entrants.map((entrant) => entrant.id), options.format, randomBytes(32).toString("hex"));
  const now = new Date().toISOString();
  const record: SeriesRecord = {
    schemaVersion: 1,
    id,
    revision: 0,
    ownerUserId: actorUserId,
    name: cleanText(options.name, "系列赛名称", 60),
    description: options.description?.trim().slice(0, 400) ?? "",
    isPublic: options.isPublic,
    status: "ready",
    format: options.format,
    rulePackage: selectedRule,
    entrants,
    rounds: schedule.map((round) => ({
      ...round,
      // The schedule seed must never become the public replay seed. Each room
      // gets an independent random seed so a finished replay cannot reveal
      // any future role assignment.
      seed: randomBytes(32).toString("hex"),
      status: "scheduled",
    })),
    maxModelTurns: options.maxModelTurns,
    maxModelTokens: options.maxModelTokens,
    createdAt: now,
    updatedAt: now,
  };
  await getSeriesRepository().create(record);
  return response(record, actorUserId);
}

export async function getSeries(id: string, actorUserId?: string | null): Promise<SeriesResponse> {
  const record = await getSeriesRepository().get(id);
  if (!record) throw new Error("系列赛不存在");
  if (!record.isPublic && record.ownerUserId !== actorUserId) throw new Error("无系列赛权限");
  return response(record, actorUserId);
}

export async function listSeries(actorUserId: string | null, scope: "mine" | "public"): Promise<SeriesResponse[]> {
  const records = scope === "mine"
    ? actorUserId ? await getSeriesRepository().listByOwner(actorUserId, 20) : []
    : await getSeriesRepository().listPublic(20);
  return records.map((record) => response(record, actorUserId));
}

function customRuleReference(reference: RulePackageReference): { id: string; version: number } | undefined {
  return reference.id.startsWith("RULE") ? { id: reference.id, version: reference.version } : undefined;
}

export async function advanceSeries(id: string, actorUserId: string, expectedRevision: number): Promise<SeriesResponse> {
  const repository = getSeriesRepository();
  const current = await repository.get(id);
  if (!current) throw new Error("系列赛不存在");
  if (current.ownerUserId !== actorUserId) throw new Error("无系列赛权限");
  if (current.revision !== expectedRevision) throw new Error("SERIES_VERSION_CONFLICT");
  if (current.status === "completed") throw new Error("系列赛已经完成");
  const record = structuredClone(current);
  const playing = record.rounds.find((round) => round.status === "playing");
  if (playing) {
    const archive = playing.roomId ? await getRoomRepository().getMatchArchive(playing.roomId) : null;
    if (!archive) throw new Error("当前系列赛对局尚未结束");
    if (archive.series?.id !== record.id || archive.series.round !== playing.round) throw new Error("系列赛对局归属校验失败");
    if (!archive.replayVerified) throw new Error("复盘校验未通过，不能计入系列赛");
    playing.status = "completed";
    playing.winner = archive.winner;
    playing.replayVerified = true;
    playing.endedAt = archive.endedAt;
  }
  const next = record.rounds.find((round) => round.status === "scheduled");
  if (!next) {
    record.status = "completed";
  } else {
    const entrants = new Map(record.entrants.map((entrant) => [entrant.id, entrant]));
    const created = await createAutomatedSeriesRoom({
      roomId: roundRoomId(record.id, next.round),
      seriesId: record.id,
      round: next.round,
      format: record.format,
      seriesName: record.name,
      isPublic: record.isPublic,
      seed: next.seed,
      seats: next.assignments.map((assignment) => {
        const entrant = entrants.get(assignment.entrantId);
        if (!entrant) throw new Error("系列赛智能体配置不存在");
        return {
          entrantId: entrant.id,
          seatId: assignment.seatId,
          name: entrant.name,
          role: assignment.role,
          provider: entrant.provider,
          model: entrant.model,
          apiKey: decryptSeriesApiKey(entrant.apiKey, record.id, entrant.id),
          baseUrl: entrant.baseUrl,
          temperature: entrant.temperature,
          strategy: entrant.strategy,
        };
      }),
      rulePackage: customRuleReference(record.rulePackage),
      maxModelTurns: record.maxModelTurns,
      maxModelTokens: record.maxModelTokens,
    }, actorUserId);
    next.status = "playing";
    next.roomId = created.roomId;
    record.status = "running";
  }
  record.revision += 1;
  record.updatedAt = new Date().toISOString();
  await repository.save(record, current.revision);
  return response(record, actorUserId);
}

export async function deleteSeries(id: string, actorUserId: string, expectedRevision: number): Promise<void> {
  const repository = getSeriesRepository();
  const record = await repository.get(id);
  if (!record) throw new Error("系列赛不存在");
  if (record.ownerUserId !== actorUserId) throw new Error("无系列赛权限");
  if (record.revision !== expectedRevision) throw new Error("SERIES_VERSION_CONFLICT");
  for (const roomId of record.rounds.flatMap((round) => round.roomId ? [round.roomId] : [])) {
    await deleteRoom(roomId, actorUserId);
  }
  await repository.delete(id, expectedRevision);
}

interface MutableGlobalRating {
  entry: RuleRatingEntry;
  entrantId: string;
}

export async function listRuleRatings(rule?: { id: string; version: number }): Promise<RuleRatingEntry[]> {
  const records = (await getSeriesRepository().listPublic(200))
    .filter((record) => !rule || (record.rulePackage.id === rule.id && record.rulePackage.version === rule.version))
    .toSorted((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
  const buckets = new Map<string, Map<string, MutableGlobalRating>>();
  for (const record of records) {
    const bucket = buckets.get(ruleKey(record.rulePackage)) ?? new Map<string, MutableGlobalRating>();
    buckets.set(ruleKey(record.rulePackage), bucket);
    const byEntrant = new Map(record.entrants.map((entrant) => {
      const profileId = modelProfileId(entrant.provider, entrant.model);
      const current = bucket.get(profileId) ?? {
        entrantId: entrant.id,
        entry: {
          profileId,
          provider: entrant.provider,
          model: entrant.model,
          rulePackage: structuredClone(record.rulePackage),
          rating: cloneDefaultRating(),
          wins: 0,
          draws: 0,
          losses: 0,
          provisional: true,
        },
      };
      bucket.set(profileId, current);
      return [entrant.id, current] as const;
    }));
    for (const round of record.rounds) {
      if (round.status !== "completed" || !round.winner || !round.replayVerified) continue;
      const before = new Map([...bucket].map(([profileId, item]) => [profileId, { ...item.entry.rating }]));
      for (const assignment of round.assignments) {
        const current = byEntrant.get(assignment.entrantId);
        if (!current) continue;
        const result = resultFor(round.winner, assignment.faction);
        const opponents = round.assignments.filter((other) => other.faction !== assignment.faction);
        current.entry.rating = updateGlicko2(current.entry.rating, opponents.flatMap((opponent) => {
          const item = byEntrant.get(opponent.entrantId);
          return item ? [{ opponent: before.get(item.entry.profileId) ?? cloneDefaultRating(), score: scoreFor(result) }] : [];
        }));
        current.entry.wins += result === "win" ? 1 : 0;
        current.entry.draws += result === "draw" ? 1 : 0;
        current.entry.losses += result === "loss" ? 1 : 0;
        current.entry.provisional = current.entry.rating.games < 6;
      }
    }
  }
  return [...buckets.values()].flatMap((bucket) => [...bucket.values()].map((item) => item.entry))
    .toSorted((left, right) => ruleKey(left.rulePackage).localeCompare(ruleKey(right.rulePackage))
      || right.rating.rating - left.rating.rating
      || left.profileId.localeCompare(right.profileId));
}
