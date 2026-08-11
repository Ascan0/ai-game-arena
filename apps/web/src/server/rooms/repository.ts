import "server-only";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type postgres from "postgres";
import { getPostgresClient } from "../postgres";
import { matchDisplayDay } from "./archive";
import type {
  AutomationJob,
  MatchArchive,
  MatchArchiveCursor,
  MatchArchivePage,
  MatchSummaryResponse,
  ModelProfileDetail,
  ModelProfileStats,
  NewAutomationJob,
  RoomRecord,
  RoomRepository,
} from "./types";

function materializeJob(job: NewAutomationJob): AutomationJob {
  const now = new Date().toISOString();
  return {
    ...job,
    kind: job.kind ?? "model_turn",
    status: "pending",
    attempts: 0,
    availableAt: job.availableAt ?? now,
    createdAt: now,
    updatedAt: now,
  };
}

function beforeCursor(archive: MatchArchive, cursor?: MatchArchiveCursor): boolean {
  return !cursor || archive.endedAt < cursor.endedAt || (archive.endedAt === cursor.endedAt && archive.id < cursor.id);
}

function safeMatchSummary(archive: MatchArchive): MatchSummaryResponse {
  return {
    id: archive.id,
    name: archive.name,
    isPublic: archive.isPublic,
    createdAt: archive.createdAt,
    endedAt: archive.endedAt,
    winner: archive.winner,
    winningReason: archive.winningReason,
    gameKind: archive.gameKind,
    winningSeatIds: archive.winningSeatIds ? [...archive.winningSeatIds] : undefined,
    generic: archive.generic ? structuredClone(archive.generic) : undefined,
    day: matchDisplayDay(archive),
    replayVerified: archive.replayVerified,
    actionCount: archive.actionCount,
    seats: structuredClone(archive.seats),
    myResults: [],
  };
}

function modelStatsFromArchives(archives: MatchArchive[]): ModelProfileStats[] {
  const profiles = new Map<string, Omit<ModelProfileStats, "winRate" | "averageLatencyMs"> & { latencyMs: number }>();
  for (const archive of archives) {
    if (!archive.isPublic || !archive.replayVerified) continue;
    for (const seat of archive.seats) {
      if (seat.controller !== "llm" || !seat.profileId || !seat.provider || !seat.model) continue;
      const current = profiles.get(seat.profileId) ?? {
        profileId: seat.profileId,
        provider: seat.provider,
        model: seat.model,
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: 0,
      };
      current.games += 1;
      current.wins += seat.result === "win" ? 1 : 0;
      current.draws += seat.result === "draw" ? 1 : 0;
      current.losses += seat.result === "loss" ? 1 : 0;
      current.calls += seat.calls;
      current.inputTokens += seat.inputTokens;
      current.outputTokens += seat.outputTokens;
      current.latencyMs += seat.latencyMs;
      profiles.set(seat.profileId, current);
    }
  }
  return [...profiles.values()].map(({ latencyMs, ...profile }) => ({
    ...profile,
    winRate: profile.games ? profile.wins / profile.games : 0,
    averageLatencyMs: profile.calls ? Math.round(latencyMs / profile.calls) : 0,
  })).toSorted((a, b) => b.games - a.games || b.winRate - a.winRate || a.profileId.localeCompare(b.profileId));
}

class MemoryRoomRepository implements RoomRepository {
  readonly kind = "memory" as const;
  private readonly rooms = new Map<string, RoomRecord>();
  private readonly jobs = new Map<string, AutomationJob>();
  private readonly archives = new Map<string, MatchArchive>();

  async healthCheck(): Promise<void> {}

  async create(room: RoomRecord, job?: NewAutomationJob | null): Promise<void> {
    if (this.rooms.has(room.id)) throw new Error("房间编号冲突");
    this.rooms.set(room.id, structuredClone(room));
    if (job) await this.enqueue(job);
  }

  async get(id: string): Promise<RoomRecord | null> {
    const room = this.rooms.get(id);
    return room ? structuredClone(room) : null;
  }

  async save(room: RoomRecord, expectedRevision: number, job?: NewAutomationJob | null, archive?: MatchArchive | null): Promise<void> {
    const current = this.rooms.get(room.id);
    if (!current || current.revision !== expectedRevision) throw new Error("ROOM_VERSION_CONFLICT");
    this.rooms.set(room.id, structuredClone(room));
    if (job) await this.enqueue(job);
    if (archive && !this.archives.has(archive.id)) this.archives.set(archive.id, structuredClone(archive));
  }

