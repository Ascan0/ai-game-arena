import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createGame } from "@ai-arena/game-core";
import { GET } from "../../app/api/rooms/[roomId]/events/route";
import { publishRoomRevision, resetRoomEventsForTests } from "./events";
import { createMemoryRoomRepository, setRoomRepositoryForTests } from "./repository";
import type { RoomRecord } from "./types";

function roomRecord(isPublic: boolean): RoomRecord {
  const now = new Date().toISOString();
  return {
    id: "ROOMTEST",
    revision: 7,
    name: "stream test",
    isPublic,
    hostUserId: "host-user",
    hostTokenHash: "",
    access: [],
    game: createGame({
      id: "ROOMTEST",
      seats: Array.from({ length: 12 }, (_, index) => ({ id: index + 1, name: `${index + 1}`, controller: "bot" })),
    }),
    modelCredentials: [],
    modelRuns: [],
    modelBudget: { maxTurns: 300, maxTokens: 2_000_000, turnsStarted: 0, inputTokens: 0, outputTokens: 0 },
    agentMemories: [],
    replayInitialGame: null,
    actionHistory: [],
    processedMutationIds: [],
    automationBlock: null,
    createdAt: now,
    updatedAt: now,
  };
}

describe("room SSE route", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("DATABASE_URL", "");
    setRoomRepositoryForTests(createMemoryRoomRepository());
    resetRoomEventsForTests();
  });

  it("opens a non-buffered private-cache event stream containing only a cursor", async () => {
    const repository = createMemoryRoomRepository();
    setRoomRepositoryForTests(repository);
    await repository.create(roomRecord(true));
    const controller = new AbortController();
    const response = await GET(new Request("https://arena.example/api/rooms/ROOMTEST/events?after=6", {
      signal: controller.signal,
    }), { params: Promise.resolve({ roomId: "ROOMTEST" }) });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("x-accel-buffering")).toBe("no");
    const reader = response.body!.getReader();
    const first = await reader.read();
    const frame = new TextDecoder().decode(first.value);
    expect(frame).toContain("event: ready");
    expect(frame).toContain('"revision":7');
    expect(frame).toContain('"viewerMode":"spectator"');
    expect(frame).not.toMatch(/role|credential|api.?key/i);
    publishRoomRevision("ROOMTEST", 8);
    const changed = await reader.read();
    const changedFrame = new TextDecoder().decode(changed.value);
    expect(changedFrame).toContain("event: room");
    expect(changedFrame).toContain('"revision":8');
    controller.abort();
    await reader.cancel();
  });

  it("rejects anonymous subscriptions to private rooms", async () => {
    const repository = createMemoryRoomRepository();
    setRoomRepositoryForTests(repository);
    await repository.create(roomRecord(false));
    const response = await GET(new Request("https://arena.example/api/rooms/ROOMTEST/events"), {
      params: Promise.resolve({ roomId: "ROOMTEST" }),
    });
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: "无房间访问权限" });
  });
});
