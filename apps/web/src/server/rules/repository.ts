import "server-only";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { getPostgresClient } from "../postgres";
import type { RulePackageRecord, RulePackageRepository, RulePackageVersion } from "./types";

interface RuleFileSnapshot {
  schemaVersion: 1;
  packages: RulePackageRecord[];
  versions: RulePackageVersion[];
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

class MemoryRulePackageRepository implements RulePackageRepository {
  readonly kind = "memory" as const;
  private readonly packages = new Map<string, RulePackageRecord>();
  private readonly versions = new Map<string, RulePackageVersion>();

  async healthCheck(): Promise<void> {}

  private versionKey(id: string, version: number): string {
    return `${id}:${version}`;
  }

  async create(record: RulePackageRecord, version: RulePackageVersion): Promise<void> {
    if (this.packages.has(record.id)) throw new Error("RULE_PACKAGE_CONFLICT");
    this.packages.set(record.id, clone(record));
    this.versions.set(this.versionKey(record.id, version.version), clone(version));
  }

  async append(record: RulePackageRecord, version: RulePackageVersion, expectedLatestVersion: number): Promise<void> {
    const current = this.packages.get(record.id);
    if (!current) throw new Error("规则包不存在");
    if (current.latestVersion !== expectedLatestVersion || version.version !== expectedLatestVersion + 1) {
      throw new Error("RULE_VERSION_CONFLICT");
    }
    this.packages.set(record.id, clone(record));
    this.versions.set(this.versionKey(record.id, version.version), clone(version));
  }

  async get(id: string): Promise<RulePackageRecord | null> {
    const record = this.packages.get(id);
    return record ? clone(record) : null;
  }

  async getVersion(id: string, version: number): Promise<RulePackageVersion | null> {
    const found = this.versions.get(this.versionKey(id, version));
    return found ? clone(found) : null;
  }

  async listByOwner(ownerUserId: string, limit: number): Promise<RulePackageRecord[]> {
    return [...this.packages.values()]
      .filter((record) => record.ownerUserId === ownerUserId)
      .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id))
      .slice(0, limit)
      .map(clone);
  }

  async listPublic(limit: number): Promise<RulePackageRecord[]> {
    return [...this.packages.values()]
      .filter((record) => record.visibility === "public" && record.publishedVersion !== null)
      .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id))
      .slice(0, limit)
      .map(clone);
  }

  async publish(record: RulePackageRecord, expectedLatestVersion: number): Promise<void> {
    const current = this.packages.get(record.id);
    if (!current) throw new Error("规则包不存在");
    if (current.latestVersion !== expectedLatestVersion) throw new Error("RULE_VERSION_CONFLICT");
    this.packages.set(record.id, clone(record));
  }

  async deleteByOwner(ownerUserId: string): Promise<number> {
    const ids = [...this.packages.values()].filter((record) => record.ownerUserId === ownerUserId).map((record) => record.id);
    for (const id of ids) {
      this.packages.delete(id);
      for (const key of this.versions.keys()) if (key.startsWith(`${id}:`)) this.versions.delete(key);
    }
    return ids.length;
  }

  dump(): RuleFileSnapshot {
    return {
      schemaVersion: 1,
      packages: [...this.packages.values()].map(clone),
      versions: [...this.versions.values()].map(clone),
    };
  }

  restore(snapshot: Partial<RuleFileSnapshot>): void {
    this.packages.clear();
    this.versions.clear();
    for (const record of snapshot.packages ?? []) this.packages.set(record.id, clone(record));
    for (const version of snapshot.versions ?? []) this.versions.set(this.versionKey(version.packageId, version.version), clone(version));
  }
}

class FileRulePackageRepository implements RulePackageRepository {
  readonly kind = "file" as const;
  private readonly memory = new MemoryRulePackageRepository();
  private readonly ready: Promise<void>;
  private mutations: Promise<unknown> = Promise.resolve();

