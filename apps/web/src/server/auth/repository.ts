import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type postgres from "postgres";
import { getPostgresClient } from "../postgres";
import type { AccountActionToken, AuthRepository, AuthSnapshot, AuthUser, PendingAccountRegistration, UserSession } from "./types";

function clone<T>(value: T): T {
  return structuredClone(value);
}

function normalizeUser(value: Partial<AuthUser> & Pick<AuthUser, "id" | "displayName" | "createdAt" | "updatedAt">): AuthUser {
  const kind = value.kind === "account" && value.emailNormalized && value.passwordHash ? "account" : "guest";
  return {
    id: value.id,
    kind,
    displayName: value.displayName,
    ...(kind === "account" ? {
      emailNormalized: value.emailNormalized,
      passwordHash: value.passwordHash,
      ...(value.emailVerifiedAt ? { emailVerifiedAt: value.emailVerifiedAt } : {}),
    } : {}),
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
  private readonly actionTokens = new Map<string, AccountActionToken>();
  private readonly pendingRegistrations = new Map<string, PendingAccountRegistration>();

  async healthCheck(): Promise<void> {}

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

  async getUserById(userId: string): Promise<AuthUser | null> {
    const user = this.users.get(userId);
    return user ? clone(user) : null;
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
    for (const [idHash, token] of this.actionTokens) {
      if (new Date(token.expiresAt) <= now || token.consumedAt) {
        this.actionTokens.delete(idHash);
        deleted += 1;
      }
    }
    for (const [idHash, registration] of this.pendingRegistrations) {
      if (new Date(registration.expiresAt) <= now) {
        this.pendingRegistrations.delete(idHash);
        deleted += 1;
      }
    }
    const staleGuestCutoff = now.getTime() - 31 * 24 * 60 * 60 * 1_000;
    for (const [userId, user] of this.users) {
      if (
        user.kind === "guest"
        && new Date(user.updatedAt).getTime() <= staleGuestCutoff
        && ![...this.sessions.values()].some((session) => session.userId === userId)
      ) {
        this.users.delete(userId);
        deleted += 1;
      }
    }
    return deleted;
  }

  async createActionToken(token: AccountActionToken): Promise<void> {
    for (const [idHash, existing] of this.actionTokens) {
      if (existing.userId === token.userId && existing.purpose === token.purpose && !existing.consumedAt) this.actionTokens.delete(idHash);
    }
    this.actionTokens.set(token.idHash, clone(token));
  }

  async createPendingRegistration(registration: PendingAccountRegistration): Promise<void> {
    const guest = this.users.get(registration.guestUserId);
    if (!guest || guest.kind !== "guest") throw new Error("未登录或会话已过期");
    if (await this.getUserByEmail(registration.emailNormalized)) throw new Error("REGISTRATION_CONFLICT");
    for (const [idHash, existing] of this.pendingRegistrations) {
      if (existing.guestUserId === registration.guestUserId || existing.emailNormalized === registration.emailNormalized) {
        this.pendingRegistrations.delete(idHash);
      }
    }
    this.pendingRegistrations.set(registration.idHash, clone(registration));
  }

  async completePendingRegistration(idHash: string, now: string): Promise<AuthUser | null> {
    const registration = this.pendingRegistrations.get(idHash);
    if (!registration || registration.expiresAt <= now) return null;
    const guest = this.users.get(registration.guestUserId);
    if (!guest || guest.kind !== "guest" || await this.getUserByEmail(registration.emailNormalized)) return null;
    const user: AuthUser = {
      ...guest,
      kind: "account",
      displayName: registration.displayName,
      emailNormalized: registration.emailNormalized,
      passwordHash: registration.passwordHash,
      emailVerifiedAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);
    for (const [tokenHash, existing] of this.pendingRegistrations) {
      if (existing.guestUserId === user.id || existing.emailNormalized === registration.emailNormalized) {
        this.pendingRegistrations.delete(tokenHash);
      }
    }
    return clone(user);
  }

  async getValidActionTokenUserId(idHash: string, purpose: AccountActionToken["purpose"], now: string): Promise<string | null> {
    const token = this.actionTokens.get(idHash);
    return token && token.purpose === purpose && !token.consumedAt && token.expiresAt > now ? token.userId : null;
  }

  async verifyEmailToken(idHash: string, now: string): Promise<AuthUser | null> {
    const token = this.actionTokens.get(idHash);
    if (!token || token.purpose !== "verify_email" || token.consumedAt || token.expiresAt <= now) return null;
    const user = this.users.get(token.userId);
    if (!user || user.kind !== "account") return null;
    for (const sibling of this.actionTokens.values()) {
      if (sibling.userId === token.userId && sibling.purpose === "verify_email" && !sibling.consumedAt) sibling.consumedAt = now;
    }
    user.emailVerifiedAt = now;
    user.updatedAt = now;
    return clone(user);
  }

  async resetPasswordWithToken(idHash: string, passwordHash: string, now: string): Promise<AuthUser | null> {
    const token = this.actionTokens.get(idHash);
    if (!token || token.purpose !== "reset_password" || token.consumedAt || token.expiresAt <= now) return null;
    const user = this.users.get(token.userId);
    if (!user || user.kind !== "account") return null;
    for (const sibling of this.actionTokens.values()) {
      if (sibling.userId === token.userId && sibling.purpose === "reset_password" && !sibling.consumedAt) sibling.consumedAt = now;
    }
    user.passwordHash = passwordHash;
    user.updatedAt = now;
    for (const [sessionHash, session] of this.sessions) if (session.userId === user.id) this.sessions.delete(sessionHash);
    return clone(user);
  }

  async deleteAccount(userId: string): Promise<boolean> {
    const deleted = this.users.delete(userId);
    for (const [idHash, session] of this.sessions) if (session.userId === userId) this.sessions.delete(idHash);
    for (const [idHash, token] of this.actionTokens) if (token.userId === userId) this.actionTokens.delete(idHash);
    for (const [idHash, registration] of this.pendingRegistrations) if (registration.guestUserId === userId) this.pendingRegistrations.delete(idHash);
    return deleted;
  }

  dump(): AuthSnapshot {
    return {
      version: 4,
      users: [...this.users.values()].map(clone),
      sessions: [...this.sessions.values()].map(clone),
      actionTokens: [...this.actionTokens.values()].map(clone),
      pendingRegistrations: [...this.pendingRegistrations.values()].map(clone),
    };
  }

  restore(snapshot: Partial<AuthSnapshot>): void {
    this.users.clear();
    this.sessions.clear();
    this.actionTokens.clear();
    this.pendingRegistrations.clear();
    for (const user of snapshot.users ?? []) {
      const normalized = normalizeUser(user);
      this.users.set(normalized.id, normalized);
    }
    for (const session of snapshot.sessions ?? []) {
      const normalized = normalizeSession(session);
      if (this.users.has(normalized.userId)) this.sessions.set(normalized.idHash, normalized);
    }
    for (const token of snapshot.actionTokens ?? []) {
      if (this.users.has(token.userId)) this.actionTokens.set(token.idHash, clone(token));
    }
    for (const registration of snapshot.pendingRegistrations ?? []) {
      const guest = this.users.get(registration.guestUserId);
      if (guest?.kind === "guest") this.pendingRegistrations.set(registration.idHash, clone(registration));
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

  async healthCheck(): Promise<void> { await this.ready; await this.mutations; }

  createGuest(user: AuthUser, session: UserSession): Promise<void> { return this.mutate(() => this.memory.createGuest(user, session)); }
  getSession(idHash: string): Promise<{ user: AuthUser; session: UserSession } | null> { return this.read(() => this.memory.getSession(idHash)); }
  getUserByEmail(emailNormalized: string): Promise<AuthUser | null> { return this.read(() => this.memory.getUserByEmail(emailNormalized)); }
  getUserById(userId: string): Promise<AuthUser | null> { return this.read(() => this.memory.getUserById(userId)); }
  createSession(session: UserSession): Promise<void> { return this.mutate(() => this.memory.createSession(session)); }
  listSessions(userId: string): Promise<UserSession[]> { return this.read(() => this.memory.listSessions(userId)); }
  touchSession(idHash: string, lastSeenAt: string, expiresAt: string): Promise<void> { return this.mutate(() => this.memory.touchSession(idHash, lastSeenAt, expiresAt)); }
  deleteSession(idHash: string): Promise<void> { return this.mutate(() => this.memory.deleteSession(idHash)); }
  deleteUserSession(userId: string, sessionId: string): Promise<boolean> { return this.mutate(() => this.memory.deleteUserSession(userId, sessionId)); }
  deleteOtherSessions(userId: string, currentSessionId: string): Promise<number> { return this.mutate(() => this.memory.deleteOtherSessions(userId, currentSessionId)); }
  cleanupExpired(now?: Date): Promise<number> { return this.mutate(() => this.memory.cleanupExpired(now)); }
  createActionToken(token: AccountActionToken): Promise<void> { return this.mutate(() => this.memory.createActionToken(token)); }
  createPendingRegistration(registration: PendingAccountRegistration): Promise<void> { return this.mutate(() => this.memory.createPendingRegistration(registration)); }
  completePendingRegistration(idHash: string, now: string): Promise<AuthUser | null> { return this.mutate(() => this.memory.completePendingRegistration(idHash, now)); }
  getValidActionTokenUserId(idHash: string, purpose: AccountActionToken["purpose"], now: string): Promise<string | null> { return this.read(() => this.memory.getValidActionTokenUserId(idHash, purpose, now)); }
  verifyEmailToken(idHash: string, now: string): Promise<AuthUser | null> { return this.mutate(() => this.memory.verifyEmailToken(idHash, now)); }
  resetPasswordWithToken(idHash: string, passwordHash: string, now: string): Promise<AuthUser | null> { return this.mutate(() => this.memory.resetPasswordWithToken(idHash, passwordHash, now)); }
  deleteAccount(userId: string): Promise<boolean> { return this.mutate(() => this.memory.deleteAccount(userId)); }
}

type DbUserRow = {
  id: string;
  kind: "guest" | "account";
  displayName: string;
  emailNormalized: string | null;
  passwordHash: string | null;
  emailVerifiedAt: string | Date | null;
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
      ? {
        emailNormalized: row.emailNormalized,
        passwordHash: row.passwordHash,
        ...(row.emailVerifiedAt ? { emailVerifiedAt: iso(row.emailVerifiedAt) } : {}),
      }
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
    this.sql = getPostgresClient(url);
  }

  private async initialize(): Promise<void> {
    if (this.initialized) return;
    await this.sql`select 1 from arena_users limit 0`;
    await this.sql`select 1 from arena_sessions limit 0`;
    await this.sql`select 1 from account_action_tokens limit 0`;
    await this.sql`select 1 from pending_account_registrations limit 0`;
    this.initialized = true;
  }

  private async insertSession(sql: postgres.TransactionSql, session: UserSession): Promise<void> {
    await sql`
      insert into arena_sessions (id_hash, public_id, user_id, user_agent, created_at, last_seen_at, expires_at)
      values (${session.idHash}, ${session.id}, ${session.userId}, ${session.userAgent}, ${session.createdAt}, ${session.lastSeenAt}, ${session.expiresAt})
    `;
  }

  async healthCheck(): Promise<void> {
    await this.initialize();
    await this.sql`select 1`;
  }

  async createGuest(user: AuthUser, session: UserSession): Promise<void> {
    await this.initialize();
    await this.sql.begin(async (sql) => {
      await sql`
        insert into arena_users (id, kind, display_name, email_normalized, password_hash, email_verified_at, created_at, updated_at)
        values (${user.id}, ${user.kind}, ${user.displayName}, ${user.emailNormalized ?? null}, ${user.passwordHash ?? null}, ${user.emailVerifiedAt ?? null}, ${user.createdAt}, ${user.updatedAt})
      `;
      await this.insertSession(sql, session);
    });
  }

  async getSession(idHash: string): Promise<{ user: AuthUser; session: UserSession } | null> {
    await this.initialize();
    const rows = await this.sql<Array<DbUserRow & DbSessionRow>>`
      select u.id, u.kind, u.display_name as "displayName", u.email_normalized as "emailNormalized",
        u.password_hash as "passwordHash", u.email_verified_at as "emailVerifiedAt", u.created_at as "createdAt", u.updated_at as "updatedAt",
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
        password_hash as "passwordHash", email_verified_at as "emailVerifiedAt", created_at as "createdAt", updated_at as "updatedAt"
      from arena_users where email_normalized = ${emailNormalized} limit 1
    `;
    return rows[0] ? mapUser(rows[0]) : null;
  }

  async getUserById(userId: string): Promise<AuthUser | null> {
    await this.initialize();
    const rows = await this.sql<Array<DbUserRow>>`
      select id, kind, display_name as "displayName", email_normalized as "emailNormalized",
        password_hash as "passwordHash", email_verified_at as "emailVerifiedAt", created_at as "createdAt", updated_at as "updatedAt"
      from arena_users where id = ${userId} limit 1
    `;
    return rows[0] ? mapUser(rows[0]) : null;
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
    const staleGuestCutoff = new Date(now.getTime() - 31 * 24 * 60 * 60 * 1_000).toISOString();
    const [sessions, tokens, registrations, guests] = await this.sql.begin(async (sql) => {
      const deletedSessions = await sql`delete from arena_sessions where expires_at <= ${now.toISOString()} returning id_hash`;
      const deletedTokens = await sql`delete from account_action_tokens where expires_at <= ${now.toISOString()} or consumed_at is not null returning token_hash`;
      const deletedRegistrations = await sql`delete from pending_account_registrations where expires_at <= ${now.toISOString()} returning token_hash`;
      await sql`
        delete from rule_packages where visibility = 'private' and owner_user_id in (
          select id from arena_users where kind = 'guest' and updated_at <= ${staleGuestCutoff}
            and not exists (select 1 from arena_sessions where arena_sessions.user_id = arena_users.id)
        )
      `;
      const deletedGuests = await sql`
        delete from arena_users where kind = 'guest' and updated_at <= ${staleGuestCutoff}
          and not exists (select 1 from arena_sessions where arena_sessions.user_id = arena_users.id)
        returning id
      `;
      return [deletedSessions, deletedTokens, deletedRegistrations, deletedGuests];
    });
    return sessions.length + tokens.length + registrations.length + guests.length;
  }

  async createActionToken(token: AccountActionToken): Promise<void> {
    await this.initialize();
    await this.sql.begin(async (sql) => {
      await sql`select id from arena_users where id = ${token.userId} for update`;
      await sql`delete from account_action_tokens where user_id = ${token.userId} and purpose = ${token.purpose} and consumed_at is null`;
      await sql`
        insert into account_action_tokens (token_hash, user_id, purpose, created_at, expires_at, consumed_at)
        values (${token.idHash}, ${token.userId}, ${token.purpose}, ${token.createdAt}, ${token.expiresAt}, ${token.consumedAt ?? null})
      `;
    });
  }

  async createPendingRegistration(registration: PendingAccountRegistration): Promise<void> {
    await this.initialize();
    try {
      await this.sql.begin(async (sql) => {
        const guests = await sql`
          select id from arena_users where id = ${registration.guestUserId} and kind = 'guest' for update
        `;
        if (guests.length === 0) throw new Error("未登录或会话已过期");
        const accounts = await sql`
          select id from arena_users where email_normalized = ${registration.emailNormalized} limit 1
        `;
        if (accounts.length > 0) throw new Error("REGISTRATION_CONFLICT");
        await sql`
          delete from pending_account_registrations
          where guest_user_id = ${registration.guestUserId} or email_normalized = ${registration.emailNormalized}
        `;
        await sql`
          insert into pending_account_registrations
            (token_hash, guest_user_id, email_normalized, display_name, password_hash, created_at, expires_at)
          values
            (${registration.idHash}, ${registration.guestUserId}, ${registration.emailNormalized}, ${registration.displayName},
             ${registration.passwordHash}, ${registration.createdAt}, ${registration.expiresAt})
        `;
      });
    } catch (error) {
      if ((error as { code?: string }).code === "23505") throw new Error("REGISTRATION_CONFLICT");
      throw error;
    }
  }

  async completePendingRegistration(idHash: string, now: string): Promise<AuthUser | null> {
    await this.initialize();
    try {
      return await this.sql.begin(async (sql) => {
        const registrations = await sql<Array<{
          guestUserId: string;
          emailNormalized: string;
          displayName: string;
          passwordHash: string;
        }>>`
          select guest_user_id as "guestUserId", email_normalized as "emailNormalized",
            display_name as "displayName", password_hash as "passwordHash"
          from pending_account_registrations
          where token_hash = ${idHash} and expires_at > ${now}
          for update
        `;
        const registration = registrations[0];
        if (!registration) return null;
        const users = await sql<Array<DbUserRow>>`
          update arena_users set kind = 'account', display_name = ${registration.displayName},
            email_normalized = ${registration.emailNormalized}, password_hash = ${registration.passwordHash},
            email_verified_at = ${now}, updated_at = ${now}
          where id = ${registration.guestUserId} and kind = 'guest'
            and not exists (
              select 1 from arena_users existing
              where existing.email_normalized = ${registration.emailNormalized}
                and existing.id <> ${registration.guestUserId}
            )
          returning id, kind, display_name as "displayName", email_normalized as "emailNormalized",
            password_hash as "passwordHash", email_verified_at as "emailVerifiedAt", created_at as "createdAt", updated_at as "updatedAt"
        `;
        if (!users[0]) return null;
        await sql`
          delete from pending_account_registrations
          where guest_user_id = ${registration.guestUserId} or email_normalized = ${registration.emailNormalized}
        `;
        return mapUser(users[0]);
      });
    } catch (error) {
      if ((error as { code?: string }).code === "23505") return null;
      throw error;
    }
  }

  async getValidActionTokenUserId(idHash: string, purpose: AccountActionToken["purpose"], now: string): Promise<string | null> {
    await this.initialize();
    const rows = await this.sql<Array<{ userId: string }>>`
      select user_id as "userId" from account_action_tokens
      where token_hash = ${idHash} and purpose = ${purpose} and consumed_at is null and expires_at > ${now}
      limit 1
    `;
    return rows[0]?.userId ?? null;
  }

  async verifyEmailToken(idHash: string, now: string): Promise<AuthUser | null> {
    await this.initialize();
    return this.sql.begin(async (sql) => {
      const tokens = await sql<Array<{ userId: string }>>`
        select user_id as "userId" from account_action_tokens
        where token_hash = ${idHash} and purpose = 'verify_email' and consumed_at is null and expires_at > ${now}
        for update
      `;
      if (!tokens[0]) return null;
      await sql`
        update account_action_tokens set consumed_at = ${now}
        where user_id = ${tokens[0].userId} and purpose = 'verify_email' and consumed_at is null
      `;
      const users = await sql<Array<DbUserRow>>`
        update arena_users set email_verified_at = ${now}, updated_at = ${now}
        where id = ${tokens[0].userId} and kind = 'account'
        returning id, kind, display_name as "displayName", email_normalized as "emailNormalized",
          password_hash as "passwordHash", email_verified_at as "emailVerifiedAt", created_at as "createdAt", updated_at as "updatedAt"
      `;
      return users[0] ? mapUser(users[0]) : null;
    });
  }

  async resetPasswordWithToken(idHash: string, passwordHash: string, now: string): Promise<AuthUser | null> {
    await this.initialize();
    return this.sql.begin(async (sql) => {
      const tokens = await sql<Array<{ userId: string }>>`
        select user_id as "userId" from account_action_tokens
        where token_hash = ${idHash} and purpose = 'reset_password' and consumed_at is null and expires_at > ${now}
        for update
      `;
      if (!tokens[0]) return null;
      await sql`
        update account_action_tokens set consumed_at = ${now}
        where user_id = ${tokens[0].userId} and purpose = 'reset_password' and consumed_at is null
      `;
      const users = await sql<Array<DbUserRow>>`
        update arena_users set password_hash = ${passwordHash}, updated_at = ${now}
        where id = ${tokens[0].userId} and kind = 'account'
        returning id, kind, display_name as "displayName", email_normalized as "emailNormalized",
          password_hash as "passwordHash", email_verified_at as "emailVerifiedAt", created_at as "createdAt", updated_at as "updatedAt"
      `;
      if (!users[0]) return null;
      await sql`delete from arena_sessions where user_id = ${tokens[0].userId}`;
      return mapUser(users[0]);
    });
  }

  async deleteAccount(userId: string): Promise<boolean> {
    await this.initialize();
    const rows = await this.sql`delete from arena_users where id = ${userId} and kind = 'account' returning id`;
    return rows.length > 0;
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

export function createPostgresAuthRepository(url: string): AuthRepository {
  return new PostgresAuthRepository(url);
}

export function setAuthRepositoryForTests(repository: AuthRepository | undefined): void {
  if (process.env.NODE_ENV !== "test") throw new Error("仅测试环境可替换认证仓库");
  globalAuth.__aiArenaAuthRepository = repository;
}
