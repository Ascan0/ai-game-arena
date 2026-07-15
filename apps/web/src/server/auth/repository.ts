import "server-only";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import postgres from "postgres";
import type { AuthRepository, AuthSnapshot, GuestUser, UserSession } from "./types";

class MemoryAuthRepository implements AuthRepository {
  readonly kind = "memory" as const;
  private readonly users = new Map<string, GuestUser>();
  private readonly sessions = new Map<string, UserSession>();

  async createGuest(user: GuestUser, session: UserSession): Promise<void> {
    this.users.set(user.id, structuredClone(user));
    this.sessions.set(session.idHash, structuredClone(session));
  }

  async getSession(idHash: string): Promise<{ user: GuestUser; session: UserSession } | null> {
    const session = this.sessions.get(idHash);
    if (!session) return null;
    const user = this.users.get(session.userId);
    return user ? { user: structuredClone(user), session: structuredClone(session) } : null;
  }

  async touchSession(idHash: string, lastSeenAt: string, expiresAt: string): Promise<void> {
    const session = this.sessions.get(idHash);
    if (!session) return;
    session.lastSeenAt = lastSeenAt;
    session.expiresAt = expiresAt;
  }

  async deleteSession(idHash: string): Promise<void> {
    this.sessions.delete(idHash);
  }

  async cleanupExpired(now = new Date()): Promise<number> {
    let deleted = 0;
    for (const [idHash, session] of this.sessions) {
      if (new Date(session.expiresAt) <= now) {
        this.sessions.delete(idHash);
        deleted += 1;
      }
    }
    return deleted;
  }

  dump(): AuthSnapshot {
    return {
      users: [...this.users.values()].map((item) => structuredClone(item)),
      sessions: [...this.sessions.values()].map((item) => structuredClone(item)),
    };
  }

  restore(snapshot: Partial<AuthSnapshot>): void {
    this.users.clear();
    this.sessions.clear();
    for (const user of snapshot.users ?? []) this.users.set(user.id, structuredClone(user));
    for (const session of snapshot.sessions ?? []) this.sessions.set(session.idHash, structuredClone(session));
  }
}

class FileAuthRepository implements AuthRepository {
  readonly kind = "file" as const;
  private readonly memory = new MemoryAuthRepository();
  private readonly ready: Promise<void>;
  private mutations: Promise<unknown> = Promise.resolve();