  async listPublic(limit: number): Promise<RoomRecord[]> {
    return [...this.rooms.values()]
      .filter((room) => room.isPublic)
      .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((room) => structuredClone(room));
  }

  async listOwnedByUser(userId: string, limit: number): Promise<RoomRecord[]> {
    return [...this.rooms.values()]
      .filter((room) => room.hostUserId === userId)
      .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((room) => structuredClone(room));
  }

  async getMatchArchive(id: string): Promise<MatchArchive | null> {
    const archive = this.archives.get(id);
    return archive ? structuredClone(archive) : null;
  }

  async listMatchArchives(options: {
    limit: number;
    publicOnly?: boolean;
    userId?: string;
    before?: MatchArchiveCursor;
  }): Promise<MatchArchivePage> {
    const matches = [...this.archives.values()]
      .filter((archive) => (!options.publicOnly || archive.isPublic)
        && (!options.userId || archive.hostUserId === options.userId || archive.participants.some((participant) => participant.userId === options.userId))
        && beforeCursor(archive, options.before))
      .toSorted((a, b) => b.endedAt.localeCompare(a.endedAt) || b.id.localeCompare(a.id));
    const page = matches.slice(0, options.limit);
    const last = page.at(-1);
    return {
      archives: page.map((archive) => structuredClone(archive)),
      nextCursor: matches.length > page.length && last ? { endedAt: last.endedAt, id: last.id } : null,
    };
  }

  async listModelProfiles(limit: number): Promise<ModelProfileStats[]> {
    return modelStatsFromArchives([...this.archives.values()]).slice(0, limit);
  }

