import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const completeTurn = vi.fn(async (input: { request: import("@ai-arena/game-core").ActionRequest; profile: { provider: string; model: string } }) => {
  const { request, profile } = input;
  const targetId = request.allowedTargets[0] ?? null;
  const action: import("@ai-arena/game-core").GameAction = (() => {
    switch (request.type) {
      case "wolf_vote": return { type: request.type, seatId: request.seatId, targetId };
      case "seer_check": return { type: request.type, seatId: request.seatId, targetId };
      case "witch_action": return { type: request.type, seatId: request.seatId, choice: "pass" };
      case "sheriff_nominate": return { type: request.type, seatId: request.seatId, run: false };
      case "sheriff_vote": return { type: request.type, seatId: request.seatId, targetId };
      case "speak": return { type: request.type, seatId: request.seatId, text: "测试发言" };
      case "vote": return { type: request.type, seatId: request.seatId, targetId };
      case "hunter_shoot": return { type: request.type, seatId: request.seatId, targetId: null };
      case "badge_transfer": return { type: request.type, seatId: request.seatId, targetId: null };
    }
  })();
  return {
    action,
    rawText: "{}",
    provider: profile.provider,
    model: profile.model,
    latencyMs: 12,
    usage: { inputTokens: 100, outputTokens: 20 },
    memory: "怀疑03号，需要继续核对其票型。",
  };
});

vi.mock("@ai-arena/model-gateway", () => ({
  createModelGateway: () => ({ completeTurn }),
}));

import {
  configureModelSeat,
  createRoom,
  getRoomView,
  processAutomationJob,
  startRoom,
  updateModelBudget,
} from "./service";
import { createMemoryRoomRepository, setRoomRepositoryForTests } from "./repository";

const HOST_USER_ID = "automation-host";

describe("background model turns", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("MODEL_CREDENTIALS_KEY", "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY");
    setRoomRepositoryForTests(createMemoryRoomRepository());
    completeTurn.mockClear();
  });

  it("persists a model turn and its usage without a browser advance request", async () => {
    const created = await createRoom({
      name: "background-test",
      hostName: "host",
      humanCount: 1,
      llmCount: 11,
      isPublic: false,
      seed: "background-seed",
    }, HOST_USER_ID);
    for (let seatId = 2; seatId <= 12; seatId += 1) {
      await configureModelSeat(created.roomId, HOST_USER_ID, seatId, {
        provider: "openai",
        model: "test-model",
        apiKey: "sk-test-background",
        temperature: 0.4,
      });
    }
    await startRoom(created.roomId, HOST_USER_ID);
    // The room service uses the injected repository; fetch it through the public getter.
    const { getRoomRepository } = await import("./repository");
    const activeRepository = getRoomRepository();
    const job = await activeRepository.claimJob("test-worker", 90_000);
    expect(job).not.toBeNull();
    await processAutomationJob(job!, "test-worker");

    const view = await getRoomView(created.roomId, HOST_USER_ID);
    expect(completeTurn).toHaveBeenCalledTimes(1);
    expect(view.modelRuns.at(-1)).toMatchObject({
      status: "success",
      latencyMs: 12,
      inputTokens: 100,
      outputTokens: 20,
    });
    const stored = await activeRepository.get(created.roomId);
    expect(stored?.agentMemories).toContainEqual(expect.objectContaining({ seatId: job!.seatId, summary: expect.stringContaining("核对") }));
    expect(JSON.stringify(view)).not.toContain("怀疑03号");
    expect(stored?.actionHistory).toHaveLength(1);
    expect(activeRepository.kind).toBe("memory");
  });

  it("discards a leased response job when the game version has moved on", async () => {
    const repository = createMemoryRoomRepository();
    setRoomRepositoryForTests(repository);
    const now = new Date().toISOString();
    await repository.create({
      id: "STALEJOB",
      revision: 0,
      name: "stale",
      isPublic: false,
      hostUserId: HOST_USER_ID,
      hostTokenHash: "x",
      access: [],
      game: {
        ...(await import("@ai-arena/game-core")).createGame({
          id: "STALEJOB",
          seats: Array.from({ length: 12 }, (_, index) => ({ id: index + 1, name: `${index + 1}`, controller: "human" })),
        }),
        version: 3,
      },
      modelCredentials: [],
      modelRuns: [],
      modelBudget: { maxTurns: 300, maxTokens: 2_000_000, turnsStarted: 0, inputTokens: 0, outputTokens: 0 },
      agentMemories: [],
      replayInitialGame: null,
      actionHistory: [],
      automationBlock: null,
      createdAt: now,
      updatedAt: now,
    }, { id: "STALEJOB:2:1", roomId: "STALEJOB", seatId: 1, expectedGameVersion: 2 });
    const job = await repository.claimJob("test-worker", 90_000);
    await processAutomationJob(job!, "test-worker");
    expect(completeTurn).not.toHaveBeenCalled();
    expect(await repository.queueDepth()).toBe(0);
  });

  it("reserves the room budget before calling a provider and resumes only after the host raises it", async () => {
    const created = await createRoom({
      name: "budget-test",
      hostName: "host",
      humanCount: 1,
      llmCount: 11,
      isPublic: false,
      seed: "budget-seed",
      maxModelTurns: 10,
      maxModelTokens: 10_000,
    }, HOST_USER_ID);
    for (let seatId = 2; seatId <= 12; seatId += 1) {
      await configureModelSeat(created.roomId, HOST_USER_ID, seatId, {
        provider: "openai",
        model: "test-model",
        apiKey: "sk-test-budget",
        temperature: 0.4,
      });
    }
    await startRoom(created.roomId, HOST_USER_ID);
    const { getRoomRepository } = await import("./repository");
    const repository = getRoomRepository();
    const room = await repository.get(created.roomId);
    room!.modelBudget.turnsStarted = 10;
    room!.revision += 1;
    await repository.save(room!, room!.revision - 1);

    const job = await repository.claimJob("budget-worker", 90_000);
    await processAutomationJob(job!, "budget-worker");
    let view = await getRoomView(created.roomId, HOST_USER_ID);
    expect(completeTurn).not.toHaveBeenCalled();
    expect(view.automation.blocked?.message).toBe("房间模型调用预算已耗尽");
    expect(await repository.queueDepth()).toBe(0);

    await updateModelBudget(created.roomId, HOST_USER_ID, 11, 20_000);
    view = await getRoomView(created.roomId, HOST_USER_ID);
    expect(view.automation.blocked).toBeNull();
    expect(view.modelBudget).toMatchObject({ maxTurns: 11, maxTokens: 20_000, turnsStarted: 10 });
    expect(await repository.queueDepth()).toBe(1);
  });
});
