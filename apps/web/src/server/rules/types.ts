import type {
  RulePackBase,
  RulePackConfig,
  RuleSimulationReport,
  RuleValidationReport,
} from "@ai-arena/game-core";

export type RuleVisibility = "private" | "public";

export interface RulePackageRecord {
  id: string;
  ownerUserId: string;
  name: string;
  description: string;
  base: RulePackBase;
  visibility: RuleVisibility;
  latestVersion: number;
  publishedVersion: number | null;
  publishedAt: string | null;
  playerCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface RulePackageVersion {
  packageId: string;
  version: number;
  config: RulePackConfig;
  validation: RuleValidationReport;
  simulation: RuleSimulationReport;
  createdAt: string;
}

export interface RulePackageReference {
  id: string;
  version: number;
  base: RulePackBase;
  name: string;
}

export interface RulePackageResponse {
  id: string;
  name: string;
  description: string;
  base: RulePackBase;
  visibility: RuleVisibility;
  latestVersion: number;
  publishedVersion: number | null;
  publishedAt: string | null;
  version: number;
  config: RulePackConfig;
  validation: RuleValidationReport;
  simulation: RuleSimulationReport;
  owned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RulePackageRepository {
  readonly kind: "memory" | "file" | "postgres";
  healthCheck(): Promise<void>;
  create(record: RulePackageRecord, version: RulePackageVersion): Promise<void>;
  append(record: RulePackageRecord, version: RulePackageVersion, expectedLatestVersion: number): Promise<void>;
  get(id: string): Promise<RulePackageRecord | null>;
  getVersion(id: string, version: number): Promise<RulePackageVersion | null>;
  listByOwner(ownerUserId: string, limit: number): Promise<RulePackageRecord[]>;
  listPublic(limit: number): Promise<RulePackageRecord[]>;
  publish(record: RulePackageRecord, expectedLatestVersion: number): Promise<void>;
  deleteByOwner(ownerUserId: string): Promise<number>;
}

export interface SaveRuleDraftOptions {
  id?: string;
  expectedVersion?: number;
  name: string;
  description?: string;
  config: RulePackConfig;
}
