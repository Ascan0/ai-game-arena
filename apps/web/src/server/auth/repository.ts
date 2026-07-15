import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import postgres from "postgres";
import type { AuthRepository, AuthSnapshot, AuthUser, UserSession } from "./types";

function clone<T>(value: T): T {
  return structuredClone(value);
}

function normalizeUser(value: Partial<AuthUser> & Pick<AuthUser, "id" | "displayName" | "createdAt" | "updatedAt">): AuthUser {
  const kind = value.kind === "account" && value.emailNormalized && value.passwordHash ? "account" : "guest";
  return {
    id: value.id,
    kind,
    displayName: value.displayName,
    ...(kind === "account" ? { emailNormalized: value.emailNormalized, passwordHash: value.passwordHash } : {}),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}

function normalizeSession(value: Partial<UserSession> & Pick<UserSession, "idHash" | "userId" | "createdAt" | "lastSeenAt" | "expiresAt">): UserSession {
  return {
    id: value.id || randomUUID(),
    idHash: value.idHash,
    userId: value.userId,
    userAgent: value.userAgent?.slice(0, 160) || "未知设备",
    createdAt: value.createdAt,
    lastSeenAt: value.lastSeenAt,
    expiresAt: value.expiresAt,
  };
}

class MemoryAuthRepository implements AuthRepository {
  readonly kind = "memory" as const;
  private readonly users = new Map<string, AuthUser>();
  private readonly sessions = new Map<string, UserSession>();

  async createGuest(user: AuthUser, session: UserSession): Promise<void> {
    this.users.set(user.id, clone(user));
    this.sessions.set(session.idHash, clone(session));
  }

  async getSession(idHash: string): Promise<{ user: AuthUser; session: UserSession } | null> {
    const session = this.sessions.get(idHash);
    if (!session) return null;
    const user = this.users.get(session.userId);
    return user ? { user: clone(user), session: clone(session) } : null;
  }

  async getUserByEmail(emailNormalized: string): Promise<AuthUser | null> {
    for (const user of this.users.values()) {
      if (user.kind === "account" && user.emailNormalized === emailNormalized) return clone(user);
    }
    return null;
  }

  async upgradeGuestToAccount(user: AuthUser, previousSessionHash: string, session: UserSession): Promise<void> {
    const current = this.users.get(user.id);
    if (!current || current.kind !== "guest") throw new Error("当前身份已经是正式账号");
    const duplicate = await this.getUserByEmail(user.emailNormalized ?? "");
    if (duplicate && duplicate.id !== user.id) throw new Error("该邮箱已注册");
    this.users.set(user.id, clone(user));
    this.sessions.delete(previousSessionHash);
    this.sessions.set(session.idHash, clone(session));
  }

  async createSession(session: UserSession): Promise<void> {
    if (!this.users.has(session.userId)) throw new Error("账号不存在");
    this.sessions.set(session.idHash, clone(session));
  }

  async listSessions(userId: string): Promise<UserSession[]> {
    return [...this.sessions.values()]
      .filter((session) => session.userId === userId)
      .sort((left, right) => right.lastSeenAt.localeCompare(left.lastSeenAt))
      .map(clone);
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

  async deleteUserSession(userId: string, sessionId: string): Promise<boolean> {
    for (const [idHash, session] of this.sessions) {
      if (session.userId === userId && session.id === sessionId) {
        this.sessions.delete(idHash);
        return true;
      }
    }
    return false;
  }

  async deleteOtherSessions(userId: string, currentSessionId: string): Promise<number> {
    let deleted = 0;
    for (const [idHash, session] of this.sessions) {
      if (session.userId === userId && session.id !== currentSessionId) {
        this.sessions.delete(idHash);
        deleted += 1;
      }
    }
    return deleted;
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
      version: 2,
      users: [...this.users.values()].map(clone),
      sessions: [...this.sessions.values()].map(clone),
    };
  }

  restore(snapshot: Partial<AuthSnapshot>): void {
    this.users.clear();
    this.sessions.clear();
    for (const user of snapshot.users ?? []) {
      const normalized = normalizeUser(user);
      this.users.set(normalized.id, normalized);
    }
    for (const session of snapshot.sessions ?? []) {
      const normalized = normalizeSession(session);
      if (this.users.has(normalized.userId)) this.sessions.set(normalized.idHash, normalized);
    }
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

  createGuest(user: AuthUser, session: UserSession): Promise<void> { return this.mutate(() => this.memory.createGuest(user, session)); }
  getSession(idHash: string): Promise<{ user: AuthUser; session: UserSession } | null> { return this.read(() => this.memory.getSession(idHash)); }
  getUserByEmail(emailNormalized: string): Promise<AuthUser | null> { return this.read(() => this.memory.getUserByEmail(emailNormalized)); }
  upgradeGuestToAccount(user: AuthUser, previousSessionHash: string, session: UserSession): Promise<void> { return this.mutate(() => this.memory.upgradeGuestToAccount(user, previousSessionHash, session)); }
  createSession(session: UserSession): Promise<void> { return this.mutate(() => this.memory.createSession(session)); }
  listSessions(userId: string): Promise<UserSession[]> { return this.read(() => this.memory.listSessions(userId)); }
  touchSession(idHash: string, lastSeenAt: string, expiresAt: string): Promise<void> { return this.mutate(() => this.memory.touchSession(idHash, lastSeenAt, expiresAt)); }
  deleteSession(idHash: string): Promise<void> { return this.mutate(() => this.memory.deleteSession(idHash)); }
  deleteUserSession(userId: string, sessionId: string): Promise<boolean> { return this.mutate(() => this.memory.deleteUserSession(userId, sessionId)); }
  deleteOtherSessions(userId: string, currentSessionId: string): Promise<number> { return this.mutate(() => this.memory.deleteOtherSessions(userId, currentSessionId)); }
  cleanupExpired(now?: Date): Promise<number> { return this.mutate(() => this.memory.cleanupExpired(now)); }
}

type DbUserRow = {
  id: string;
  kind: "guest" | "account";
  displayName: string;
  emailNormalized: string | null;
  passwordHash: string | null;
  createdAt: string | Date;
  updatedAt: string | Date;
};

type DbSessionRow = {
  id: string;
  idHash: string;
  userId: string;
  userAgent: string;
  createdAt: string | Date;
  lastSeenAt: string | Date;
  expiresAt: string | Date;
};

function iso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapUser(row: DbUserRow): AuthUser {
  return {
    id: row.id,
    kind: row.kind,
    displayName: row.displayName,
    ...(row.kind === "account" && row.emailNormalized && row.passwordHash
      ? { emailNormalized: row.emailNormalized, passwordHash: row.passwordHash }
      : {}),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

function mapSession(row: DbSessionRow): UserSession {
  return {
    id: row.id,
    idHash: row.idHash,
    userId: row.userId,
    userAgent: row.userAgent,
    createdAt: iso(row.createdAt),
    lastSeenAt: iso(row.lastSeenAt),
    expiresAt: iso(row.expiresAt),
  };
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
        kind text not null check (kind in ('guest', 'account')),
        display_name text not null,
        email_normalized text,
        password_hash text,
        created_at timestamptz not null,
        updated_at timestamptz not null
      )
    `;
    await this.sql`alter table arena_users add column if not exists email_normalized text`;
    await this.sql`alter table arena_users add column if not exists password_hash text`;
    await this.sql`alter table arena_users drop constraint if exists arena_users_kind_check`;
    await this.sql`alter table arena_users add constraint arena_users_kind_check check (kind in ('guest', 'account'))`;
    await this.sql`create unique index if not exists arena_users_email_unique_idx on arena_users (email_normalized) where email_normalized is not null`;
    await this.sql`
      create table if not exists arena_sessions (
        id_hash text primary key,
        public_id text,
        user_id text not null references arena_users(id) on delete cascade,
        user_agent text,
        created_at timestamptz not null,
        last_seen_at timestamptz not null,
        expires_at timestamptz not null
      )
    `;
    await this.sql`alter table arena_sessions add column if not exists public_id text`;
    await this.sql`alter table arena_sessions add column if not exists user_agent text`;
    await this.sql`update arena_sessions set public_id = substr(md5(id_hash || created_at::text), 1, 32) where public_id is null`;
    await this.sql`update arena_sessions set user_agent = '未知设备' where user_agent is null`;
    await this.sql`alter table arena_sessions alter column public_id set not null`;
    await this.sql`alter table arena_sessions alter column user_agent set not null`;
    await this.sql`create unique index if not exists arena_sessions_public_id_idx on arena_sessions (public_id)`;
    await this.sql`create index if not exists arena_sessions_expiry_idx on arena_sessions (expires_at)`;
    this.initialized = true;
  }

  private async insertSession(sql: postgres.TransactionSql, session: UserSession): Promise<void> {
    await sql`
      insert into arena_sessions (id_hash, public_id, user_id, user_agent, created_at, last_seen_at, expires_at)
      values (${session.idHash}, ${session.id}, ${session.userId}, ${session.userAgent}, ${session.createdAt}, ${session.lastSeenAt}, ${session.expiresAt})
    `;
  }

  async createGuest(user: AuthUser, session: UserSession): Promise<void> {
    await this.initialize();
    await this.sql.begin(async (sql) => {
      await sql`
        insert into arena_users (id, kind, display_name, email_normalized, password_hash, created_at, updated_at)
        values (${user.id}, ${user.kind}, ${user.displayName}, ${user.emailNormalized ?? null}, ${user.passwordHash ?? null}, ${user.createdAt}, ${user.updatedAt})
      `;
      await this.insertSession(sql, session);
    });
  }

  async getSession(idHash: string): Promise<{ user: AuthUser; session: UserSession } | null> {
    await this.initialize();
    const rows = await this.sql<Array<DbUserRow & DbSessionRow>>`
      select u.id, u.kind, u.display_name as "displayName", u.email_normalized as "emailNormalized",
        u.password_hash as "passwordHash", u.created_at as "createdAt", u.updated_at as "updatedAt",
        s.public_id as "sessionId", s.id_hash as "idHash", s.user_id as "userId",
        s.user_agent as "userAgent", s.created_at as "sessionCreatedAt",
        s.last_seen_at as "lastSeenAt", s.expires_at as "expiresAt"
      from arena_sessions s join arena_users u on u.id = s.user_id
      where s.id_hash = ${idHash} limit 1
    `;
    const row = rows[0] as (DbUserRow & DbSessionRow & { sessionId: string; sessionCreatedAt: string | Date }) | undefined;
    if (!row) return null;
    return {
      user: mapUser(row),
      session: mapSession({ ...row, id: row.sessionId, createdAt: row.sessionCreatedAt }),
    };
  }

  async getUserByEmail(emailNormalized: string): Promise<AuthUser | null> {
    await this.initialize();
    const rows = await this.sql<Array<DbUserRow>>`
      select id, kind, display_name as "displayName", email_normalized as "emailNormalized",
        password_hash as "passwordHash", created_at as "createdAt", updated_at as "updatedAt"
      from arena_users where email_normalized = ${emailNormalized} limit 1
    `;
    return rows[0] ? mapUser(rows[0]) : null;
  }

  async upgradeGuestToAccount(user: AuthUser, previousSessionHash: string, session: UserSession): Promise<void> {
    await this.initialize();
    try {
      await this.sql.begin(async (sql) => {
        const updated = await sql`
          update arena_users set kind = 'account', display_name = ${user.displayName},
            email_normalized = ${user.emailNormalized ?? null}, password_hash = ${user.passwordHash ?? null},
            updated_at = ${user.updatedAt}
          where id = ${user.id} and kind = 'guest' returning id
        `;
        if (updated.length === 0) throw new Error("当前身份已经是正式账号");
        await sql`delete from arena_sessions where id_hash = ${previousSessionHash}`;
        await this.insertSession(sql, session);
      });
    } catch (error) {
      if ((error as { code?: string }).code === "23505") throw new Error("该邮箱已注册");
      throw error;
    }
  }

  async createSession(session: UserSession): Promise<void> {
    await this.initialize();
    await this.sql.begin((sql) => this.insertSession(sql, session));
  }

  async listSessions(userId: string): Promise<UserSession[]> {
    await this.initialize();
    const rows = await this.sql<Array<DbSessionRow>>`
      select public_id as id, id_hash as "idHash", user_id as "userId", user_agent as "userAgent",
        created_at as "createdAt", last_seen_at as "lastSeenAt", expires_at as "expiresAt"
      from arena_sessions where user_id = ${userId} order by last_seen_at desc
    `;
    return rows.map(mapSession);
  }

  async touchSession(idHash: string, lastSeenAt: string, expiresAt: string): Promise<void> {
    await this.initialize();
    await this.sql`update arena_sessions set last_seen_at = ${lastSeenAt}, expires_at = ${expiresAt} where id_hash = ${idHash}`;
  }

  async deleteSession(idHash: string): Promise<void> {
    await this.initialize();
    await this.sql`delete from arena_sessions where id_hash = ${idHash}`;
  }

  async deleteUserSession(userId: string, sessionId: string): Promise<boolean> {
    await this.initialize();
    const rows = await this.sql`delete from arena_sessions where user_id = ${userId} and public_id = ${sessionId} returning id_hash`;
    return rows.length > 0;
  }

  async deleteOtherSessions(userId: string, currentSessionId: string): Promise<number> {
    await this.initialize();
    const rows = await this.sql`delete from arena_sessions where user_id = ${userId} and public_id <> ${currentSessionId} returning id_hash`;
    return rows.length;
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
