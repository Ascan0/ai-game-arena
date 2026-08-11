import type {
  ControllerType,
  Faction,
  GameAction,
  GameEvent,
  GameRules,
  GameState,
  GameView,
  Role,
  Winner,
} from "@ai-arena/game-core";
import type { RulePackageReference } from "../rules/types";

export interface RoomSeriesReference {
  id: string;
  round: number;
  format: "faction-3" | "roles-12";
}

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
  kind: "model_turn" | "generic_timeout";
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
  kind?: AutomationJob["kind"];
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

export type ModelCredentialSource = "user" | "platform";

export interface SeatModelCredential {
  seatId: number;
  source?: ModelCredentialSource;
  provider: string;
  model: string;
  temperature: number;
  baseUrl?: string;
  strategy?: string;
  apiKey?: EncryptedSecret;
  updatedAt: string;
}

export interface ModelSeatConfiguration {
  seatId: number;
  source: ModelCredentialSource;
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
  maxOutputTokensPerTurn?: number;
  turnsStarted: number;
  inputTokens: number;
  outputTokens: number;
  /** Worst-case tokens held by an in-flight provider request. */
  reservedTokens?: number;
  /** Conservative charge when a provider does not return complete usage. */
  unreportedTokens?: number;
}

export interface AgentMemory {
  seatId: number;
  summary: string;
  sourceGameVersion: number;
  updatedAt: string;
}

export interface GenericActionDeadline {
  turnSerial: number;
  seatIds: number[];
  expiresAt: string;
}

export interface RoomRecord {
  id: string;
  revision: number;
  name: string;
  isPublic: boolean;
  hostUserId?: string | null;
  hostTokenHash: string;
  rulePackage?: RulePackageReference;
  series?: RoomSeriesReference;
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
  genericActionDeadline?: GenericActionDeadline | null;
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

export type MatchResult = "win" | "loss" | "draw";

export interface MatchSeatResult {
  seatId: number;
  name: string;
  controller: ControllerType;
  role: Role;
  faction: Faction;
  result: MatchResult;
  provider?: string;
  model?: string;
  profileId?: string;
  calls: number;
  successfulCalls: number;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

export interface MatchArchive {
  schemaVersion: 1;
  id: string;
  name: string;
  isPublic: boolean;
  hostUserId: string | null;
  participants: Array<{ userId: string; seatId: number }>;
  createdAt: string;
  endedAt: string;
  winner: Winner;
  winningReason: string;
  gameKind?: GameState["gameKind"];
  winningSeatIds?: number[];
  generic?: {
    adapter: NonNullable<GameState["generic"]>["blueprint"]["adapter"];
    category: string;
    maxRounds: number;
    finalRound: number;
  };
  day: number;
  seed: string;
  replayVerified: boolean;
  actionCount: number;
  rules: GameRules;
  rulePackage?: RulePackageReference;
  series?: RoomSeriesReference;
  seats: MatchSeatResult[];
  publicEvents: GameEvent[];
}

export interface MatchArchiveCursor {
  endedAt: string;
  id: string;
}

export interface MatchArchivePage {
  archives: MatchArchive[];
  nextCursor: MatchArchiveCursor | null;
}

export interface MatchSummaryResponse {
  id: string;
  name: string;
  isPublic: boolean;
  createdAt: string;
  endedAt: string;
  winner: Winner;
  winningReason: string;
  gameKind?: GameState["gameKind"];
  winningSeatIds?: number[];
  generic?: MatchArchive["generic"];
  day: number;
  replayVerified: boolean;
  actionCount: number;
  seats: MatchSeatResult[];
  myResults: Array<{ seatId: number; result: MatchResult }>;
}

export type MatchReplayResponse = Omit<MatchArchive, "hostUserId" | "participants">;

export interface ModelRoleStats {
  role: Role;
  games: number;
  wins: number;
  draws: number;
  losses: number;
}

export interface ModelProfileStats {
  profileId: string;
  provider: string;
  model: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  averageLatencyMs: number;
}

export interface ModelProfileDetail extends ModelProfileStats {
  roles: ModelRoleStats[];
  recentMatches: MatchSummaryResponse[];
}

export interface RoomSummary {
  id: string;
  name: string;
  isPublic: boolean;
  status: GameState["status"];
  gameKind?: GameState["gameKind"];
  day: number;
  occupiedHumans: number;
  totalHumans: number;
  rulePackage?: RulePackageReference;
  series?: RoomSeriesReference;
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
  platformModel: import("../platform-model").PlatformModelPublicConfig | null;
  automation: {
    pending: boolean;
    blocked: AutomationBlock | null;
    deadlineAt: string | null;
    waitingForSeatIds: number[];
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
  healthCheck(): Promise<void>;
  create(room: RoomRecord, job?: NewAutomationJob | null): Promise<void>;
  get(id: string): Promise<RoomRecord | null>;
  save(room: RoomRecord, expectedRevision: number, job?: NewAutomationJob | null, archive?: MatchArchive | null): Promise<void>;
  listPublic(limit: number): Promise<RoomRecord[]>;
  listOwnedByUser(userId: string, limit: number): Promise<RoomRecord[]>;
  getMatchArchive(id: string): Promise<MatchArchive | null>;
  listMatchArchives(options: {
    limit: number;
    publicOnly?: boolean;
    userId?: string;
    before?: MatchArchiveCursor;
  }): Promise<MatchArchivePage>;
  listModelProfiles(limit: number): Promise<ModelProfileStats[]>;
  getModelProfile(profileId: string): Promise<ModelProfileDetail | null>;
  enqueue(job: NewAutomationJob): Promise<void>;
  claimJob(workerId: string, leaseMs: number): Promise<AutomationJob | null>;
  renewJobLease(id: string, workerId: string, leaseMs: number): Promise<boolean>;
  completeJob(id: string, workerId: string): Promise<void>;
  failJob(id: string, workerId: string, error: string): Promise<void>;
  queueDepth(): Promise<number>;
  delete(id: string, preserveArchive?: boolean): Promise<void>;
  cleanupExpired(now?: Date): Promise<number>;
  deleteOwnedByUser(userId: string): Promise<number>;
}
