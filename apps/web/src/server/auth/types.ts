export interface AuthUser {
  id: string;
  kind: "guest" | "account";
  displayName: string;
  emailNormalized?: string;
  passwordHash?: string;
  emailVerifiedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AccountActionToken {
  idHash: string;
  userId: string;
  purpose: "verify_email" | "reset_password";
  createdAt: string;
  expiresAt: string;
  consumedAt?: string;
}

export interface PendingAccountRegistration {
  idHash: string;
  guestUserId: string;
  emailNormalized: string;
  displayName: string;
  passwordHash: string;
  createdAt: string;
  expiresAt: string;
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
  version: 4;
  users: AuthUser[];
  sessions: UserSession[];
  actionTokens: AccountActionToken[];
  pendingRegistrations: PendingAccountRegistration[];
}

export interface AuthRepository {
  readonly kind: "memory" | "file" | "postgres";
  healthCheck(): Promise<void>;
  createGuest(user: AuthUser, session: UserSession): Promise<void>;
  getSession(idHash: string): Promise<{ user: AuthUser; session: UserSession } | null>;
  getUserByEmail(emailNormalized: string): Promise<AuthUser | null>;
  getUserById(userId: string): Promise<AuthUser | null>;
  createSession(session: UserSession): Promise<void>;
  listSessions(userId: string): Promise<UserSession[]>;
  touchSession(idHash: string, lastSeenAt: string, expiresAt: string): Promise<void>;
  deleteSession(idHash: string): Promise<void>;
  deleteUserSession(userId: string, sessionId: string): Promise<boolean>;
  deleteOtherSessions(userId: string, currentSessionId: string): Promise<number>;
  cleanupExpired(now?: Date): Promise<number>;
  createActionToken(token: AccountActionToken): Promise<void>;
  createPendingRegistration(registration: PendingAccountRegistration): Promise<void>;
  completePendingRegistration(idHash: string, now: string): Promise<AuthUser | null>;
  getValidActionTokenUserId(idHash: string, purpose: AccountActionToken["purpose"], now: string): Promise<string | null>;
  verifyEmailToken(idHash: string, now: string): Promise<AuthUser | null>;
  resetPasswordWithToken(idHash: string, passwordHash: string, now: string): Promise<AuthUser | null>;
  deleteAccount(userId: string): Promise<boolean>;
}
