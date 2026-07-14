import type { GameState, GameView } from "@ai-arena/game-core";

export interface SeatAccess {
  seatId: number;
  inviteTokenHash: string | null;
  seatTokenHash: string | null;
}

export interface ModelRunLog {
  seatId: number;
  provider: string;
  model: string;
  latencyMs: number;
  status: "success" | "error";
  createdAt: string;
  error?: string;
}

export interface EncryptedSecret {
  version: 1;
  iv: string;
  ciphertext: string;
  authTag: string;
}

export interface SeatModelCredential {
  seatId: number;
  provider: string;
  model: string;
  temperature: number;
  baseUrl?: string;
  strategy?: string;
  apiKey: EncryptedSecret;
  updatedAt: string;
}

export interface ModelSeatConfiguration {
  seatId: number;
  provider: string;
  model: string;
  temperature: number;
  baseUrl?: string;
  strategy?: string;
  configured: boolean;
  updatedAt?: string;
}

export interface AutomationBlock {
  seatId: number;
  message: string;
  createdAt: string;
}

export interface RoomRecord {
  id: string;
  revision: number;
  name: string;
  isPublic: boolean;
  hostTokenHash: string;
  access: SeatAccess[];
  game: GameState;
  modelCredentials: SeatModelCredential[];
  modelRuns: ModelRunLog[];
  automationBlock: AutomationBlock | null;
  createdAt: string;
  updatedAt: string;
}

export interface RoomSummary {
  id: string;
  name: string;
  status: GameState["status"];
  day: number;
  occupiedHumans: number;
  totalHumans: number;
  createdAt: string;
}

export interface RoomViewResponse {
  room: RoomSummary;
  view: GameView;
  viewerSeatId: number | null;
  isHost: boolean;
  modelConfigurations: ModelSeatConfiguration[];
  automation: {
    pending: boolean;
    blocked: AutomationBlock | null;
  };
  modelRuns: ModelRunLog[];
}

export interface CreatedRoom {
  roomId: string;
  hostToken: string;
  seatToken: string;
  invites: Array<{ seatId: number; inviteToken: string }>;
  started: boolean;
}

export interface RoomRepository {
  readonly kind: "memory" | "postgres";
  create(room: RoomRecord): Promise<void>;
  get(id: string): Promise<RoomRecord | null>;
  save(room: RoomRecord, expectedRevision: number): Promise<void>;
  listPublic(limit: number): Promise<RoomRecord[]>;
}
