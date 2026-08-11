import "server-only";
import { randomBytes } from "node:crypto";
import {
  compileRulePack,
  inspectGenericRulePack,
  isGenericRulePack,
  normalizeGenericRulePackConfig,
  normalizeRulePackConfig,
  simulateRulePack,
  validateRulePack,
  type CompiledRulePack,
  type GenericRulePackConfig,
  type RulePackConfig,
  type RuleSimulationReport,
  type RuleValidationReport,
} from "@ai-arena/game-core";
import { getRulePackageRepository } from "./repository";
import type {
  RulePackageRecord,
  RulePackageReference,
  RulePackageResponse,
  RulePackageVersion,
  SaveRuleDraftOptions,
} from "./types";

function packageId(): string {
  return `RULE${randomBytes(5).toString("hex").toUpperCase()}`;
}

function cleanName(value: string): string {
  const name = value.trim();
  if (!name || name.length > 60) throw new Error("规则名称必须为 1–60 个字符");
  return name;
}

function cleanDescription(value = ""): string {
  const description = value.trim();
  if (description.length > 400) throw new Error("规则说明不能超过 400 个字符");
  return description;
}

function normalizeConfig(config: RulePackConfig): RulePackConfig {
  return isGenericRulePack(config) ? normalizeGenericRulePackConfig(config) : normalizeRulePackConfig(config);
}

function inspectConfig(config: RulePackConfig): {
  validation: RuleValidationReport;
  simulation: RuleSimulationReport;
} {
  if (isGenericRulePack(config)) return inspectGenericRulePack(config);
  const normalized = normalizeRulePackConfig(config);
  const validation = validateRulePack(normalized);
  return { validation, simulation: validation.valid ? simulateRulePack(normalized, 8) : {
    mode: "engine",
    executable: true,
    runs: 0,
    completed: 0,
    failed: 1,
    maxActions: 3_000,
    winners: { good: 0, wolves: 0, players: 0, draw: 0 },
  } };
}

