import "server-only";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { getPostgresClient } from "../postgres";
import type { SeriesRecord, SeriesRepository } from "./types";

interface SeriesFileSnapshot {
  schemaVersion: 1;
  series: SeriesRecord[];
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

class MemorySeriesRepository implements SeriesRepository {
  readonly kind = "memory" as const;
  private readonly records = new Map<string, SeriesRecord>();

  async healthCheck(): Promise<void> {}

  async create(record: SeriesRecord): Promise<void> {
    if (this.records.has(record.id)) throw new Error("SERIES_CONFLICT");
    this.records.set(record.id, clone(record));
  }

  async get(id: string): Promise<SeriesRecord | null> {
    const record = this.records.get(id);
    return record ? clone(record) : null;
  }

  async save(record: SeriesRecord, expectedRevision: number): Promise<void> {
    const current = this.records.get(record.id);
    if (!current) throw new Error("系列赛不存在");
    if (current.revision !== expectedRevision || record.revision !== expectedRevision + 1) {
      throw new Error("SERIES_VERSION_CONFLICT");
    }
    this.records.set(record.id, clone(record));
  }

  async delete(id: string, expectedRevision: number): Promise<void> {
    const current = this.records.get(id);
    if (!current) return;
    if (current.revision !== expectedRevision) throw new Error("SERIES_VERSION_CONFLICT");
    this.records.delete(id);
  }

  async listByOwner(ownerUserId: string, limit: number): Promise<SeriesRecord[]> {
    return [...this.records.values()]
      .filter((record) => record.ownerUserId === ownerUserId)
      .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id))
      .slice(0, limit)
      .map(clone);
  }

  async listPublic(limit: number): Promise<SeriesRecord[]> {
    return [...this.records.values()]
      .filter((record) => record.isPublic)
      .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id))
      .slice(0, limit)
      .map(clone);
  }

  async deleteByOwner(ownerUserId: string): Promise<number> {
    const ids = [...this.records.values()].filter((record) => record.ownerUserId === ownerUserId).map((record) => record.id);
    for (const id of ids) this.records.delete(id);
    return ids.length;
  }

  dump(): SeriesFileSnapshot {
    return { schemaVersion: 1, series: [...this.records.values()].map(clone) };
  }

  restore(snapshot: Partial<SeriesFileSnapshot>): void {
    this.records.clear();
    for (const record of snapshot.series ?? []) this.records.set(record.id, clone(record));
  }
}

class FileSeriesRepository implements SeriesRepository {
  readonly kind = "file" as const;
  private readonly memory = new MemorySeriesRepository();
  private readonly ready: Promise<void>;
  private mutations: Promise<unknown> = Promise.resolve();

