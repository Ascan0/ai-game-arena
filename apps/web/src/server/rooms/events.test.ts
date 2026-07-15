import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  acquireRoomStream,
  publishRoomDeleted,
  publishRoomRevision,
  resetRoomEventsForTests,
  streamActorKey,
  subscribeToRoom,
} from "./events";

describe("room realtime event boundary", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    resetRoomEventsForTests();
  });

  it("publishes only revision and deletion signals to subscribed room listeners", () => {
    const received: unknown[] = [];
    const unsubscribe = subscribeToRoom("ROOMTEST", (change) => received.push(change));
    publishRoomRevision("OTHER", 9);
    publishRoomRevision("ROOMTEST", 3);
    publishRoomDeleted("ROOMTEST");
    unsubscribe();
    publishRoomRevision("ROOMTEST", 4);

    expect(received).toEqual([
      { kind: "changed", revision: 3 },
      { kind: "deleted" },
    ]);
    expect(JSON.stringify(received)).not.toMatch(/role|credential|api.?key/i);
  });

  it("limits concurrent streams per actor and releases capacity idempotently", () => {
    const releases = Array.from({ length: 4 }, () => acquireRoomStream("ROOMTEST", "user:viewer"));
    expect(() => acquireRoomStream("ROOMTEST", "user:viewer")).toThrow("请求过于频繁");
    releases[0]();
    releases[0]();
    const replacement = acquireRoomStream("ROOMTEST", "user:viewer");
    replacement();
    releases.slice(1).forEach((release) => release());
  });

  it("uses a stable opaque fingerprint for anonymous viewers", () => {
    const request = new Request("https://arena.example/api/rooms/ROOMTEST/events", {
      headers: { "x-forwarded-for": "203.0.113.7", "user-agent": "Browser Secret Detail" },
    });
    const key = streamActorKey(request);
    expect(key).toMatch(/^guest:[a-f0-9]{24}$/);
    expect(key).not.toContain("203.0.113.7");
    expect(key).not.toContain("Browser");
    expect(streamActorKey(request)).toBe(key);
  });
});
