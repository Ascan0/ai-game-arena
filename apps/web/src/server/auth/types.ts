export interface GuestUser {
  id: string;
  kind: "guest";
  displayName: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserSession {
  idHash: string;
  userId: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

export interface AuthSnapshot {
  users: GuestUser[];
  sessions: UserSession[];
}

export interface AuthRepository {
  readonly kind: "memory" | "file" | "postgres";
  createGuest(user: GuestUser, session: UserSession): Promise<void>;
  getSession(idHash: string): Promise<{ user: GuestUser; session: UserSession } | null>;
  touchSession(idHash: string, lastSeenAt: string, expiresAt: string): Promise<void>;
  deleteSession(idHash: string): Promise<void>;
  cleanupExpired(now?: Date): Promise<number>;
}

