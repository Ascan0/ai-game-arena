export interface AuthUser {
  id: string;
  kind: "guest" | "account";
  displayName: string;
  emailNormalized?: string;
  passwordHash?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserSession {
  id: string;
  idHash: string;
  userId: string;
  userAgent: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

export interface AuthSnapshot {
  version: 2;
  users: AuthUser[];
  sessions: UserSession[];
}

export interface AuthRepository {
  readonly kind: "memory" | "file" | "postgres";
  createGuest(user: AuthUser, session: UserSession): Promise<void>;
  getSession(idHash: string): Promise<{ user: AuthUser; session: UserSession } | null>;
  getUserByEmail(emailNormalized: string): Promise<AuthUser | null>;
  upgradeGuestToAccount(user: AuthUser, previousSessionHash: string, session: UserSession): Promise<void>;
  createSession(session: UserSession): Promise<void>;
  listSessions(userId: string): Promise<UserSession[]>;
  touchSession(idHash: string, lastSeenAt: string, expiresAt: string): Promise<void>;
  deleteSession(idHash: string): Promise<void>;
  deleteUserSession(userId: string, sessionId: string): Promise<boolean>;
  deleteOtherSessions(userId: string, currentSessionId: string): Promise<number>;
  cleanupExpired(now?: Date): Promise<number>;
}
