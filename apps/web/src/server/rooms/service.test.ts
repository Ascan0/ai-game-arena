import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { clearModelSeat, configureModelSeat, createRoom, getRoomView, joinRoom, rotateSeatInvite, submitRoomAction } from "./service";
import { createMemoryRoomRepository, setRoomRepositoryForTests } from "./repository";
import { chooseBotAction, createGame, getActionRequests, startGame } from "@ai-arena/game-core";
import type { RoomRecord } from "./types";

const HOST_USER_ID = "host-user";

describe("room model credential boundary", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("MODEL_CREDENTIALS_KEY", "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("PLATFORM_LLM_API_KEY", "");
    vi.stubEnv("PLATFORM_LLM_PROVIDER", "");
    vi.stubEnv("PLATFORM_LLM_MODEL", "");
    setRoomRepositoryForTests(createMemoryRoomRepository());
  });

  it("creates route-safe eight-character room identifiers", async () => {
    const created = await createRoom({
      name: "route-id-test",
      hostName: "host",
      humanCount: 1,
      llmCount: 11,
      isPublic: true,
    }, HOST_USER_ID);
    expect(created.roomId).toMatch(/^[A-Z0-9]{8}$/);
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

  it("stores a platform selection without persisting or returning the platform API key", async () => {
    const platformKey = "platform-secret-never-persisted";
    vi.stubEnv("PLATFORM_LLM_API_KEY", platformKey);
    vi.stubEnv("PLATFORM_LLM_PROVIDER", "openai");
    vi.stubEnv("PLATFORM_LLM_MODEL", "platform-test-model");
    const repository = createMemoryRoomRepository();
    setRoomRepositoryForTests(repository);
    const created = await createRoom({
      name: "platform-credential-test",
      hostName: "host",
      humanCount: 1,
      llmCount: 11,
      isPublic: false,
    }, HOST_USER_ID);

    await configureModelSeat(created.roomId, HOST_USER_ID, 2, {
      source: "platform",
      temperature: 0.3,
      strategy: "稳健决策",
    });

    const response = await getRoomView(created.roomId, HOST_USER_ID);
    expect(response.platformModel).toMatchObject({ available: true, provider: "openai", model: "platform-test-model" });
    expect(response.modelConfigurations.find((item) => item.seatId === 2)).toMatchObject({ source: "platform", configured: true });
    const stored = await repository.get(created.roomId);
    expect(stored?.modelCredentials[0]).not.toHaveProperty("apiKey");
    expect(JSON.stringify({ response, stored })).not.toContain(platformKey);
  });

  it("refuses platform mode when the service provider has not configured a model", async () => {
    const created = await createRoom({ name: "no-platform", hostName: "host", humanCount: 1, llmCount: 11, isPublic: false }, HOST_USER_ID);
    await expect(configureModelSeat(created.roomId, HOST_USER_ID, 2, {
      source: "platform",
      temperature: 0.7,
    })).rejects.toThrow("平台模型服务尚未配置");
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

  it("blocks room-id enumeration for private rooms while allowing their bound members", async () => {
    const created = await createRoom({
      name: "private-access-test",
      hostName: "host",
      humanCount: 1,
      llmCount: 11,
      isPublic: false,
    }, HOST_USER_ID);
    await expect(getRoomView(created.roomId, "unrelated-user")).rejects.toThrow("无房间访问权限");
    await expect(getRoomView(created.roomId)).rejects.toThrow("无房间访问权限");
    await expect(getRoomView(created.roomId, HOST_USER_ID)).resolves.toMatchObject({ viewerMode: "host", viewerSeatId: 1 });
  });

  it("gives public spectators a projection without private roles, actions, logs, or credentials", async () => {
    const repository = createMemoryRoomRepository();
    setRoomRepositoryForTests(repository);
    const initial = createGame({
      id: "SPECTATE",
      seats: Array.from({ length: 12 }, (_, index) => ({ id: index + 1, name: `${index + 1}`, controller: "bot" as const })),
    });
    const game = startGame(initial);
    const now = new Date().toISOString();
    const room: RoomRecord = {
      id: game.id,
      revision: 4,
      name: "public spectator test",
      isPublic: true,
      hostUserId: "host",
      hostTokenHash: "",
      access: [],
      game,
      modelCredentials: [],
      modelRuns: [{ seatId: 2, provider: "private-provider", model: "private-model", latencyMs: 1, status: "success", createdAt: now }],
      modelBudget: { maxTurns: 300, maxTokens: 2_000_000, turnsStarted: 1, inputTokens: 20, outputTokens: 10 },
      agentMemories: [{ seatId: 2, summary: "private reasoning", sourceGameVersion: game.version, updatedAt: now }],
      replayInitialGame: initial,
      actionHistory: [],
      processedMutationIds: [],
      automationBlock: null,
      createdAt: now,
      updatedAt: now,
    };
    await repository.create(room);

    const response = await getRoomView(room.id, "spectator-user");
    const serialized = JSON.stringify(response);
    expect(response).toMatchObject({ revision: 4, viewerMode: "spectator", viewerSeatId: null, isHost: false });
    expect(response.view.actionRequest).toBeNull();
    expect(response.view.privateFacts).toEqual([]);
    expect(response.view.seats.every((seat) => seat.role === undefined)).toBe(true);
    expect(response.view.events.every((event) => event.visibility === "public")).toBe(true);
    expect(response.modelConfigurations).toEqual([]);
    expect(response.modelRuns).toEqual([]);
    expect(response.modelBudget).toBeNull();
    expect(serialized).not.toContain("private reasoning");
    expect(serialized).not.toContain("private-provider");
    expect(serialized).not.toContain("spectator-boundary");
  });

  it("deduplicates a retried human action by its durable mutation id", async () => {
    const repository = createMemoryRoomRepository();
    setRoomRepositoryForTests(repository);
    const initial = createGame({
      id: "MUTATE01",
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