  constructor(private readonly path: string) {
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    try {
      this.memory.restore(JSON.parse(await readFile(this.path, "utf8")) as Partial<RuleFileSnapshot>);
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

  create(record: RulePackageRecord, version: RulePackageVersion): Promise<void> { return this.mutate(() => this.memory.create(record, version)); }
  append(record: RulePackageRecord, version: RulePackageVersion, expectedLatestVersion: number): Promise<void> { return this.mutate(() => this.memory.append(record, version, expectedLatestVersion)); }
  get(id: string): Promise<RulePackageRecord | null> { return this.read(() => this.memory.get(id)); }
  getVersion(id: string, version: number): Promise<RulePackageVersion | null> { return this.read(() => this.memory.getVersion(id, version)); }
  listByOwner(ownerUserId: string, limit: number): Promise<RulePackageRecord[]> { return this.read(() => this.memory.listByOwner(ownerUserId, limit)); }
  listPublic(limit: number): Promise<RulePackageRecord[]> { return this.read(() => this.memory.listPublic(limit)); }
  publish(record: RulePackageRecord, expectedLatestVersion: number): Promise<void> { return this.mutate(() => this.memory.publish(record, expectedLatestVersion)); }
  deleteByOwner(ownerUserId: string): Promise<number> { return this.mutate(() => this.memory.deleteByOwner(ownerUserId)); }
}

class PostgresRulePackageRepository implements RulePackageRepository {
  readonly kind = "postgres" as const;
  private initialized = false;
  private readonly sql;

  constructor(url: string) {
    this.sql = getPostgresClient(url);
  }

  private async initialize(): Promise<void> {
    if (this.initialized) return;
    await this.sql`select 1 from rule_packages limit 0`;
    await this.sql`select 1 from rule_package_versions limit 0`;
    this.initialized = true;
  }

  async healthCheck(): Promise<void> {
    await this.initialize();
    await this.sql`select 1`;
  }

  async create(record: RulePackageRecord, version: RulePackageVersion): Promise<void> {
    await this.initialize();
    await this.sql.begin(async (transaction) => {
      await transaction`
        insert into rule_packages (id, owner_user_id, visibility, latest_version, published_version, published_at, player_count, updated_at, payload)
        values (${record.id}, ${record.ownerUserId}, ${record.visibility}, ${record.latestVersion}, ${record.publishedVersion}, ${record.publishedAt}, ${record.playerCount}, ${record.updatedAt}, ${transaction.json(record as never)})
      `;
      await transaction`
        insert into rule_package_versions (package_id, version, payload, created_at)
        values (${record.id}, ${version.version}, ${transaction.json(version as never)}, ${version.createdAt})
      `;
    });
  }

  async append(record: RulePackageRecord, version: RulePackageVersion, expectedLatestVersion: number): Promise<void> {
    await this.initialize();
    await this.sql.begin(async (transaction) => {
      const updated = await transaction`
        update rule_packages
        set visibility = ${record.visibility}, latest_version = ${record.latestVersion}, published_version = ${record.publishedVersion},
            published_at = ${record.publishedAt}, player_count = ${record.playerCount},
            updated_at = ${record.updatedAt}, payload = ${transaction.json(record as never)}
        where id = ${record.id} and latest_version = ${expectedLatestVersion}
        returning id
      `;
      if (updated.length !== 1) throw new Error("RULE_VERSION_CONFLICT");
      await transaction`
        insert into rule_package_versions (package_id, version, payload, created_at)
        values (${record.id}, ${version.version}, ${transaction.json(version as never)}, ${version.createdAt})
      `;
    });
  }

  async get(id: string): Promise<RulePackageRecord | null> {
    await this.initialize();
    const rows = await this.sql<{ payload: RulePackageRecord }[]>`select payload from rule_packages where id = ${id} limit 1`;
    return rows[0]?.payload ?? null;
  }

  async getVersion(id: string, version: number): Promise<RulePackageVersion | null> {
    await this.initialize();
    const rows = await this.sql<{ payload: RulePackageVersion }[]>`
      select payload from rule_package_versions where package_id = ${id} and version = ${version} limit 1
    `;
    return rows[0]?.payload ?? null;
  }

  async listByOwner(ownerUserId: string, limit: number): Promise<RulePackageRecord[]> {
    await this.initialize();
    const rows = await this.sql<{ payload: RulePackageRecord }[]>`
      select payload from rule_packages where owner_user_id = ${ownerUserId} order by updated_at desc, id desc limit ${limit}
    `;
    return rows.map((row) => row.payload);
  }

  async listPublic(limit: number): Promise<RulePackageRecord[]> {
    await this.initialize();
    const rows = await this.sql<{ payload: RulePackageRecord }[]>`
      select payload from rule_packages
      where visibility = 'public' and published_version is not null
      order by published_at desc nulls last, updated_at desc, id desc limit ${limit}
    `;
    return rows.map((row) => row.payload);
  }

  async publish(record: RulePackageRecord, expectedLatestVersion: number): Promise<void> {
    await this.initialize();
    const rows = await this.sql`
      update rule_packages
      set visibility = ${record.visibility}, published_version = ${record.publishedVersion}, published_at = ${record.publishedAt},
          player_count = ${record.playerCount}, updated_at = ${record.updatedAt}, payload = ${this.sql.json(record as never)}
      where id = ${record.id} and latest_version = ${expectedLatestVersion}
      returning id
    `;
    if (rows.length !== 1) throw new Error("RULE_VERSION_CONFLICT");
  }

  async deleteByOwner(ownerUserId: string): Promise<number> {
    await this.initialize();
    const rows = await this.sql`delete from rule_packages where owner_user_id = ${ownerUserId} returning id`;
    return rows.length;
  }
}

const globalRules = globalThis as typeof globalThis & { __aiArenaRuleRepository?: RulePackageRepository };

export function getRulePackageRepository(): RulePackageRepository {
  if (!globalRules.__aiArenaRuleRepository) {
    const file = process.env.RULE_STORAGE_FILE || (process.env.ROOM_STORAGE_FILE ? `${process.env.ROOM_STORAGE_FILE}.rules.json` : "");
    globalRules.__aiArenaRuleRepository = process.env.DATABASE_URL
      ? new PostgresRulePackageRepository(process.env.DATABASE_URL)
      : file
        ? new FileRulePackageRepository(file)
        : new MemoryRulePackageRepository();
  }
  return globalRules.__aiArenaRuleRepository;
}

export function createMemoryRulePackageRepository(): RulePackageRepository {
  return new MemoryRulePackageRepository();
}

export function createFileRulePackageRepository(path: string): RulePackageRepository {
  return new FileRulePackageRepository(path);
}

export function createPostgresRulePackageRepository(url: string): RulePackageRepository {
  return new PostgresRulePackageRepository(url);
}

export function setRulePackageRepositoryForTests(repository: RulePackageRepository | undefined): void {
  if (process.env.NODE_ENV !== "test") throw new Error("仅测试环境可替换规则仓库");
  globalRules.__aiArenaRuleRepository = repository;
}
