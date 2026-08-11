import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { applyAction, chooseBotAction, createGame, createGenericGame, genericRulePackConfig, getActionRequests, startGame, type GameAction } from "@ai-arena/game-core";
import { buildMatchArchive, matchDisplayDay } from "./archive";
import { createMemoryRoomRepository, setRoomRepositoryForTests } from "./repository";
import { getMatchReplay, listMatchHistory, listModelProfiles } from "./service";
import type { MatchArchive, RoomRecord } from "./types";

function completedRoom(isPublic = true, id = "ARCHIVE1"): RoomRecord {
  const initial = createGame({
    id,
    seed: `${id}-seed`,
    seats: Array.from({ length: 12 }, (_, index) => ({
      id: index + 1,
      name: `${index + 1}号`,
      controller: index === 0 ? "llm" as const : "bot" as const,
      model: index === 0 ? { provider: "test-provider", model: "reasoner-v1" } : undefined,
    })),
  });
  let game = startGame(initial);
  const actions: GameAction[] = [];
  for (let step = 0; step < 3_000 && game.status === "playing"; step += 1) {
    const request = getActionRequests(game)[0];
    if (!request) break;
    const action = chooseBotAction(game, request);
    actions.push(action);
    game = applyAction(game, action);
  }
  if (game.status !== "ended") throw new Error("fixture did not finish");
  const now = new Date().toISOString();
  return {
    id,
    revision: 0,
    name: "档案安全测试",
    isPublic,
    hostUserId: "host-user",
    hostTokenHash: "",
    access: [{ seatId: 1, userId: "seat-user", inviteTokenHash: null, seatTokenHash: null }],
    game,
    modelCredentials: [],
    modelRuns: [{ seatId: 1, provider: "test-provider", model: "reasoner-v1", latencyMs: 123, inputTokens: 40, outputTokens: 20, status: "success", createdAt: now }],
    modelBudget: { maxTurns: 300, maxTokens: 2_000_000, turnsStarted: 1, inputTokens: 40, outputTokens: 20 },
    agentMemories: [{ seatId: 1, summary: "PRIVATE_MEMORY_MUST_NOT_LEAK", sourceGameVersion: 1, updatedAt: now }],
    replayInitialGame: initial,
    actionHistory: actions,
    automationBlock: null,
    createdAt: now,
    updatedAt: now,
  };
}

async function storeArchive(room: RoomRecord): Promise<MatchArchive> {
  const repository = createMemoryRoomRepository();
  setRoomRepositoryForTests(repository);
  await repository.create(room);
  room.revision += 1;
  const archive = buildMatchArchive(room);
  if (!archive) throw new Error("archive was not built");
  await repository.save(room, 0, null, archive);
  return archive;
}

describe("sanitized match archives and model statistics", () => {
  beforeEach(() => vi.stubEnv("NODE_ENV", "test"));

  it("stores only public events and never carries credentials, memory or raw actions", async () => {
    const room = completedRoom();
    const archive = await storeArchive(room);
    const serialized = JSON.stringify(archive);
    expect(archive.replayVerified).toBe(true);
    expect(archive.publicEvents.every((event) => event.visibility === "public")).toBe(true);
    expect(serialized).not.toContain("PRIVATE_MEMORY_MUST_NOT_LEAK");
    expect(serialized).not.toContain("agentMemories");
    expect(serialized).not.toContain("actionHistory");
    expect(serialized).not.toContain("modelCredentials");
  });

  it("protects private replay access and returns a user's own seat result", async () => {
    await storeArchive(completedRoom(false));
    await expect(getMatchReplay("ARCHIVE1")).rejects.toThrow("无复盘权限");
    await expect(getMatchReplay("ARCHIVE1", "seat-user")).resolves.toMatchObject({ id: "ARCHIVE1", isPublic: false });
    const history = await listMatchHistory({ scope: "mine", actorUserId: "seat-user", limit: 20 });
    expect(history.matches[0]?.myResults).toHaveLength(1);
    expect(JSON.stringify(history)).not.toContain("seat-user");
  });

  it("counts only verified public archives in model profiles", async () => {
    const room = completedRoom(true);
    const archive = await storeArchive(room);
    const repository = createMemoryRoomRepository();
    setRoomRepositoryForTests(repository);
    const publicRoom = completedRoom(true, "PUBLIC02");
    const privateRoom = completedRoom(false, "PRIVATE2");
    await repository.create(publicRoom);
    await repository.create(privateRoom);
    publicRoom.revision = 1;
    privateRoom.revision = 1;
    await repository.save(publicRoom, 0, null, { ...archive, id: publicRoom.id, isPublic: true });
    await repository.save(privateRoom, 0, null, { ...archive, id: privateRoom.id, isPublic: false });
    const profiles = await listModelProfiles();
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).toMatchObject({ provider: "test-provider", model: "reasoner-v1", games: 1, calls: 1 });
  });

  it("stores generic referee metadata and keeps legacy terminal rounds inside the match boundary", () => {
    const config = genericRulePackConfig("negotiation", 2);
    config.blueprint.limits.maxRounds = 2;
    const initial = createGenericGame({
      id: "GENERIC1",
      seed: "generic-archive",
      config,
      seats: [
        { id: 1, name: "甲", controller: "bot" },
        { id: 2, name: "乙", controller: "bot" },
      ],
    });
    let game = startGame(initial);
    const actions: GameAction[] = [];
    while (game.status === "playing") {
      const request = getActionRequests(game)[0];
      if (!request) throw new Error("generic fixture has no action");
      const action = chooseBotAction(game, request);
      actions.push(action);
      game = applyAction(game, action);
    }
    const now = new Date().toISOString();
    const room: RoomRecord = {
      id: "GENERIC1",
      revision: 0,
      name: "通用档案测试",
      isPublic: true,
      hostUserId: "host-user",
      hostTokenHash: "",
      access: [],
      game,
      modelCredentials: [],
      modelRuns: [],
      modelBudget: { maxTurns: 100, maxTokens: 100_000, turnsStarted: 0, inputTokens: 0, outputTokens: 0 },
      agentMemories: [],
      replayInitialGame: initial,
      actionHistory: actions,
      automationBlock: null,
      createdAt: now,
      updatedAt: now,
    };
    const archive = buildMatchArchive(room)!;

    expect(archive).toMatchObject({
      gameKind: "strategy",
      day: 2,
      generic: { adapter: "strategy-v1", maxRounds: 2, finalRound: 2 },
    });
    expect(matchDisplayDay({ ...archive, generic: undefined, day: 3 })).toBe(2);
  });

  it("preserves archives during expiry cleanup but deletes them on an explicit room deletion", async () => {
    const room = completedRoom(true);
    room.updatedAt = "2026-01-01T00:00:00.000Z";
    const archive = buildMatchArchive(room)!;
    const repository = createMemoryRoomRepository();
    setRoomRepositoryForTests(repository);
    await repository.create(room);
    room.revision = 1;
    await repository.save(room, 0, null, archive);
    await repository.cleanupExpired(new Date("2026-01-10T00:00:00.000Z"));
    expect(await repository.get(room.id)).toBeNull();
    expect(await repository.getMatchArchive(room.id)).not.toBeNull();

    const next = completedRoom(true, "ARCHIVE2");
    await repository.create(next);
    next.revision = 1;
    const nextArchive = buildMatchArchive(next)!;
    await repository.save(next, 0, null, nextArchive);
    await repository.delete(next.id);
    expect(await repository.getMatchArchive(next.id)).toBeNull();
  });
});
