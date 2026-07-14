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
  fallback: boolean;
  error?: string;
}

export interface RoomRecord {
  id: string;
  revision: number;
  name: string;
  isPublic: boolean;
  hostTokenHash: string;
  access: SeatAccess[];
  game: GameState;
  modelRuns: ModelRunLog[];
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