function response(record: RulePackageRecord, version: RulePackageVersion, actorUserId?: string | null): RulePackageResponse {
  const config = normalizeConfig(version.config);
  const simulation = {
    ...structuredClone(version.simulation),
    mode: version.simulation.mode ?? "engine",
    executable: version.simulation.executable ?? true,
  };
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    base: record.base,
    visibility: record.visibility,
    latestVersion: record.latestVersion,
    publishedVersion: record.publishedVersion,
    publishedAt: record.publishedAt ?? null,
    version: version.version,
    config,
    validation: structuredClone(version.validation),
    simulation,
    owned: Boolean(actorUserId && actorUserId === record.ownerUserId),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function inspectRuleConfig(config: RulePackConfig): {
  validation: RuleValidationReport;
  simulation: RuleSimulationReport | null;
} {
  const inspected = inspectConfig(config);
  return { validation: inspected.validation, simulation: inspected.validation.valid ? inspected.simulation : null };
}

export async function saveRuleDraft(options: SaveRuleDraftOptions, actorUserId: string): Promise<RulePackageResponse> {
  const repository = getRulePackageRepository();
  options = { ...options, config: normalizeConfig(options.config) };
  const inspected = inspectConfig(options.config);
  const validation = inspected.validation;
  if (!validation.valid) throw new Error("规则包未通过静态校验");
  const simulation = inspected.simulation;
  if (simulation.executable && (simulation.failed > 0 || simulation.completed !== simulation.runs)) throw new Error("规则沙盒仿真未通过");
  const now = new Date().toISOString();
  const name = cleanName(options.name);
  const description = cleanDescription(options.description);

  if (!options.id) {
    const id = packageId();
    const record: RulePackageRecord = {
      id,
      ownerUserId: actorUserId,
      name,
      description,
      base: options.config.base,
      visibility: "private",
      latestVersion: 1,
      publishedVersion: null,
      publishedAt: null,
      playerCount: options.config.playerCount,
      createdAt: now,
      updatedAt: now,
    };
    const version: RulePackageVersion = {
      packageId: id,
      version: 1,
      config: structuredClone(options.config),
      validation,
      simulation,
      createdAt: now,
    };
    await repository.create(record, version);
    return response(record, version, actorUserId);
  }

  const current = await repository.get(options.id);
  if (!current) throw new Error("规则包不存在");
  if (current.ownerUserId !== actorUserId) throw new Error("无规则包权限");
  if (options.expectedVersion !== current.latestVersion) throw new Error("RULE_VERSION_CONFLICT");
  if (current.base !== options.config.base) throw new Error("不能更换规则基础包");
  const nextVersionNumber = current.latestVersion + 1;
  const record: RulePackageRecord = {
    ...current,
    name,
    description,
    latestVersion: nextVersionNumber,
    playerCount: options.config.playerCount,
    updatedAt: now,
  };
  const version: RulePackageVersion = {
    packageId: current.id,
    version: nextVersionNumber,
    config: structuredClone(options.config),
    validation,
    simulation,
    createdAt: now,
  };
  await repository.append(record, version, current.latestVersion);
  return response(record, version, actorUserId);
}

export async function getRulePackage(id: string, actorUserId?: string | null, requestedVersion?: number): Promise<RulePackageResponse> {
  const repository = getRulePackageRepository();
  const record = await repository.get(id);
  if (!record) throw new Error("规则包不存在");
  const owned = Boolean(actorUserId && record.ownerUserId === actorUserId);
  const versionNumber = requestedVersion ?? (owned ? record.latestVersion : record.publishedVersion);
  if (!versionNumber || (!owned && (record.visibility !== "public" || versionNumber !== record.publishedVersion))) {
    throw new Error("无规则包权限");
  }
  const version = await repository.getVersion(id, versionNumber);
  if (!version) throw new Error("规则版本不存在");
  return response(record, version, actorUserId);
}

export async function listRulePackages(actorUserId: string | null, scope: "mine" | "public"): Promise<RulePackageResponse[]> {
  const repository = getRulePackageRepository();
  const records = scope === "mine"
    ? actorUserId ? await repository.listByOwner(actorUserId, 50) : []
    : await repository.listPublic(50);
  return Promise.all(records.map(async (record) => {
    const versionNumber = scope === "mine" ? record.latestVersion : record.publishedVersion!;
    const version = await repository.getVersion(record.id, versionNumber);
    if (!version) throw new Error("规则版本不存在");
    return response(record, version, actorUserId);
  }));
}

export async function publishRulePackage(id: string, actorUserId: string, versionNumber: number): Promise<RulePackageResponse> {
  const repository = getRulePackageRepository();
  const current = await repository.get(id);
  if (!current) throw new Error("规则包不存在");
  if (current.ownerUserId !== actorUserId) throw new Error("无规则包权限");
  if (versionNumber < 1 || versionNumber > current.latestVersion) throw new Error("规则版本不存在");
  const version = await repository.getVersion(id, versionNumber);
  if (!version) throw new Error("规则版本不存在");
  if (!version.validation.valid || version.simulation.failed > 0) throw new Error("规则包尚未通过校验与仿真");
  const record: RulePackageRecord = {
    ...current,
    visibility: "public",
    publishedVersion: versionNumber,
    publishedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await repository.publish(record, current.latestVersion);
  return response(record, version, actorUserId);
}

export async function resolveRulePackageForRoom(
  actorUserId: string,
  reference: { id: string; version: number },
): Promise<
  | ({ reference: RulePackageReference; kind: "werewolf" } & CompiledRulePack)
  | { reference: RulePackageReference; kind: "generic"; playerCount: number; config: GenericRulePackConfig }
> {
  const found = await getRulePackage(reference.id, actorUserId, reference.version);
  const packageReference = { id: found.id, version: found.version, base: found.base, name: found.name };
  if (isGenericRulePack(found.config)) {
    if (found.config.engineStatus !== "ready") throw new Error("该玩法尚未接入可执行的裁判适配器");
    return { reference: packageReference, kind: "generic", playerCount: found.config.playerCount, config: found.config };
  }
  const compiled = compileRulePack(found.config);
  return {
    reference: packageReference,
    kind: "werewolf",
    ...compiled,
  };
}
