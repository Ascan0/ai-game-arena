import type { GameAction, GameState, GameView } from "@ai-arena/game-core";

export interface SeatAccess {
  seatId: number;
  userId?: string | null;
  lastSeenAt?: string;
  inviteTokenHash: string | null;
  seatTokenHash: string | null;
}

export interface ModelRunLog {
  seatId: number;
  provider: string;
  model: string;
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  status: "success" | "error";
  createdAt: string;
  error?: string;
}

export interface AutomationJob {
  id: string;
  roomId: string;
  seatId: number;
  expectedGameVersion: number;
  status: "pending" | "running" | "failed";
  attempts: number;
  availableAt: string;
  leaseOwner?: string;
  leaseUntil?: string;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface NewAutomationJob {
  id: string;
  roomId: string;
  seatId: number;
  expectedGameVersion: number;
  availableAt?: string;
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

export interface ModelBudget {
  maxTurns: number;
  maxTokens: number;
  turnsStarted: number;
  inputTokens: number;
  outputTokens: number;
}

export interface AgentMemory {
  seatId: number;
  summary: string;
  sourceGameVersion: number;
  updatedAt: string;
}

export interface RoomRecord {
  id: string;
  revision: number;
  name: string;
  isPublic: boolean;
  hostUserId?: string | null;
  hostTokenHash: string;
  access: SeatAccess[];
  game: GameState;
  modelCredentials: SeatModelCredential[];
  modelRuns: ModelRunLog[];
  modelBudget: ModelBudget;
  agentMemories: AgentMemory[];
  replayInitialGame: GameState | null;
  actionHistory: GameAction[];
  processedMutationIds?: string[];
  automationBlock: AutomationBlock | null;
  createdAt: string;
  updatedAt: string;
}

export interface RoomReplayResponse {
  schemaVersion: 1;
  exportedAt: string;
  room: RoomSummary;
  seed: string;
  view: GameView;
  replayVerified: boolean;
  actionCount: number;
  actions?: GameAction[];
}

export interface RoomSummary {
  id: string;
  name: string;
  isPublic: boolean;
  status: GameState["status"];
  day: number;
  occupiedHumans: number;
  totalHumans: number;
  createdAt: string;
}

export interface RoomViewResponse {
  revision: number;
  room: RoomSummary;
  view: GameView;
  viewerSeatId: number | null;
  viewerMode: "host" | "player" | "spectator";
  isHost: boolean;
  inviteAvailableSeatIds: number[];
  modelReadySeatIds: number[];
  modelConfigurations: ModelSeatConfiguration[];
  automation: {
    pending: boolean;
    blocked: AutomationBlock | null;
  };
  modelRuns: ModelRunLog[];
  modelBudget: ModelBudget | null;
}

export interface RoomStreamCursor {
  revision: number;
  viewerMode: RoomViewResponse["viewerMode"];
}

export interface CreatedRoom {
  roomId: string;
  started: boolean;
}

export interface RoomRepository {
  readonly kind: "memory" | "file" | "postgres";
  create(room: RoomRecord, job?: NewAutomationJob | null): Promise<void>;
  get(id: string): Promise<RoomRecord | null>;
  save(room: RoomRecord, expectedRevision: number, job?: NewAutomationJob | null): Promise<void>;
  listPublic(limit: number): Promise<RoomRecord[]>;
  enqueue(job: NewAutomationJob): Promise<void>;
  claimJob(workerId: string, leaseMs: number): Promise<AutomationJob | null>;
  completeJob(id: string, workerId: string): Promise<void>;
  failJob(id: string, workerId: string, error: string): Promise<void>;
  queueDepth(): Promise<number>;
  delete(id: string): Promise<void>;
  cleanupExpired(now?: Date): Promise<number>;
}
