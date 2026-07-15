import { advanceRuleBots } from "./bot";
import { CLASSIC_ROLES, CLASSIC_RULES, createGame, startGame } from "./engine";
import type { CreateGameSeat, GameRules, Role, Winner } from "./types";

export const CLASSIC_RULE_PACK_ID = "classic-werewolf-12" as const;

export type RulePackId = typeof CLASSIC_RULE_PACK_ID;

export type RoleCounts = Record<Role, number>;

export interface WerewolfRulePackConfig {
  schemaVersion: 1;
  base: RulePackId;
  roles: RoleCounts;
  rules: GameRules;
}

export interface RuleValidationIssue {
  code: string;
  path: string;
  message: string;
  severity: "error" | "warning";
}

export interface RuleValidationCheck {
  id: "seat-count" | "role-distribution" | "win-condition" | "action-coverage" | "bounded-loop";
  label: string;
  passed: boolean;
  detail: string;
}

export interface RuleValidationReport {
  valid: boolean;
  issues: RuleValidationIssue[];
  checks: RuleValidationCheck[];
}

export interface RuleSimulationReport {
  runs: number;
  completed: number;
  failed: number;
  maxActions: number;
  winners: Record<Winner, number>;
}

export const CLASSIC_ROLE_COUNTS: RoleCounts = Object.freeze({
  wolf: 4,
  villager: 4,
  seer: 1,
  witch: 1,
  hunter: 1,
  fool: 1,
});

export function classicRulePackConfig(): WerewolfRulePackConfig {
  return {
    schemaVersion: 1,
    base: CLASSIC_RULE_PACK_ID,
    roles: { ...CLASSIC_ROLE_COUNTS },
    rules: { ...CLASSIC_RULES },
  };
}

function roleCountsFromDeck(): RoleCounts {
  const counts = { wolf: 0, villager: 0, seer: 0, witch: 0, hunter: 0, fool: 0 } satisfies RoleCounts;
  for (const role of CLASSIC_ROLES) counts[role] += 1;
  return counts;
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

export function validateRulePack(config: WerewolfRulePackConfig): RuleValidationReport {
  const issues: RuleValidationIssue[] = [];
  const addError = (code: string, path: string, message: string) => issues.push({ code, path, message, severity: "error" });
  const expectedRoles = roleCountsFromDeck();
  const roleEntries = Object.entries(expectedRoles) as Array<[Role, number]>;
  const seatCount = Object.values(config.roles ?? {}).reduce((sum, count) => sum + (Number.isFinite(count) ? count : 0), 0);

  if (config.schemaVersion !== 1) addError("SCHEMA_VERSION", "schemaVersion", "只支持规则结构版本 1");
  if (config.base !== CLASSIC_RULE_PACK_ID) addError("UNKNOWN_BASE", "base", "当前仅支持经典 12 人预女猎白基础包");
  if (seatCount !== 12) addError("SEAT_COUNT", "roles", "经典规则包必须正好包含 12 个角色席位");
  for (const [role, expected] of roleEntries) {
    if (!Number.isInteger(config.roles?.[role]) || config.roles[role] !== expected) {
      addError("ROLE_DISTRIBUTION", `roles.${role}`, `经典基础包要求 ${role} 数量为 ${expected}`);
    }
  }
  if (!Number.isInteger(config.rules?.maxDays) || config.rules.maxDays < 1 || config.rules.maxDays > 30) {
    addError("MAX_DAYS", "rules.maxDays", "最大天数必须为 1–30 的整数");
  }
  if (!(["first-night", "always", "never"] as const).includes(config.rules?.witchSelfSave)) {
    addError("WITCH_SELF_SAVE", "rules.witchSelfSave", "女巫自救规则无效");
  }
  for (const key of ["wolfTieMeansNoKill", "exileTieMeansNoExile", "allowWolfSelfDestruct"] as const) {
    if (!isBoolean(config.rules?.[key])) addError("RULE_BOOLEAN", `rules.${key}`, `${key} 必须是布尔值`);
  }

  const errorPaths = new Set(issues.map((issue) => issue.path));
  const rolesPassed = roleEntries.every(([role, expected]) => config.roles?.[role] === expected);
  const checks: RuleValidationCheck[] = [
    { id: "seat-count", label: "总席位为 12", passed: seatCount === 12, detail: `当前 ${seatCount} 席` },
    { id: "role-distribution", label: "角色牌堆可执行", passed: rolesPassed, detail: rolesPassed ? "4 狼、4 民、预女猎白" : "角色数量与引擎牌堆不一致" },
    { id: "win-condition", label: "双方胜利条件可达", passed: config.base === CLASSIC_RULE_PACK_ID && rolesPassed, detail: "狼队屠边；好人放逐全部狼人" },
    { id: "action-coverage", label: "每阶段都有合法动作", passed: config.base === CLASSIC_RULE_PACK_ID && rolesPassed, detail: "阶段图由受限基础包提供" },
    { id: "bounded-loop", label: "不存在无上限循环", passed: !errorPaths.has("rules.maxDays"), detail: `最多 ${config.rules?.maxDays ?? "—"} 天后强制平局` },
  ];
  return { valid: issues.length === 0 && checks.every((check) => check.passed), issues, checks };
}

function simulationSeats(): CreateGameSeat[] {
  return Array.from({ length: 12 }, (_, index) => ({
    id: index + 1,
    name: `${index + 1}号规则机器人`,
    controller: "bot",
  }));
}

export function simulateRulePack(config: WerewolfRulePackConfig, requestedRuns = 8): RuleSimulationReport {
  const validation = validateRulePack(config);
  if (!validation.valid) throw new Error("规则包未通过静态校验");
  const runs = Math.max(1, Math.min(16, Math.trunc(requestedRuns)));
  const report: RuleSimulationReport = {
    runs,
    completed: 0,
    failed: 0,
    maxActions: 3_000,
    winners: { good: 0, wolves: 0, draw: 0 },
  };
  for (let run = 0; run < runs; run += 1) {
    try {
      const started = startGame(createGame({
        seed: `rule-sandbox:${run}`,
        seats: simulationSeats(),
        rules: config.rules,
      }));
      const finished = advanceRuleBots(started, report.maxActions);
      if (finished.status !== "ended" || !finished.winner) {
        report.failed += 1;
        continue;
      }
      report.completed += 1;
      report.winners[finished.winner] += 1;
    } catch {
      report.failed += 1;
    }
  }
  return report;
}

export function compileRulePack(config: WerewolfRulePackConfig): GameRules {
  const report = validateRulePack(config);
  if (!report.valid) throw new Error("规则包未通过静态校验");
  return structuredClone(config.rules);
}
