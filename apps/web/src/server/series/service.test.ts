import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { modelProfileId } from "../rooms/archive";
import { createMemoryRoomRepository, setRoomRepositoryForTests } from "../rooms/repository";
import type { MatchArchive } from "../rooms/types";
import { createMemorySeriesRepository, setSeriesRepositoryForTests } from "./repository";
import { advanceSeries, createSeries, deleteSeries, getSeries, listRuleRatings } from "./service";
import type { SeriesRecord } from "./types";

const owner = "user-series-owner";

function entrants() {
  return Array.from({ length: 12 }, (_, index) => ({
    name: `${index + 1}号评测智能体`,
    provider: "openai",
    model: `benchmark-model-${index + 1}`,
    temperature: 0.4 + index * 0.01,
    strategy: index % 2 ? "重视票型" : "重视发言矛盾",
    apiKey: `series-secret-key-${index + 1}`,
  }));
}

function options() {
  return {
    name: "十二模型公平评测",
    description: "规则版本隔离的自动系列赛",
    isPublic: true,
    format: "faction-3" as const,
    maxModelTurns: 300,
    maxModelTokens: 2_000_000,
    entrants: entrants(),
  };
}

function archiveFor(record: SeriesRecord, roundIndex: number, roomId: string): MatchArchive {
  const round = record.rounds[roundIndex];
  const entrantMap = new Map(record.entrants.map((entrant) => [entrant.id, entrant]));
  return {
    schemaVersion: 1,
    id: roomId,
    name: `${record.name} · 第 ${round.round} 局`,
    isPublic: record.isPublic,
    hostUserId: owner,
    participants: [],
    createdAt: record.createdAt,
    endedAt: new Date(Date.now() + 1_000).toISOString(),
    winner: "good",
    winningReason: "测试归档",
    day: 3,
    seed: "redacted-after-game",
    replayVerified: true,
    actionCount: 42,
    rules: { maxDays: 10, witchSelfSave: "first-night", wolfTieMeansNoKill: true, exileTieMeansNoExile: true, allowWolfSelfDestruct: true },
    rulePackage: record.rulePackage,
    series: { id: record.id, round: round.round, format: record.format },
    seats: round.assignments.map((assignment) => {
      const entrant = entrantMap.get(assignment.entrantId)!;
      const result = assignment.faction === "good" ? "win" as const : "loss" as const;
      return {
        seatId: assignment.seatId,
        name: entrant.name,
        controller: "llm" as const,
        role: assignment.role,
        faction: assignment.faction,
        result,
        provider: entrant.provider,
        model: entrant.model,
        profileId: modelProfileId(entrant.provider, entrant.model),
        calls: 4,
        successfulCalls: 4,
        inputTokens: 100,
        outputTokens: 50,
        latencyMs: 400,
      };
    }),
    publicEvents: [],
  };
}

