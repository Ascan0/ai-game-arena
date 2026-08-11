import { beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

vi.mock("server-only", () => ({}));

import { createGame } from "@ai-arena/game-core";
import { createFileRoomRepository, createMemoryRoomRepository } from "./repository";
import type { RoomRecord } from "./types";

function roomRecord(): RoomRecord {
  const now = new Date().toISOString();
  return {
    id: "ROOMTEST",
    revision: 0,
    name: "queue test",
    isPublic: false,
    hostTokenHash: "host",
    access: [],
    game: createGame({
      id: "ROOMTEST",
      seats: Array.from({ length: 12 }, (_, index) => ({ id: index + 1, name: `${index + 1}`, controller: "human" })),
    }),
    modelCredentials: [],
    modelRuns: [],
    modelBudget: { maxTurns: 300, maxTokens: 2_000_000, turnsStarted: 0, inputTokens: 0, outputTokens: 0 },
    agentMemories: [],
    replayInitialGame: null,
    actionHistory: [],
    automationBlock: null,
    createdAt: now,
    updatedAt: now,
  };
}

describe("durable automation repository contract", () => {
  beforeEach(() => vi.stubEnv("NODE_ENV", "test"));

  it("commits a room revision and its next model job atomically", async () => {
    const repository = createMemoryRoomRepository();
    const room = roomRecord();
    await repository.create(room);
    room.revision = 1;
    const job = { id: "ROOMTEST:1:2", roomId: room.id, seatId: 2, expectedGameVersion: 1 };

    await expect(repository.save(room, 7, job)).rejects.toThrow("ROOM_VERSION_CONFLICT");
    expect(await repository.queueDepth()).toBe(0);

    await repository.save(room, 0, job);
    expect(await repository.queueDepth()).toBe(1);
    const claimed = await repository.claimJob("worker-a", 90_000);
    expect(claimed).toMatchObject({ ...job, status: "running", attempts: 1, leaseOwner: "worker-a" });
    expect(await repository.claimJob("worker-b", 90_000)).toBeNull();
  });

  it("reclaims expired leases and allows an explicit retry after failure", async () => {
    const repository = createMemoryRoomRepository();
    const room = roomRecord();
    const job = { id: "ROOMTEST:1:2", roomId: room.id, seatId: 2, expectedGameVersion: 1 };
    await repository.create(room, job);

    const first = await repository.claimJob("worker-a", -1);
    expect(first?.attempts).toBe(1);
    const reclaimed = await repository.claimJob("worker-b", 90_000);
    expect(reclaimed?.attempts).toBe(2);
    await repository.failJob(job.id, "worker-b", "safe failure");
    expect(await repository.queueDepth()).toBe(0);

    await repository.enqueue(job);
    const retried = await repository.claimJob("worker-c", 90_000);
    expect(retried).toMatchObject({ status: "running", attempts: 1, leaseOwner: "worker-c" });
    await repository.completeJob(job.id, "worker-c");
    expect(await repository.queueDepth()).toBe(0);
  });

  it("renews only the current owner's lease and prevents premature reclaim", async () => {
    const repository = createMemoryRoomRepository();
    const room = roomRecord();
    const job = { id: "ROOMTEST:1:2", roomId: room.id, seatId: 2, expectedGameVersion: 1 };
    await repository.create(room, job);

    expect(await repository.claimJob("worker-a", 50)).toMatchObject({ leaseOwner: "worker-a" });
    expect(await repository.renewJobLease(job.id, "worker-b", 90_000)).toBe(false);
    expect(await repository.renewJobLease(job.id, "worker-a", 90_000)).toBe(true);
    expect(await repository.claimJob("worker-b", 90_000)).toBeNull();

    await repository.completeJob(job.id, "worker-a");
    expect(await repository.renewJobLease(job.id, "worker-a", 90_000)).toBe(false);
  });

  it("expires abandoned rooms and cascades their queued work", async () => {
    const repository = createMemoryRoomRepository();
    const room = roomRecord();
    room.updatedAt = "2026-01-01T00:00:00.000Z";
    const job = { id: "ROOMTEST:1:2", roomId: room.id, seatId: 2, expectedGameVersion: 1 };
    await repository.create(room, job);
    expect(await repository.cleanupExpired(new Date("2026-01-03T00:00:00.000Z"))).toBe(1);
    expect(await repository.get(room.id)).toBeNull();
    expect(await repository.queueDepth()).toBe(0);
  });

  it("restores rooms and queued jobs from an atomic file snapshot", async () => {
    const directory = await mkdtemp(join(tmpdir(), "ai-arena-repository-"));
    const path = join(directory, "state.json");
    try {
      const first = createFileRoomRepository(path);
      const room = roomRecord();
      const job = { id: "ROOMTEST:1:2", roomId: room.id, seatId: 2, expectedGameVersion: 1 };
      await first.create(room, job);

      const restored = createFileRoomRepository(path);
      expect(await restored.get(room.id)).toMatchObject({ id: room.id, revision: 0 });
      expect(await restored.queueDepth()).toBe(1);
      expect(await restored.claimJob("restored-worker", 90_000)).toMatchObject({ id: job.id, seatId: 2 });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