  constructor(private readonly path: string) {
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    try {
      this.memory.restore(JSON.parse(await readFile(this.path, "utf8")) as Partial<AuthSnapshot>);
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

  createGuest(user: GuestUser, session: UserSession): Promise<void> { return this.mutate(() => this.memory.createGuest(user, session)); }
  getSession(idHash: string): Promise<{ user: GuestUser; session: UserSession } | null> { return this.read(() => this.memory.getSession(idHash)); }
  touchSession(idHash: string, lastSeenAt: string, expiresAt: string): Promise<void> { return this.mutate(() => this.memory.touchSession(idHash, lastSeenAt, expiresAt)); }
  deleteSession(idHash: string): Promise<void> { return this.mutate(() => this.memory.deleteSession(idHash)); }
  cleanupExpired(now?: Date): Promise<number> { return this.mutate(() => this.memory.cleanupExpired(now)); }
}

class PostgresAuthRepository implements AuthRepository {
  readonly kind = "postgres" as const;
  private initialized = false;
  private readonly sql;

  constructor(url: string) {
    this.sql = postgres(url, { max: 5, idle_timeout: 20, connect_timeout: 10 });
  }

  private async initialize(): Promise<void> {
    if (this.initialized) return;
    await this.sql`
      create table if not exists arena_users (
        id text primary key,
        kind text not null check (kind = 'guest'),
        display_name text not null,
        created_at timestamptz not null,
        updated_at timestamptz not null
      )
    `;
    await this.sql`
      create table if not exists arena_sessions (
        id_hash text primary key,
        user_id text not null references arena_users(id) on delete cascade,
        created_at timestamptz not null,
        last_seen_at timestamptz not null,
        expires_at timestamptz not null
      )
    `;
    await this.sql`create index if not exists arena_sessions_expiry_idx on arena_sessions (expires_at)`;
    this.initialized = true;
  }

  async createGuest(user: GuestUser, session: UserSession): Promise<void> {
    await this.initialize();
    await this.sql.begin(async (sql) => {
      await sql`
        insert into arena_users (id, kind, display_name, created_at, updated_at)
        values (${user.id}, ${user.kind}, ${user.displayName}, ${user.createdAt}, ${user.updatedAt})
      `;
      await sql`
        insert into arena_sessions (id_hash, user_id, created_at, last_seen_at, expires_at)
        values (${session.idHash}, ${session.userId}, ${session.createdAt}, ${session.lastSeenAt}, ${session.expiresAt})
      `;
    });
  }

  async getSession(idHash: string): Promise<{ user: GuestUser; session: UserSession } | null> {
    await this.initialize();
    const rows = await this.sql<Array<{
      userId: string;
      kind: "guest";
      displayName: string;
      userCreatedAt: string;
      userUpdatedAt: string;
      idHash: string;
      sessionCreatedAt: string;
      lastSeenAt: string;
      expiresAt: string;
    }>>`
      select u.id as "userId", u.kind, u.display_name as "displayName",
        u.created_at as "userCreatedAt", u.updated_at as "userUpdatedAt",
        s.id_hash as "idHash", s.created_at as "sessionCreatedAt",
        s.last_seen_at as "lastSeenAt", s.expires_at as "expiresAt"
      from arena_sessions s join arena_users u on u.id = s.user_id
      where s.id_hash = ${idHash} limit 1
    `;
    const row = rows[0];
    if (!row) return null;
    return {
      user: { id: row.userId, kind: row.kind, displayName: row.displayName, createdAt: row.userCreatedAt, updatedAt: row.userUpdatedAt },
      session: { idHash: row.idHash, userId: row.userId, createdAt: row.sessionCreatedAt, lastSeenAt: row.lastSeenAt, expiresAt: row.expiresAt },
    };
  }

  async touchSession(idHash: string, lastSeenAt: string, expiresAt: string): Promise<void> {
    await this.initialize();
    await this.sql`update arena_sessions set last_seen_at = ${lastSeenAt}, expires_at = ${expiresAt} where id_hash = ${idHash}`;
  }

  async deleteSession(idHash: string): Promise<void> {
    await this.initialize();
    await this.sql`delete from arena_sessions where id_hash = ${idHash}`;
  }

  async cleanupExpired(now = new Date()): Promise<number> {
    await this.initialize();
    const rows = await this.sql`delete from arena_sessions where expires_at <= ${now.toISOString()} returning id_hash`;
    return rows.length;
  }
}

const globalAuth = globalThis as typeof globalThis & { __aiArenaAuthRepository?: AuthRepository };

export function getAuthRepository(): AuthRepository {
  if (!globalAuth.__aiArenaAuthRepository) {
    const roomFile = process.env.ROOM_STORAGE_FILE;
    const authFile = process.env.AUTH_STORAGE_FILE?.trim() || (roomFile ? `${roomFile}.auth.json` : undefined);
    globalAuth.__aiArenaAuthRepository = process.env.DATABASE_URL
      ? new PostgresAuthRepository(process.env.DATABASE_URL)
      : authFile
        ? new FileAuthRepository(authFile)
        : new MemoryAuthRepository();
  }
  return globalAuth.__aiArenaAuthRepository;
}

export function createMemoryAuthRepository(): AuthRepository {
  return new MemoryAuthRepository();
}

export function createFileAuthRepository(path: string): AuthRepository {
  return new FileAuthRepository(path);
}

export function setAuthRepositoryForTests(repository: AuthRepository | undefined): void {
  if (process.env.NODE_ENV !== "test") throw new Error("仅测试环境可替换认证仓库");
  globalAuth.__aiArenaAuthRepository = repository;
}
