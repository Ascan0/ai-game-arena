import { optionalAuth } from "@/server/auth/http";
import { apiError, parseRoomId } from "@/server/http";
import {
  acquireRoomStream,
  streamActorKey,
  subscribeToRoom,
  type RoomChange,
} from "@/server/rooms/events";
import { getRoomStreamCursor } from "@/server/rooms/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const encoder = new TextEncoder();

function cursorFrom(request: Request): number | null {
  const url = new URL(request.url);
  const raw = request.headers.get("last-event-id") ?? url.searchParams.get("after");
  if (!raw || !/^\d{1,12}$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

function eventFrame(event: string, data: object, id?: number): Uint8Array {
  return encoder.encode(`${id === undefined ? "" : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function GET(request: Request, context: { params: Promise<{ roomId: string }> }) {
  let releaseCapacity: (() => void) | undefined;
  try {
    const auth = await optionalAuth(request);
    const { roomId: rawRoomId } = await context.params;
    const roomId = parseRoomId(rawRoomId);
    const initial = await getRoomStreamCursor(roomId, auth?.userId);
    releaseCapacity = acquireRoomStream(roomId, streamActorKey(request, auth?.userId));
    const requestedCursor = cursorFrom(request);

    let cleanup = () => releaseCapacity?.();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        let checking = false;
        let lastRevision = Math.min(requestedCursor ?? initial.revision, initial.revision);
        const timers: {
          poll?: ReturnType<typeof setInterval>;
          heartbeat?: ReturnType<typeof setInterval>;
        } = {};

        const close = () => {
          if (closed) return;
          closed = true;
          if (timers.poll) clearInterval(timers.poll);
          if (timers.heartbeat) clearInterval(timers.heartbeat);
          unsubscribe();
          releaseCapacity?.();
          releaseCapacity = undefined;
          try { controller.close(); } catch { /* 流可能已经由客户端取消。 */ }
        };

        const sendChange = (change: RoomChange) => {
          if (closed) return;
          try {
            if (change.kind === "deleted") {
              controller.enqueue(eventFrame("unavailable", { reason: "房间已结束服务" }));
              close();
              return;
            }
            if (change.revision <= lastRevision) return;
            lastRevision = change.revision;
            controller.enqueue(eventFrame("room", { revision: change.revision }, change.revision));
          } catch {
            close();
          }
        };

        const unsubscribe = subscribeToRoom(roomId, sendChange);

        const checkRevision = async () => {
          if (closed || checking) return;
          checking = true;
          try {
            const current = await getRoomStreamCursor(roomId, auth?.userId);
            sendChange({ kind: "changed", revision: current.revision });
          } catch {
            sendChange({ kind: "deleted" });
          } finally {
            checking = false;
          }
        };

        controller.enqueue(eventFrame("ready", {
          revision: initial.revision,
          viewerMode: initial.viewerMode,
        }, initial.revision));
        lastRevision = initial.revision;
        void checkRevision();
        timers.poll = setInterval(() => void checkRevision(), 4_000);
        timers.heartbeat = setInterval(() => {
          if (closed) return;
          try { controller.enqueue(encoder.encode(`: heartbeat ${Date.now()}\n\n`)); } catch { close(); }
        }, 15_000);
        request.signal.addEventListener("abort", close, { once: true });
        cleanup = close;
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-store, no-transform, private",
        "Content-Encoding": "identity",
        "X-Accel-Buffering": "no",
        "X-Content-Type-Options": "nosniff",
        "Vary": "Cookie",
      },
    });
  } catch (error) {
    releaseCapacity?.();
    return apiError(error);
  }
}
