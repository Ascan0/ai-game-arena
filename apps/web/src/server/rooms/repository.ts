import "server-only";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import postgres from "postgres";
import type { AutomationJob, NewAutomationJob, RoomRecord, RoomRepository } from "./types";

function materializeJob(job: NewAutomationJob): AutomationJob {
  const now = new Date().toISOString();
  return {
    ...job,
    status: "pending",
    attempts: 0,
    availableAt: job.availableAt ?? now,
    createdAt: now,
    updatedAt: now,
  };
}

class MemoryRoomRepository implements RoomRepository {
  readonly kind = "memory" as const;
  private readonly rooms = new Map<string, RoomRecord>();
  private readonly jobs = new Map<string, AutomationJob>();

  async create(room: RoomRecord, job?: NewAutomationJob | null): Promise<void> {
    if (this.rooms.has(room.id)) throw new Error("房间编号冲突");
    this.rooms.set(room.id, structuredClone(room));
    if (job) await this.enqueue(job);
  }

  async get(id: string): Promise<RoomRecord | null> {
    const room = this.rooms.get(id);
    return room ? structuredClone(room) : null;
  }

  async save(room: RoomRecord, expectedRevision: number, job?: NewAutomationJob | null): Promise<void> {
    const current = this.rooms.get(room.id);
    if (!current || current.revision !== expectedRevision) throw new Error("ROOM_VERSION_CONFLICT");
    this.rooms.set(room.id, structuredClone(room));
    if (job) await this.enqueue(job);
  }

  async listPublic(limit: number): Promise<RoomRecord[]> {
    return [...this.rooms.values()]
      .filter((room) => room.isPublic)
      .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((room) => structuredClone(room));
  }

  async enqueue(job: NewAutomationJob): Promise<void> {
    const existing = this.jobs.get(job.id);
    if (existing?.status === "running") return;
    this.jobs.set(job.id, materializeJob(job));
  }

  async claimJob(workerId: string, leaseMs: number): Promise<AutomationJob | null> {
    const now = new Date();
    for (const job of this.jobs.values()) {
      if (job.status === "running" && job.attempts >= 3 && new Date(job.leaseUntil ?? 0) <= now) {
        job.status = "failed";
        job.lastError = "任务执行进程多次中断";
        job.leaseOwner = undefined;
        job.leaseUntil = undefined;
        job.updatedAt = now.toISOString();
      }
    }
    const candidate = [...this.jobs.values()]
      .filter((job) => (job.status === "pending" || (job.status === "running" && job.attempts < 3 && new Date(job.leaseUntil ?? 0) <= now)) && new Date(job.availableAt) <= now)
      .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    if (!candidate) return null;
    candidate.status = "running";
    candidate.attempts += 1;
    candidate.leaseOwner = workerId;
    candidate.leaseUntil = new Date(now.getTime() + leaseMs).toISOString();
    candidate.updatedAt = now.toISOString();
    return structuredClone(candidate);
  }

  async completeJob(id: string, workerId: string): Promise<void> {
    const job = this.jobs.get(id);
    if (job?.status === "running" && job.leaseOwner === workerId) this.jobs.delete(id);
  }

  async failJob(id: string, workerId: string, error: string): Promise<void> {
    const job = this.jobs.get(id);
    if (!job || job.status !== "running" || job.leaseOwner !== workerId) return;
    job.status = "failed";
    job.lastError = error.slice(0, 180);
    job.leaseOwner = undefined;
    job.leaseUntil = undefined;
    job.updatedAt = new Date().toISOString();
  }

  async queueDepth(): Promise<number> {
    return [...this.jobs.values()].filter((job) => job.status === "pending" || job.status === "running").length;
  }

  async delete(id: string): Promise<void> {
    this.rooms.delete(id);
    for (const [jobId, job] of this.jobs) if (job.roomId === id) this.jobs.delete(jobId);
  }

  async cleanupExpired(now = new Date()): Promise<number> {
    const lobbyCutoff = now.getTime() - 24 * 60 * 60 * 1_000;
    const endedCutoff = now.getTime() - 7 * 24 * 60 * 60 * 1_000;
    const activeCutoff = now.getTime() - 30 * 24 * 60 * 60 * 1_000;
    const ids = [...this.rooms.values()]
      .filter((room) => {
        const updatedAt = new Date(room.updatedAt).getTime();
        return room.game.status === "lobby"
          ? updatedAt < lobbyCutoff
          : room.game.status === "ended"
            ? updatedAt < endedCutoff
            : updatedAt < activeCutoff;
      })
      .map((room) => room.id);
    await Promise.all(ids.map((id) => this.delete(id)));
    return ids.length;
  }

