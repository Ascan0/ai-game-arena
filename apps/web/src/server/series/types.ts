import type {
  Glicko2Rating,
  Role,
  SeriesFormat,
  SeriesRoundPlan,
  Winner,
} from "@ai-arena/game-core";
import type { ModelProviderId } from "@/lib/model-providers";
import type { EncryptedSecret, MatchResult } from "../rooms/types";
import type { RulePackageReference } from "../rules/types";

export interface SeriesEntrantRecord {
  id: string;
  name: string;
  provider: ModelProviderId;
  model: string;
  temperature: number;
  baseUrl?: string;
  strategy?: string;
  apiKey: EncryptedSecret;
}

export interface SeriesRoundRecord extends SeriesRoundPlan {
  status: "scheduled" | "playing" | "completed";
  roomId?: string;
  winner?: Winner;
  replayVerified?: boolean;
  endedAt?: string;
}

export interface SeriesRecord {
  schemaVersion: 1;
  id: string;
  revision: number;
  ownerUserId: string;
  name: string;
  description: string;
  isPublic: boolean;
  status: "ready" | "running" | "completed";
  format: SeriesFormat;
  rulePackage: RulePackageReference;
  entrants: SeriesEntrantRecord[];
  rounds: SeriesRoundRecord[];
  maxModelTurns: number;
  maxModelTokens: number;
  createdAt: string;
  updatedAt: string;
}

export interface SeriesEntrantInput {
  name: string;
  provider: string;
  model: string;
  temperature: number;
  baseUrl?: string;
  strategy?: string;
  apiKey: string;
}

export interface CreateSeriesOptions {
  name: string;
  description?: string;
  isPublic: boolean;
  format: SeriesFormat;
  rulePackage?: { id: string; version: number };
  maxModelTurns: number;
  maxModelTokens: number;
  entrants: SeriesEntrantInput[];
}

export interface SeriesEntrantView {
  id: string;
  name: string;
  provider: ModelProviderId;
  model: string;
  temperature: number;
  configured: true;
  hasStrategy: boolean;
}

export interface SeriesRoundView {
  round: number;
  status: SeriesRoundRecord["status"];
  roomId?: string;
  winner?: Winner;
  replayVerified?: boolean;
  endedAt?: string;
  seats?: Array<{ seatId: number; entrantId: string; role?: Role; result?: MatchResult }>;
}

export interface SeriesEntrantStanding {
  entrantId: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  rating: Glicko2Rating;
  completedRoles: Record<Role, number>;
  targetRoles: Record<Role, number>;
  completedSeats: number[];
  targetSeats: number[];
}

export interface SeriesResponse {
  id: string;
  revision: number;
  name: string;
  description: string;
  isPublic: boolean;
  status: SeriesRecord["status"];
  format: SeriesFormat;
  rulePackage: RulePackageReference;
  entrants: SeriesEntrantView[];
  rounds: SeriesRoundView[];
  standings: SeriesEntrantStanding[];
  completedRounds: number;
  verifiedRounds: number;
  owned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RuleRatingEntry {
  profileId: string;
  provider: string;
  model: string;
  rulePackage: RulePackageReference;
  rating: Glicko2Rating;
  wins: number;
  draws: number;
  losses: number;
  provisional: boolean;
}

export interface SeriesRepository {
  readonly kind: "memory" | "file" | "postgres";
  healthCheck(): Promise<void>;
  create(record: SeriesRecord): Promise<void>;
  get(id: string): Promise<SeriesRecord | null>;
  save(record: SeriesRecord, expectedRevision: number): Promise<void>;
  delete(id: string, expectedRevision: number): Promise<void>;
  listByOwner(ownerUserId: string, limit: number): Promise<SeriesRecord[]>;
  listPublic(limit: number): Promise<SeriesRecord[]>;
  deleteByOwner(ownerUserId: string): Promise<number>;
}