  constructor(private readonly path: string) {
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    try {
      this.memory.restore(JSON.parse(await readFile(this.path, "utf8")) as Partial<SeriesFileSnapshot>);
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

  create(record: SeriesRecord): Promise<void> { return this.mutate(() => this.memory.create(record)); }
  get(id: string): Promise<SeriesRecord | null> { return this.read(() => this.memory.get(id)); }
  save(record: SeriesRecord, expectedRevision: number): Promise<void> { return this.mutate(() => this.memory.save(record, expectedRevision)); }
  delete(id: string, expectedRevision: number): Promise<void> { return this.mutate(() => this.memory.delete(id, expectedRevision)); }
  listByOwner(ownerUserId: string, limit: number): Promise<SeriesRecord[]> { return this.read(() => this.memory.listByOwner(ownerUserId, limit)); }
  listPublic(limit: number): Promise<SeriesRecord[]> { return this.read(() => this.memory.listPublic(limit)); }
  deleteByOwner(ownerUserId: string): Promise<number> { return this.mutate(() => this.memory.deleteByOwner(ownerUserId)); }
}

class PostgresSeriesRepository implements SeriesRepository {
  readonly kind = "postgres" as const;
  private initialized = false;
  private readonly sql;

  constructor(url: string) {
    this.sql = getPostgresClient(url);
  }

  private async initialize(): Promise<void> {
    if (this.initialized) return;
    await this.sql`select 1 from series_competitions limit 0`;
    this.initialized = true;
  }

  async healthCheck(): Promise<void> {
    await this.initialize();
    await this.sql`select 1`;
  }

  async create(record: SeriesRecord): Promise<void> {
    await this.initialize();
    await this.sql`
      insert into series_competitions (id, owner_user_id, is_public, status, revision, updated_at, payload)
      values (${record.id}, ${record.ownerUserId}, ${record.isPublic}, ${record.status}, ${record.revision}, ${record.updatedAt}, ${this.sql.json(record as never)})
    `;
  }

  async get(id: string): Promise<SeriesRecord | null> {
    await this.initialize();
    const rows = await this.sql<{ payload: SeriesRecord }[]>`select payload from series_competitions where id = ${id} limit 1`;
    return rows[0]?.payload ?? null;
  }

  async save(record: SeriesRecord, expectedRevision: number): Promise<void> {
    await this.initialize();
    const rows = await this.sql`
      update series_competitions
      set is_public = ${record.isPublic}, status = ${record.status}, revision = ${record.revision},
          updated_at = ${record.updatedAt}, payload = ${this.sql.json(record as never)}
      where id = ${record.id} and revision = ${expectedRevision}
      returning id
    `;
    if (rows.length !== 1) throw new Error("SERIES_VERSION_CONFLICT");
  }

  async delete(id: string, expectedRevision: number): Promise<void> {
    await this.initialize();
    const rows = await this.sql`
      delete from series_competitions where id = ${id} and revision = ${expectedRevision} returning id
    `;
    if (rows.length !== 1) throw new Error("SERIES_VERSION_CONFLICT");
  }

  async listByOwner(ownerUserId: string, limit: number): Promise<SeriesRecord[]> {
    await this.initialize();
    const rows = await this.sql<{ payload: SeriesRecord }[]>`
      select payload from series_competitions where owner_user_id = ${ownerUserId}
      order by updated_at desc, id desc limit ${limit}
    `;
    return rows.map((row) => row.payload);
  }

  async listPublic(limit: number): Promise<SeriesRecord[]> {
    await this.initialize();
    const rows = await this.sql<{ payload: SeriesRecord }[]>`
      select payload from series_competitions where is_public = true
      order by updated_at desc, id desc limit ${limit}
    `;
    return rows.map((row) => row.payload);
  }

  async deleteByOwner(ownerUserId: string): Promise<number> {
    await this.initialize();
    const rows = await this.sql`delete from series_competitions where owner_user_id = ${ownerUserId} returning id`;
    return rows.length;
  }
}

const globalSeries = globalThis as typeof globalThis & { __aiArenaSeriesRepository?: SeriesRepository };

export function getSeriesRepository(): SeriesRepository {
  if (!globalSeries.__aiArenaSeriesRepository) {
    const file = process.env.SERIES_STORAGE_FILE || (process.env.ROOM_STORAGE_FILE ? `${process.env.ROOM_STORAGE_FILE}.series.json` : "");
    globalSeries.__aiArenaSeriesRepository = process.env.DATABASE_URL
      ? new PostgresSeriesRepository(process.env.DATABASE_URL)
      : file
        ? new FileSeriesRepository(file)
        : new MemorySeriesRepository();
  }
  return globalSeries.__aiArenaSeriesRepository;
}

export function createMemorySeriesRepository(): SeriesRepository {
  return new MemorySeriesRepository();
}

export function createFileSeriesRepository(path: string): SeriesRepository {
  return new FileSeriesRepository(path);
}

export function createPostgresSeriesRepository(url: string): SeriesRepository {
  return new PostgresSeriesRepository(url);
}

export function setSeriesRepositoryForTests(repository: SeriesRepository | undefined): void {
  if (process.env.NODE_ENV !== "test") throw new Error("仅测试环境可替换系列赛仓库");
  globalSeries.__aiArenaSeriesRepository = repository;
}