  dump(): { rooms: RoomRecord[]; jobs: AutomationJob[] } {
    return {
      rooms: [...this.rooms.values()].map((room) => structuredClone(room)),
      jobs: [...this.jobs.values()].map((job) => structuredClone(job)),
    };
  }

  restore(snapshot: { rooms?: RoomRecord[]; jobs?: AutomationJob[] }): void {
    this.rooms.clear();
    this.jobs.clear();
    for (const room of snapshot.rooms ?? []) this.rooms.set(room.id, structuredClone(room));
    for (const job of snapshot.jobs ?? []) this.jobs.set(job.id, structuredClone(job));
  }
}

class FileRoomRepository implements RoomRepository {
  readonly kind = "file" as const;
  private readonly memory = new MemoryRoomRepository();
  private readonly ready: Promise<void>;
  private mutations: Promise<unknown> = Promise.resolve();

  constructor(private readonly path: string) {
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    try {
      const raw = await readFile(this.path, "utf8");
      this.memory.restore(JSON.parse(raw) as { rooms?: RoomRecord[]; jobs?: AutomationJob[] });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const temporary = `${this.path}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(this.memory.dump()), { encoding: "utf8", mode: 0o600 });
    await rename(temporary, this.path);
  }

  private mutate<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.mutations.then(async () => {
      await this.ready;
      const value = await operation();
      await this.persist();
      return value;
    });
    this.mutations = result.catch(() => undefined);
    return result;
  }

  private async read<T>(operation: () => Promise<T>): Promise<T> {
    await this.ready;
    await this.mutations;
    return operation();
  }

  create(room: RoomRecord, job?: NewAutomationJob | null): Promise<void> { return this.mutate(() => this.memory.create(room, job)); }
  get(id: string): Promise<RoomRecord | null> { return this.read(() => this.memory.get(id)); }
  save(room: RoomRecord, expectedRevision: number, job?: NewAutomationJob | null): Promise<void> { return this.mutate(() => this.memory.save(room, expectedRevision, job)); }
  listPublic(limit: number): Promise<RoomRecord[]> { return this.read(() => this.memory.listPublic(limit)); }
  enqueue(job: NewAutomationJob): Promise<void> { return this.mutate(() => this.memory.enqueue(job)); }
  claimJob(workerId: string, leaseMs: number): Promise<AutomationJob | null> { return this.mutate(() => this.memory.claimJob(workerId, leaseMs)); }
  completeJob(id: string, workerId: string): Promise<void> { return this.mutate(() => this.memory.completeJob(id, workerId)); }
  failJob(id: string, workerId: string, error: string): Promise<void> { return this.mutate(() => this.memory.failJob(id, workerId, error)); }
  queueDepth(): Promise<number> { return this.read(() => this.memory.queueDepth()); }
  delete(id: string): Promise<void> { return this.mutate(() => this.memory.delete(id)); }
  cleanupExpired(now?: Date): Promise<number> { return this.mutate(() => this.memory.cleanupExpired(now)); }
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
    await this.sql`
      create table if not exists llm_turn_jobs (
        id text primary key,
        room_id text not null references game_rooms(id) on delete cascade,
        seat_id integer not null,
        expected_game_version integer not null,
        status text not null check (status in ('pending', 'running', 'failed')),
        attempts integer not null default 0,
        available_at timestamptz not null,
        lease_owner text,
        lease_until timestamptz,
        last_error text,
        created_at timestamptz not null,
        updated_at timestamptz not null
      )
    `;
    await this.sql`create index if not exists llm_turn_jobs_claim_idx on llm_turn_jobs (status, available_at, created_at)`;
    this.initialized = true;
  }

  async create(room: RoomRecord, job?: NewAutomationJob | null): Promise<void> {
    await this.initialize();
    await this.sql.begin(async (sql) => {
      await sql`
        insert into game_rooms (id, revision, is_public, status, created_at, updated_at, payload)
        values (${room.id}, ${room.revision}, ${room.isPublic}, ${room.game.status}, ${room.createdAt}, ${room.updatedAt}, ${sql.json(room as never)})
      `;
      if (job) await this.insertOrResetJob(sql, job);
    });
  }

  async get(id: string): Promise<RoomRecord | null> {
    await this.initialize();
    const rows = await this.sql<{ payload: RoomRecord }[]>`select payload from game_rooms where id = ${id} limit 1`;
    return rows[0]?.payload ?? null;
  }

  async save(room: RoomRecord, expectedRevision: number, job?: NewAutomationJob | null): Promise<void> {
    await this.initialize();
    await this.sql.begin(async (sql) => {
      const rows = await sql`
        update game_rooms
        set revision = ${room.revision}, is_public = ${room.isPublic}, status = ${room.game.status},
            updated_at = ${room.updatedAt}, payload = ${sql.json(room as never)}
        where id = ${room.id} and revision = ${expectedRevision}
        returning id
      `;
      if (rows.length !== 1) throw new Error("ROOM_VERSION_CONFLICT");
      if (job) await this.insertOrResetJob(sql, job);
    });
  }

  private async insertOrResetJob(sql: postgres.TransactionSql, job: NewAutomationJob): Promise<void> {
    const now = new Date().toISOString();
    await sql`
      insert into llm_turn_jobs
        (id, room_id, seat_id, expected_game_version, status, attempts, available_at, created_at, updated_at)
      values
        (${job.id}, ${job.roomId}, ${job.seatId}, ${job.expectedGameVersion}, 'pending', 0, ${job.availableAt ?? now}, ${now}, ${now})
      on conflict (id) do update set
        status = 'pending', attempts = 0, available_at = excluded.available_at,
        lease_owner = null, lease_until = null, last_error = null, updated_at = excluded.updated_at
      where llm_turn_jobs.status = 'failed'
    `;
  }

  async enqueue(job: NewAutomationJob): Promise<void> {
    await this.initialize();
    await this.sql.begin((sql) => this.insertOrResetJob(sql, job));
  }

  async claimJob(workerId: string, leaseMs: number): Promise<AutomationJob | null> {
    await this.initialize();
    return this.sql.begin(async (sql) => {
      await sql`
        update llm_turn_jobs set status = 'failed', last_error = '任务执行进程多次中断',
          lease_owner = null, lease_until = null, updated_at = now()
        where status = 'running' and attempts >= 3 and lease_until <= now()
      `;
      const rows = await sql<AutomationJob[]>`
        with candidate as (
          select id from llm_turn_jobs
          where available_at <= now()
            and (status = 'pending' or (status = 'running' and attempts < 3 and lease_until <= now()))
          order by created_at
          for update skip locked
          limit 1
        )
        update llm_turn_jobs as job
        set status = 'running', attempts = attempts + 1, lease_owner = ${workerId},
            lease_until = now() + (${leaseMs} * interval '1 millisecond'), updated_at = now()
        from candidate where job.id = candidate.id
        returning job.id, job.room_id as "roomId", job.seat_id as "seatId",
          job.expected_game_version as "expectedGameVersion", job.status, job.attempts,
          job.available_at as "availableAt", job.lease_owner as "leaseOwner",
          job.lease_until as "leaseUntil", job.last_error as "lastError",
          job.created_at as "createdAt", job.updated_at as "updatedAt"
      `;
      return rows[0] ?? null;
    });
  }

  async completeJob(id: string, workerId: string): Promise<void> {
    await this.initialize();
    await this.sql`delete from llm_turn_jobs where id = ${id} and status = 'running' and lease_owner = ${workerId}`;
  }

  async failJob(id: string, workerId: string, error: string): Promise<void> {
    await this.initialize();
    await this.sql`
      update llm_turn_jobs set status = 'failed', last_error = ${error.slice(0, 180)},
        lease_owner = null, lease_until = null, updated_at = now()
      where id = ${id} and status = 'running' and lease_owner = ${workerId}
    `;
  }

  async queueDepth(): Promise<number> {
    await this.initialize();
    const rows = await this.sql<{ count: number }[]>`
      select count(*)::integer as count from llm_turn_jobs where status in ('pending', 'running')
    `;
    return rows[0]?.count ?? 0;
  }

  async delete(id: string): Promise<void> {
    await this.initialize();
    await this.sql`delete from game_rooms where id = ${id}`;
  }

  async cleanupExpired(now = new Date()): Promise<number> {
    await this.initialize();
    const lobbyCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1_000).toISOString();
    const endedCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1_000).toISOString();
    const activeCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1_000).toISOString();
    const rows = await this.sql`
      delete from game_rooms
      where (status = 'lobby' and updated_at < ${lobbyCutoff})
         or (status = 'ended' and updated_at < ${endedCutoff})
         or (status = 'playing' and updated_at < ${activeCutoff})
      returning id
    `;
    return rows.length;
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
      : process.env.ROOM_STORAGE_FILE
        ? new FileRoomRepository(process.env.ROOM_STORAGE_FILE)
        : new MemoryRoomRepository();
  }
  return globalRooms.__aiArenaRoomRepository;
}

export function createMemoryRoomRepository(): RoomRepository {
  return new MemoryRoomRepository();
}

export function createFileRoomRepository(path: string): RoomRepository {
  return new FileRoomRepository(path);
}

export function setRoomRepositoryForTests(repository: RoomRepository | undefined): void {
  if (process.env.NODE_ENV !== "test") throw new Error("仅测试环境可替换房间仓库");
  globalRooms.__aiArenaRoomRepository = repository;
}
