import "server-only";
import postgres from "postgres";
import type { RoomRecord, RoomRepository } from "./types";

class MemoryRoomRepository implements RoomRepository {
  readonly kind = "memory" as const;
  private readonly rooms = new Map<string, RoomRecord>();

  async create(room: RoomRecord): Promise<void> {
    if (this.rooms.has(room.id)) throw new Error("房间编号冲突");
    this.rooms.set(room.id, structuredClone(room));
  }

  async get(id: string): Promise<RoomRecord | null> {
    const room = this.rooms.get(id);
    return room ? structuredClone(room) : null;
  }

  async save(room: RoomRecord, expectedRevision: number): Promise<void> {
    const current = this.rooms.get(room.id);
    if (!current || current.revision !== expectedRevision) throw new Error("ROOM_VERSION_CONFLICT");
    this.rooms.set(room.id, structuredClone(room));
  }

  async listPublic(limit: number): Promise<RoomRecord[]> {
    return [...this.rooms.values()]
      .filter((room) => room.isPublic)
      .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((room) => structuredClone(room));
  }
}

class PostgresRoomRepository implements RoomRepository {
  readonly kind = "postgres" as const;
  private initialized = false;
  private readonly sql;

  constructor(url: string) {
    this.sql = postgres(url, { max: 5, idle_timeout: 20, connect_timeout: 10 });
  }

  private async initialize(): Promise<void> {
    if (this.initialized) return;
    await this.sql`
      create table if not exists game_rooms (
        id text primary key,
        revision integer not null,
        is_public boolean not null default true,
        status text not null,
        created_at timestamptz not null,
        updated_at timestamptz not null,
        payload jsonb not null
      )
    `;
    await this.sql`create index if not exists game_rooms_public_created_idx on game_rooms (is_public, created_at desc)`;
    this.initialized = true;
  }

  async create(room: RoomRecord): Promise<void> {
    await this.initialize();
    await this.sql`
      insert into game_rooms (id, revision, is_public, status, created_at, updated_at, payload)
      values (${room.id}, ${room.revision}, ${room.isPublic}, ${room.game.status}, ${room.createdAt}, ${room.updatedAt}, ${this.sql.json(room as never)})
    `;
  }

  async get(id: string): Promise<RoomRecord | null> {
    await this.initialize();
    const rows = await this.sql<{ payload: RoomRecord }[]>`select payload from game_rooms where id = ${id} limit 1`;
    return rows[0]?.payload ?? null;
  }

  async save(room: RoomRecord, expectedRevision: number): Promise<void> {
    await this.initialize();
    const rows = await this.sql`
      update game_rooms
      set revision = ${room.revision}, is_public = ${room.isPublic}, status = ${room.game.status},
          updated_at = ${room.updatedAt}, payload = ${this.sql.json(room as never)}
      where id = ${room.id} and revision = ${expectedRevision}
      returning id
    `;
    if (rows.length !== 1) throw new Error("ROOM_VERSION_CONFLICT");
  }

  async listPublic(limit: number): Promise<RoomRecord[]> {
    await this.initialize();
    const rows = await this.sql<{ payload: RoomRecord }[]>`
      select payload from game_rooms where is_public = true order by created_at desc limit ${limit}
    `;
    return rows.map((row) => row.payload);
  }
}

const globalRooms = globalThis as typeof globalThis & { __aiArenaRoomRepository?: RoomRepository };

export function getRoomRepository(): RoomRepository {
  if (!globalRooms.__aiArenaRoomRepository) {
    globalRooms.__aiArenaRoomRepository = process.env.DATABASE_URL
      ? new PostgresRoomRepository(process.env.DATABASE_URL)
      : new MemoryRoomRepository();
  }
  return globalRooms.__aiArenaRoomRepository;
}
