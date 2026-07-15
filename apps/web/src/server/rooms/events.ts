import "server-only";
import { createHash } from "node:crypto";
import { RateLimitError } from "../security";

export type RoomChange =
  | { kind: "changed"; revision: number }
  | { kind: "deleted" };

type RoomChangeListener = (change: RoomChange) => void;

interface RoomEventState {
  listeners: Map<string, Set<RoomChangeListener>>;
  actorConnections: Map<string, number>;
  roomConnections: Map<string, number>;
  totalConnections: number;
}

const globalEvents = globalThis as typeof globalThis & { __aiArenaRoomEvents?: RoomEventState };

function state(): RoomEventState {
  globalEvents.__aiArenaRoomEvents ??= {
    listeners: new Map(),
    actorConnections: new Map(),
    roomConnections: new Map(),
    totalConnections: 0,
  };
  return globalEvents.__aiArenaRoomEvents;
}

export function publishRoomRevision(roomId: string, revision: number): void {
  const listeners = state().listeners.get(roomId);
  if (!listeners) return;
  for (const listener of [...listeners]) listener({ kind: "changed", revision });
}

export function publishRoomDeleted(roomId: string): void {
  const listeners = state().listeners.get(roomId);
  if (!listeners) return;
  for (const listener of [...listeners]) listener({ kind: "deleted" });
}

export function subscribeToRoom(roomId: string, listener: RoomChangeListener): () => void {
  const events = state();
  const listeners = events.listeners.get(roomId) ?? new Set<RoomChangeListener>();
  listeners.add(listener);
  events.listeners.set(roomId, listeners);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    listeners.delete(listener);
    if (listeners.size === 0) events.listeners.delete(roomId);
  };
}

export function streamActorKey(request: Request, userId?: string | null): string {
  if (userId) return `user:${userId}`;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",", 1)[0]?.trim().slice(0, 80) ?? "unknown";
  const userAgent = request.headers.get("user-agent")?.slice(0, 160) ?? "unknown";
  return `guest:${createHash("sha256").update(`${forwarded}\n${userAgent}`).digest("hex").slice(0, 24)}`;
}

export function acquireRoomStream(roomId: string, actorKey: string): () => void {
  const events = state();
  const actorCount = events.actorConnections.get(actorKey) ?? 0;
  const roomCount = events.roomConnections.get(roomId) ?? 0;
  if (actorCount >= 4 || roomCount >= 100 || events.totalConnections >= 500) {
    throw new RateLimitError(10);
  }
  events.actorConnections.set(actorKey, actorCount + 1);
  events.roomConnections.set(roomId, roomCount + 1);
  events.totalConnections += 1;
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    const nextActorCount = (events.actorConnections.get(actorKey) ?? 1) - 1;
    const nextRoomCount = (events.roomConnections.get(roomId) ?? 1) - 1;
    if (nextActorCount <= 0) events.actorConnections.delete(actorKey);
    else events.actorConnections.set(actorKey, nextActorCount);
    if (nextRoomCount <= 0) events.roomConnections.delete(roomId);
    else events.roomConnections.set(roomId, nextRoomCount);
    events.totalConnections = Math.max(0, events.totalConnections - 1);
  };
}

export function resetRoomEventsForTests(): void {
  if (process.env.NODE_ENV !== "test") throw new Error("仅测试环境可重置实时事件状态");
  globalEvents.__aiArenaRoomEvents = undefined;
}
