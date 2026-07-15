import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { applyAction, chooseBotAction, createGame, getActionRequests, startGame, type GameAction } from "@ai-arena/game-core";
import { createMemoryRoomRepository, setRoomRepositoryForTests } from "./repository";
import { getRoomReplay } from "./service";
import { hashToken } from "./tokens";
import type { RoomRecord } from "./types";

function finishedRoom(isPublic = true): RoomRecord {
  const initial = createGame({
    id: "REPLAY01",
    seed: "replay-room-seed",
    seats: Array.from({ length: 12 }, (_, index) => ({ id: index + 1, name: `${index + 1}号`, controller: "bot" as const })),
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
    id: game.id,
    revision: 0,
    name: "复盘测试",
    isPublic,
    hostUserId: "host-user",
    hostTokenHash: hashToken("host-token"),
    access: [],
    game,
    modelCredentials: [],
    modelRuns: [],
    modelBudget: { maxTurns: 300, maxTokens: 2_000_000, turnsStarted: 0, inputTokens: 0, outputTokens: 0 },
    agentMemories: [{ seatId: 2, summary: "绝不能进入复盘导出", sourceGameVersion: 2, updatedAt: now }],
    replayInitialGame: initial,
    actionHistory: actions,
    automationBlock: null,
    createdAt: now,
    updatedAt: now,
  };
}

describe("safe room replay export", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    setRoomRepositoryForTests(createMemoryRoomRepository());
  });

  it("verifies a completed game while keeping actions host-only and memories private", async () => {
    const { getRoomRepository } = await import("./repository");
    await getRoomRepository().create(finishedRoom());

    const publicReplay = await getRoomReplay("REPLAY01");
    expect(publicReplay.replayVerified).toBe(true);
    expect(publicReplay.actionCount).toBeGreaterThan(0);
    expect(publicReplay.actions).toBeUndefined();
    expect(publicReplay.view.seats.every((seat) => seat.role)).toBe(true);
    expect(JSON.stringify(publicReplay)).not.toContain("绝不能进入复盘导出");

    const hostReplay = await getRoomReplay("REPLAY01", "host-user");
    expect(hostReplay.actions).toHaveLength(hostReplay.actionCount);
    expect(JSON.stringify(hostReplay)).not.toContain("agentMemories");
  });

  it("requires room membership for a private replay", async () => {
    const { getRoomRepository } = await import("./repository");
    await getRoomRepository().create(finishedRoom(false));
    await expect(getRoomReplay("REPLAY01")).rejects.toThrow("无复盘权限");
    await expect(getRoomReplay("REPLAY01", "host-user")).resolves.toMatchObject({ replayVerified: true });
  });
});