describe("series service", () => {
  let seriesRepository = createMemorySeriesRepository();
  let roomRepository = createMemoryRoomRepository();

  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("ROOM_STORAGE_FILE", "");
    vi.stubEnv("SERIES_STORAGE_FILE", "");
    seriesRepository = createMemorySeriesRepository();
    roomRepository = createMemoryRoomRepository();
    setSeriesRepositoryForTests(seriesRepository);
    setRoomRepositoryForTests(roomRepository);
  });

  afterEach(() => {
    setSeriesRepositoryForTests(undefined);
    setRoomRepositoryForTests(undefined);
    vi.unstubAllEnvs();
  });

  it("encrypts all keys and never returns credentials or future roles", async () => {
    const created = await createSeries(options(), owner);
    expect(created.entrants).toHaveLength(12);
    expect(created.entrants.every((entrant) => !("baseUrl" in entrant))).toBe(true);
    expect(created.rounds).toHaveLength(3);
    expect(created.rounds.every((round) => round.seats === undefined)).toBe(true);
    expect(JSON.stringify(created)).not.toContain("series-secret-key");
    const stored = await seriesRepository.get(created.id);
    expect(JSON.stringify(stored)).not.toContain("series-secret-key");
    expect(stored?.entrants.every((entrant) => entrant.apiKey.ciphertext.length > 10)).toBe(true);
    expect(stored?.rounds.every((round) => /^[a-f0-9]{64}$/.test(round.seed))).toBe(true);
    expect(new Set(stored?.rounds.map((round) => round.seed)).size).toBe(3);
    await expect(getSeries(created.id, "other-user")).resolves.toMatchObject({ isPublic: true, owned: false });
  });

  it("creates a fully configured room and advances only from a verified archive", async () => {
    const created = await createSeries({ ...options(), isPublic: false }, owner);
    const started = await advanceSeries(created.id, owner, created.revision);
    expect(started.status).toBe("running");
    expect(started.rounds[0].status).toBe("playing");
    expect(started.rounds[0].seats?.every((seat) => seat.role === undefined)).toBe(true);
    const roomId = started.rounds[0].roomId!;
    const room = await roomRepository.get(roomId);
    expect(room?.series).toEqual({ id: created.id, round: 1, format: "faction-3" });
    expect(room?.game.status).toBe("playing");
    expect(room?.modelCredentials).toHaveLength(12);
    expect(JSON.stringify(room)).not.toContain("series-secret-key");
    await expect(advanceSeries(created.id, owner, started.revision)).rejects.toThrow("尚未结束");

    const stored = (await seriesRepository.get(created.id))!;
    await roomRepository.save(room!, room!.revision, null, archiveFor(stored, 0, roomId));
    const next = await advanceSeries(created.id, owner, started.revision);
    expect(next.completedRounds).toBe(1);
    expect(next.verifiedRounds).toBe(1);
    expect(next.rounds[0].seats?.some((seat) => seat.role === "wolf")).toBe(true);
    expect(next.rounds[1].status).toBe("playing");
  });

  it("uses one deterministic room when the same revision advances concurrently", async () => {
    const created = await createSeries({ ...options(), isPublic: false }, owner);
    const attempts = await Promise.allSettled([
      advanceSeries(created.id, owner, created.revision),
      advanceSeries(created.id, owner, created.revision),
    ]);
    expect(attempts.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(1);
    expect(attempts.filter((attempt) => attempt.status === "rejected")).toHaveLength(1);
    const stored = await seriesRepository.get(created.id);
    const roomId = stored?.rounds[0].roomId;
    expect(roomId).toMatch(/^[A-F0-9]{8}$/);
    expect(roomId && await roomRepository.get(roomId)).toMatchObject({
      series: { id: created.id, round: 1, format: "faction-3" },
    });
  });

  it("computes public ratings in the exact rule-version bucket", async () => {
    const created = await createSeries(options(), owner);
    const record = (await seriesRepository.get(created.id))!;
    record.rounds[0].status = "completed";
    record.rounds[0].winner = "good";
    record.rounds[0].replayVerified = true;
    record.rounds[0].endedAt = new Date().toISOString();
    record.status = "running";
    record.revision = 1;
    await seriesRepository.save(record, 0);
    const ratings = await listRuleRatings({ id: "builtin-classic-werewolf-12", version: 1 });
    expect(ratings).toHaveLength(12);
    expect(ratings.every((rating) => rating.rating.games === 1 && rating.provisional)).toBe(true);
    expect(await listRuleRatings({ id: "builtin-classic-werewolf-12", version: 2 })).toEqual([]);
  });

  it("deletes the series and every generated room with its encrypted credentials", async () => {
    const created = await createSeries({ ...options(), isPublic: false }, owner);
    const started = await advanceSeries(created.id, owner, created.revision);
    const roomId = started.rounds[0].roomId!;
    await deleteSeries(created.id, owner, started.revision);
    await expect(getSeries(created.id, owner)).rejects.toThrow("不存在");
    expect(await roomRepository.get(roomId)).toBeNull();
  });
});
