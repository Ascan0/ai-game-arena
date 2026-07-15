import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { clearModelSeat, configureModelSeat, createRoom, getRoomView, joinRoom, rotateSeatInvite, submitRoomAction } from "./service";
import { createMemoryRoomRepository, setRoomRepositoryForTests } from "./repository";
import { chooseBotAction, createGame, getActionRequests, startGame } from "@ai-arena/game-core";

const HOST_USER_ID = "host-user";

describe("room model credential boundary", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("MODEL_CREDENTIALS_KEY", "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY");
    vi.stubEnv("DATABASE_URL", "");
    setRoomRepositoryForTests(createMemoryRoomRepository());
  });

  it("returns configuration status to the host without returning plaintext or ciphertext credentials", async () => {
    const created = await createRoom({
      name: "credential-response-test",
      hostName: "host",
      humanCount: 1,
      llmCount: 11,
      isPublic: false,
    }, HOST_USER_ID);
    const apiKey = "sk-test-response-boundary";
    await configureModelSeat(created.roomId, HOST_USER_ID, 2, {
      provider: "openai",
      model: "test-model",
      apiKey,
      temperature: 0.5,
    });

    const response = await getRoomView(created.roomId, HOST_USER_ID);
    const serialized = JSON.stringify(response);
    expect(response.modelConfigurations.find((item) => item.seatId === 2)?.configured).toBe(true);
    expect(serialized).not.toContain(apiKey);
    expect(serialized).not.toContain("ciphertext");
    expect(serialized).not.toContain("authTag");

    await clearModelSeat(created.roomId, HOST_USER_ID, 2);
    const cleared = await getRoomView(created.roomId, HOST_USER_ID);
    expect(cleared.modelConfigurations.find((item) => item.seatId === 2)?.configured).toBe(false);
  });

  it("binds host and invited seats to server-side users and restores their private views", async () => {
    const created = await createRoom({
      name: "membership-test",
      hostName: "host",
      humanCount: 2,
      llmCount: 10,
      isPublic: false,
    }, HOST_USER_ID);
    const invitation = await rotateSeatInvite(created.roomId, HOST_USER_ID, 2);
    await joinRoom(created.roomId, "guest-user", invitation.inviteToken, "guest");

    const hostView = await getRoomView(created.roomId, HOST_USER_ID);
    const guestView = await getRoomView(created.roomId, "guest-user");
    expect(hostView).toMatchObject({ isHost: true, viewerSeatId: 1, inviteAvailableSeatIds: [] });
    expect(guestView).toMatchObject({ isHost: false, viewerSeatId: 2 });
    await expect(configureModelSeat(created.roomId, "guest-user", 3, {
      provider: "openai",
      model: "test-model",
      apiKey: "sk-test-membership",
      temperature: 0.5,
    })).rejects.toThrow("无房主权限");
  });

  it("deduplicates a retried human action by its durable mutation id", async () => {
    const repository = createMemoryRoomRepository();
    setRoomRepositoryForTests(repository);
    const initial = createGame({
      id: "MUTATE01",
      seed: "mutation-test",
      seats: Array.from({ length: 12 }, (_, index) => ({ id: index + 1, name: `${index + 1}`, controller: "human" as const })),
    });
    const game = startGame(initial);
    const request = getActionRequests(game)[0];
    const action = chooseBotAction(game, request);
    const now = new Date().toISOString();
    await repository.create({
      id: game.id,
      revision: 0,
      name: "mutation",
      isPublic: false,
      hostUserId: "actor",
      hostTokenHash: "",
      access: game.seats.map((seat) => ({
        seatId: seat.id,
        userId: seat.id === request.seatId ? "actor" : null,
        lastSeenAt: seat.id === request.seatId ? now : undefined,
        inviteTokenHash: null,
        seatTokenHash: null,
      })),
      game,
      modelCredentials: [],
      modelRuns: [],
      modelBudget: { maxTurns: 300, maxTokens: 2_000_000, turnsStarted: 0, inputTokens: 0, outputTokens: 0 },
      agentMemories: [],
      replayInitialGame: initial,
      actionHistory: [],
      processedMutationIds: [],
      automationBlock: null,
      createdAt: now,
      updatedAt: now,
    });

    await submitRoomAction(game.id, "actor", action, game.version, "19feae82-b2f0-4ebd-a469-86e01e1893af");
    await submitRoomAction(game.id, "actor", action, game.version, "19feae82-b2f0-4ebd-a469-86e01e1893af");
    expect((await repository.get(game.id))?.actionHistory).toHaveLength(1);
  });
});