  async getModelProfile(profileId: string): Promise<ModelProfileDetail | null> {
    const stats = modelStatsFromArchives([...this.archives.values()]).find((profile) => profile.profileId === profileId);
    if (!stats) return null;
    const relevant = [...this.archives.values()]
      .filter((archive) => archive.isPublic && archive.replayVerified && archive.seats.some((seat) => seat.profileId === profileId))
      .toSorted((a, b) => b.endedAt.localeCompare(a.endedAt) || b.id.localeCompare(a.id));
    const roles = new Map<string, { role: MatchArchive["seats"][number]["role"]; games: number; wins: number; draws: number; losses: number }>();
    for (const archive of relevant) {
      for (const seat of archive.seats.filter((item) => item.profileId === profileId)) {
        const role = roles.get(seat.role) ?? { role: seat.role, games: 0, wins: 0, draws: 0, losses: 0 };
        role.games += 1;
        role.wins += seat.result === "win" ? 1 : 0;
        role.draws += seat.result === "draw" ? 1 : 0;
        role.losses += seat.result === "loss" ? 1 : 0;
        roles.set(seat.role, role);
      }
    }
    return {
      ...stats,
      roles: [...roles.values()].toSorted((a, b) => b.games - a.games || a.role.localeCompare(b.role)),
      recentMatches: relevant.slice(0, 10).map(safeMatchSummary),
    };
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

  async renewJobLease(id: string, workerId: string, leaseMs: number): Promise<boolean> {
    const job = this.jobs.get(id);
    if (!job || job.status !== "running" || job.leaseOwner !== workerId) return false;
    job.leaseUntil = new Date(Date.now() + leaseMs).toISOString();
    job.updatedAt = new Date().toISOString();
    return true;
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

  async delete(id: string, preserveArchive = false): Promise<void> {
    this.rooms.delete(id);
    for (const [jobId, job] of this.jobs) if (job.roomId === id) this.jobs.delete(jobId);
    if (!preserveArchive) this.archives.delete(id);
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
    await Promise.all(ids.map((id) => this.delete(id, true)));
    return ids.length;
  }

  async deleteOwnedByUser(userId: string): Promise<number> {
    const ids = [...this.rooms.values()].filter((room) => room.hostUserId === userId).map((room) => room.id);
    await Promise.all(ids.map((id) => this.delete(id, true)));
    return ids.length;
  }

  dump(): { rooms: RoomRecord[]; jobs: AutomationJob[]; archives: MatchArchive[] } {
    return {
      rooms: [...this.rooms.values()].map((room) => structuredClone(room)),
      jobs: [...this.jobs.values()].map((job) => structuredClone(job)),
      archives: [...this.archives.values()].map((archive) => structuredClone(archive)),
    };
  }

  restore(snapshot: { rooms?: RoomRecord[]; jobs?: AutomationJob[]; archives?: MatchArchive[] }): void {
    this.rooms.clear();
    this.jobs.clear();
    this.archives.clear();
    for (const room of snapshot.rooms ?? []) this.rooms.set(room.id, structuredClone(room));
    for (const job of snapshot.jobs ?? []) this.jobs.set(job.id, { ...structuredClone(job), kind: job.kind ?? "model_turn" });
    for (const archive of snapshot.archives ?? []) this.archives.set(archive.id, structuredClone(archive));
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
      this.memory.restore(JSON.parse(raw) as { rooms?: RoomRecord[]; jobs?: AutomationJob[]; archives?: MatchArchive[] });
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

  async healthCheck(): Promise<void> { await this.ready; await this.mutations; }

  create(room: RoomRecord, job?: NewAutomationJob | null): Promise<void> { return this.mutate(() => this.memory.create(room, job)); }
  get(id: string): Promise<RoomRecord | null> { return this.read(() => this.memory.get(id)); }
  save(room: RoomRecord, expectedRevision: number, job?: NewAutomationJob | null, archive?: MatchArchive | null): Promise<void> { return this.mutate(() => this.memory.save(room, expectedRevision, job, archive)); }
  listPublic(limit: number): Promise<RoomRecord[]> { return this.read(() => this.memory.listPublic(limit)); }
  listOwnedByUser(userId: string, limit: number): Promise<RoomRecord[]> { return this.read(() => this.memory.listOwnedByUser(userId, limit)); }
  getMatchArchive(id: string): Promise<MatchArchive | null> { return this.read(() => this.memory.getMatchArchive(id)); }
  listMatchArchives(options: { limit: number; publicOnly?: boolean; userId?: string; before?: MatchArchiveCursor }): Promise<MatchArchivePage> { return this.read(() => this.memory.listMatchArchives(options)); }
  listModelProfiles(limit: number): Promise<ModelProfileStats[]> { return this.read(() => this.memory.listModelProfiles(limit)); }
  getModelProfile(profileId: string): Promise<ModelProfileDetail | null> { return this.read(() => this.memory.getModelProfile(profileId)); }
  enqueue(job: NewAutomationJob): Promise<void> { return this.mutate(() => this.memory.enqueue(job)); }
  claimJob(workerId: string, leaseMs: number): Promise<AutomationJob | null> { return this.mutate(() => this.memory.claimJob(workerId, leaseMs)); }
  renewJobLease(id: string, workerId: string, leaseMs: number): Promise<boolean> { return this.mutate(() => this.memory.renewJobLease(id, workerId, leaseMs)); }
  completeJob(id: string, workerId: string): Promise<void> { return this.mutate(() => this.memory.completeJob(id, workerId)); }
  failJob(id: string, workerId: string, error: string): Promise<void> { return this.mutate(() => this.memory.failJob(id, workerId, error)); }
  queueDepth(): Promise<number> { return this.read(() => this.memory.queueDepth()); }
  delete(id: string, preserveArchive?: boolean): Promise<void> { return this.mutate(() => this.memory.delete(id, preserveArchive)); }
  cleanupExpired(now?: Date): Promise<number> { return this.mutate(() => this.memory.cleanupExpired(now)); }
  deleteOwnedByUser(userId: string): Promise<number> { return this.mutate(() => this.memory.deleteOwnedByUser(userId)); }
}

class PostgresRoomRepository implements RoomRepository {
  readonly kind = "postgres" as const;
  private initialized = false;
  private readonly sql;

  constructor(url: string) {
    this.sql = getPostgresClient(url);
  }

  private async initialize(): Promise<void> {
    if (this.initialized) return;
    await this.sql`select 1 from game_rooms limit 0`;
    await this.sql`select 1 from llm_turn_jobs limit 0`;
    await this.sql`select 1 from match_archives limit 0`;
    this.initialized = true;
  }

  async healthCheck(): Promise<void> {
    await this.initialize();
    await this.sql`select 1`;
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

  async save(room: RoomRecord, expectedRevision: number, job?: NewAutomationJob | null, archive?: MatchArchive | null): Promise<void> {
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
      if (archive) await this.insertArchive(sql, archive);
    });
  }

  private async insertArchive(sql: postgres.TransactionSql, archive: MatchArchive): Promise<void> {
    const inserted = await sql`
      insert into match_archives (id, is_public, host_user_id, ended_at, replay_verified, payload)
      values (${archive.id}, ${archive.isPublic}, ${archive.hostUserId}, ${archive.endedAt}, ${archive.replayVerified}, ${sql.json(archive as never)})
      on conflict (id) do nothing
      returning id
    `;
    if (inserted.length === 0) return;
    if (archive.participants.length) {
      await sql`insert into match_participants ${sql(
        archive.participants.map((participant) => ({ match_id: archive.id, user_id: participant.userId, seat_id: participant.seatId })),
        "match_id",
        "user_id",
        "seat_id",
      )}`;
    }
    const modelResults = archive.seats.flatMap((seat) => seat.controller === "llm" && seat.profileId && seat.provider && seat.model
      ? [{
          match_id: archive.id,
          seat_id: seat.seatId,
          profile_id: seat.profileId,
          provider: seat.provider,
          model: seat.model,
          role: seat.role,
          faction: seat.faction,
          result: seat.result,
          calls: seat.calls,
          successful_calls: seat.successfulCalls,
          input_tokens: seat.inputTokens,
          output_tokens: seat.outputTokens,
          latency_ms: seat.latencyMs,
        }]
      : []);
    if (modelResults.length) {
      await sql`insert into match_model_results ${sql(
        modelResults,
        "match_id",
        "seat_id",
        "profile_id",
        "provider",
        "model",
        "role",
        "faction",
        "result",
        "calls",
        "successful_calls",
        "input_tokens",
        "output_tokens",
        "latency_ms",
      )}`;
    }
  }

  private async insertOrResetJob(sql: postgres.TransactionSql, job: NewAutomationJob): Promise<void> {
    const now = new Date().toISOString();
    await sql`
      insert into llm_turn_jobs
        (id, kind, room_id, seat_id, expected_game_version, status, attempts, available_at, created_at, updated_at)
      values
        (${job.id}, ${job.kind ?? "model_turn"}, ${job.roomId}, ${job.seatId}, ${job.expectedGameVersion}, 'pending', 0, ${job.availableAt ?? now}, ${now}, ${now})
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
        returning job.id, job.kind, job.room_id as "roomId", job.seat_id as "seatId",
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

  async renewJobLease(id: string, workerId: string, leaseMs: number): Promise<boolean> {
    await this.initialize();
    const rows = await this.sql`
      update llm_turn_jobs set lease_until = now() + (${leaseMs} * interval '1 millisecond'), updated_at = now()
      where id = ${id} and status = 'running' and lease_owner = ${workerId}
      returning id
    `;
    return rows.length > 0;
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

  async getMatchArchive(id: string): Promise<MatchArchive | null> {
    await this.initialize();
    const rows = await this.sql<{ payload: MatchArchive }[]>`select payload from match_archives where id = ${id} limit 1`;
    return rows[0]?.payload ?? null;
  }

  async listMatchArchives(options: {
    limit: number;
    publicOnly?: boolean;
    userId?: string;
    before?: MatchArchiveCursor;
  }): Promise<MatchArchivePage> {
    await this.initialize();
    const accessFilter = options.publicOnly
      ? this.sql`a.is_public = true`
      : options.userId
        ? this.sql`(a.host_user_id = ${options.userId} or exists (
            select 1 from match_participants p where p.match_id = a.id and p.user_id = ${options.userId}
          ))`
        : this.sql`true`;
    const cursorFilter = options.before
      ? this.sql`and (a.ended_at, a.id) < (${options.before.endedAt}::timestamptz, ${options.before.id})`
      : this.sql``;
    const rows = await this.sql<{ payload: MatchArchive }[]>`
      select a.payload from match_archives a
      where ${accessFilter} ${cursorFilter}
      order by a.ended_at desc, a.id desc
      limit ${options.limit + 1}
    `;
    const page = rows.slice(0, options.limit).map((row) => row.payload);
    const last = page.at(-1);
    return {
      archives: page,
      nextCursor: rows.length > options.limit && last ? { endedAt: last.endedAt, id: last.id } : null,
    };
  }

  async listModelProfiles(limit: number): Promise<ModelProfileStats[]> {
    await this.initialize();
    const rows = await this.sql<{
      profileId: string;
      provider: string;
      model: string;
      games: number;
      wins: number;
      draws: number;
      losses: number;
      calls: number;
      inputTokens: number;
      outputTokens: number;
      averageLatencyMs: number;
    }[]>`
      select r.profile_id as "profileId", min(r.provider) as provider, min(r.model) as model,
        count(*)::integer as games,
        count(*) filter (where r.result = 'win')::integer as wins,
        count(*) filter (where r.result = 'draw')::integer as draws,
        count(*) filter (where r.result = 'loss')::integer as losses,
        coalesce(sum(r.calls), 0)::float8 as calls,
        coalesce(sum(r.input_tokens), 0)::float8 as "inputTokens",
        coalesce(sum(r.output_tokens), 0)::float8 as "outputTokens",
        case when sum(r.calls) > 0 then round(sum(r.latency_ms)::numeric / sum(r.calls))::integer else 0 end as "averageLatencyMs"
      from match_model_results r
      join match_archives a on a.id = r.match_id
      where a.is_public = true and a.replay_verified = true
      group by r.profile_id
      order by games desc, (count(*) filter (where r.result = 'win'))::float / greatest(count(*), 1) desc, r.profile_id
      limit ${limit}
    `;
    return rows.map((row) => ({ ...row, winRate: row.games ? row.wins / row.games : 0 }));
  }

  async getModelProfile(profileId: string): Promise<ModelProfileDetail | null> {
    await this.initialize();
    const profileRows = await this.sql<{
      profileId: string;
      provider: string;
      model: string;
      games: number;
      wins: number;
      draws: number;
      losses: number;
      calls: number;
      inputTokens: number;
      outputTokens: number;
      averageLatencyMs: number;
    }[]>`
      select r.profile_id as "profileId", min(r.provider) as provider, min(r.model) as model,
        count(*)::integer as games,
        count(*) filter (where r.result = 'win')::integer as wins,
        count(*) filter (where r.result = 'draw')::integer as draws,
        count(*) filter (where r.result = 'loss')::integer as losses,
        coalesce(sum(r.calls), 0)::float8 as calls,
        coalesce(sum(r.input_tokens), 0)::float8 as "inputTokens",
        coalesce(sum(r.output_tokens), 0)::float8 as "outputTokens",
        case when sum(r.calls) > 0 then round(sum(r.latency_ms)::numeric / sum(r.calls))::integer else 0 end as "averageLatencyMs"
      from match_model_results r
      join match_archives a on a.id = r.match_id
      where r.profile_id = ${profileId} and a.is_public = true and a.replay_verified = true
      group by r.profile_id
    `;
    const profile = profileRows[0];
    if (!profile) return null;
    const [roleRows, matchRows] = await Promise.all([
      this.sql<{ role: ModelProfileDetail["roles"][number]["role"]; games: number; wins: number; draws: number; losses: number }[]>`
        select r.role, count(*)::integer as games,
          count(*) filter (where r.result = 'win')::integer as wins,
          count(*) filter (where r.result = 'draw')::integer as draws,
          count(*) filter (where r.result = 'loss')::integer as losses
        from match_model_results r
        join match_archives a on a.id = r.match_id
        where r.profile_id = ${profileId} and a.is_public = true and a.replay_verified = true
        group by r.role order by games desc, r.role
      `,
      this.sql<{ payload: MatchArchive }[]>`
        select a.payload from match_archives a
        where a.is_public = true and a.replay_verified = true and exists (
          select 1 from match_model_results r where r.match_id = a.id and r.profile_id = ${profileId}
        )
        order by a.ended_at desc, a.id desc limit 10
      `,
    ]);
    return {
      ...profile,
      winRate: profile.games ? profile.wins / profile.games : 0,
      roles: roleRows,
      recentMatches: matchRows.map((row) => safeMatchSummary(row.payload)),
    };
  }

  async delete(id: string, preserveArchive = false): Promise<void> {
    await this.initialize();
    await this.sql.begin(async (sql) => {
      if (!preserveArchive) await sql`delete from match_archives where id = ${id}`;
      await sql`delete from game_rooms where id = ${id}`;
    });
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

  async listOwnedByUser(userId: string, limit: number): Promise<RoomRecord[]> {
    await this.initialize();
    const rows = await this.sql<{ payload: RoomRecord }[]>`
      select payload from game_rooms where payload ->> 'hostUserId' = ${userId}
      order by created_at desc limit ${limit}
    `;
    return rows.map((row) => row.payload);
  }

  async deleteOwnedByUser(userId: string): Promise<number> {
    await this.initialize();
    const rows = await this.sql`
      delete from game_rooms where payload ->> 'hostUserId' = ${userId} returning id
    `;
    return rows.length;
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

export function createPostgresRoomRepository(url: string): RoomRepository {
  return new PostgresRoomRepository(url);
}

export function setRoomRepositoryForTests(repository: RoomRepository | undefined): void {
  if (process.env.NODE_ENV !== "test") throw new Error("仅测试环境可替换房间仓库");
  globalRooms.__aiArenaRoomRepository = repository;
}
