import { advanceRuleBots } from "./bot";
import { CLASSIC_ROLES, CLASSIC_RULES, createGame, startGame } from "./engine";
import { createGenericGame } from "./generic-engine";
import type { CreateGameSeat, GameRules, GenericGameCategory, GenericPromptSettings, GenericRuleBlueprint, Role, RulePromptSettings, Winner } from "./types";

export const CLASSIC_RULE_PACK_ID = "classic-werewolf-12" as const;
export const FLEXIBLE_RULE_PACK_ID = "werewolf-flex" as const;
export const GENERIC_RULE_PACK_ID = "generic-strategy" as const;

export type RulePackId = typeof CLASSIC_RULE_PACK_ID | typeof FLEXIBLE_RULE_PACK_ID;
export type RulePackBase = RulePackId | typeof GENERIC_RULE_PACK_ID;

export type RoleCounts = Record<Role, number>;

export interface WerewolfRulePackConfig {
  schemaVersion: 1;
  base: RulePackId;
  playerCount: number;
  roles: RoleCounts;
  rules: GameRules;
}

export interface GenericRulePackConfig {
  schemaVersion: 2;
  base: typeof GENERIC_RULE_PACK_ID;
  category: GenericGameCategory;
  playerCount: number;
  engineStatus: "ready" | "design-only";
  blueprint: GenericRuleBlueprint;
  prompts: GenericPromptSettings;
}

export type RulePackConfig = WerewolfRulePackConfig | GenericRulePackConfig;

export interface CompiledRulePack {
  playerCount: number;
  roles: Role[];
  rules: GameRules;
}

export interface RuleValidationIssue {
  code: string;
  path: string;
  message: string;
  severity: "error" | "warning";
}

export interface RuleValidationCheck {
  id: "seat-count" | "role-distribution" | "win-condition" | "action-coverage" | "bounded-loop" | "information-boundary";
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
  mode: "engine" | "structural";
  executable: boolean;
  note?: string;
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

export const DEFAULT_RULE_PROMPTS: RulePromptSettings = Object.freeze({
  publicSummary: "经典阵营推理：夜间行动、白天发言并投票放逐，率先达成阵营胜利条件的一方获胜。",
  agentObjective: "以所属阵营最终胜利为唯一目标，在合法信息边界内推理、协作、欺骗或隐藏身份。",
  speaking: "结合可见发言、事件与票型给出有助于本阵营获胜的公开发言。",
  voting: "根据当前可见证据与阵营目标选择最有利的合法投票。",
  wolf: "狼队应协同行动、隐藏身份并优先削弱好人阵营的关键力量。",
  seer: "查验应最大化新增信息价值，并规划安全、可信的公开信息路径。",
  witch: "谨慎权衡药剂的不可逆成本、刀口信息与阵营胜率。",
});

export function classicRulePackConfig(): WerewolfRulePackConfig {
  return {
    schemaVersion: 1,
    base: CLASSIC_RULE_PACK_ID,
    playerCount: 12,
    roles: { ...CLASSIC_ROLE_COUNTS },
    rules: { ...CLASSIC_RULES, prompts: { ...DEFAULT_RULE_PROMPTS } },
  };
}

export function flexibleRulePackConfig(playerCount = 12): WerewolfRulePackConfig {
  const count = Math.max(6, Math.min(18, Math.trunc(playerCount)));
  const wolves = Math.max(1, Math.min(Math.floor((count - 2) / 2), Math.round(count / 3)));
  const special = count >= 8 ? 4 : count >= 7 ? 3 : 2;
  return {
    schemaVersion: 1,
    base: FLEXIBLE_RULE_PACK_ID,
    playerCount: count,
    roles: {
      wolf: wolves,
      villager: count - wolves - special,
      seer: 1,
      witch: 1,
      hunter: special >= 3 ? 1 : 0,
      fool: special >= 4 ? 1 : 0,
    },
    rules: { ...CLASSIC_RULES, prompts: { ...DEFAULT_RULE_PROMPTS } },
  };
}

export function genericRulePackConfig(
  category: GenericGameCategory = "custom",
  playerCount = 2,
): GenericRulePackConfig {
  const count = Math.max(2, Math.min(32, Math.trunc(playerCount) || 2));
  const adapter = category === "economic-market" ? "market-v1"
    : category === "board-strategy" ? "go-v1"
      : "strategy-v1";
  return {
    schemaVersion: 2,
    base: GENERIC_RULE_PACK_ID,
    category,
    playerCount: count,
    engineStatus: "ready",
    blueprint: {
      adapter,
      turnMode: "turn-based",
      setup: "说明初始资源、棋盘、市场或公共状态，以及每位参与者的初始私有信息。",
      turnStructure: ["观察公开状态与自己的私有状态", "从当前合法动作集合中选择一个动作", "裁判结算并发布新的公开状态"],
      publicState: ["当前轮次", "所有参与者都能观察到的公共状态"],
      privateState: ["仅当前参与者可见的资源、手牌或策略信息"],
      legalActions: ["由玩法裁判根据当前状态给出的白名单动作"],
      victoryConditions: ["达到玩法定义的主要胜利目标"],
      tieBreakers: ["达到最大轮数时按公开计分排序；完全相同则平局"],
      limits: { maxRounds: 50, maxActionsPerTurn: 1, actionTimeoutSeconds: 120 },
    },
    prompts: {
      publicSummary: "一个由确定性裁判管理状态、合法动作和胜利条件的通用策略博弈蓝图。",
      agentObjective: "在信息边界内选择合法行动，以最大化自己或所属阵营的最终胜利概率。",
      observationGuidance: "区分公共状态、自己的私有状态与不可访问的信息，不推测或索取系统秘密。",
      decisionGuidance: "比较合法动作对当前收益、长期局势与对手反应的影响后再行动。",
    },
  };
}

export function isGenericRulePack(config: RulePackConfig): config is GenericRulePackConfig {
  return config.base === GENERIC_RULE_PACK_ID;
}

export function normalizeGenericRulePackConfig(config: GenericRulePackConfig): GenericRulePackConfig {
  const adapter = config.blueprint.adapter ?? (config.category === "economic-market" ? "market-v1" : config.category === "board-strategy" ? "go-v1" : "strategy-v1");
  return {
    ...structuredClone(config),
    schemaVersion: 2,
    base: GENERIC_RULE_PACK_ID,
    engineStatus: "ready",
    playerCount: Math.trunc(config.playerCount),
    blueprint: {
      ...structuredClone(config.blueprint),
      adapter,
      turnStructure: [...config.blueprint.turnStructure],
      publicState: [...config.blueprint.publicState],
      privateState: [...config.blueprint.privateState],
      legalActions: [...config.blueprint.legalActions],
      victoryConditions: [...config.blueprint.victoryConditions],
      tieBreakers: [...config.blueprint.tieBreakers],
      limits: { ...config.blueprint.limits },
    },
    prompts: { ...config.prompts },
  };
}

export function validateGenericRulePack(input: GenericRulePackConfig): RuleValidationReport {
  const config = normalizeGenericRulePackConfig(input);
  const issues: RuleValidationIssue[] = [];
  const addError = (code: string, path: string, message: string) => issues.push({ code, path, message, severity: "error" as const });
  const nonEmpty = (values: string[]) => values.length > 0 && values.every((value) => value.trim().length > 0 && value.length <= 500);

  if (config.schemaVersion !== 2) addError("SCHEMA_VERSION", "schemaVersion", "通用玩法必须使用规则结构版本 2");
  if (!Number.isInteger(config.playerCount) || config.playerCount < 2 || config.playerCount > 32) addError("PLAYER_COUNT", "playerCount", "通用玩法人数必须为 2–32 的整数");
  if (!config.blueprint.setup.trim()) addError("SETUP_REQUIRED", "blueprint.setup", "必须说明玩法初始状态");
  if (!["market-v1", "go-v1", "xiangqi-v1", "strategy-v1"].includes(config.blueprint.adapter)) addError("ADAPTER", "blueprint.adapter", "当前裁判适配器不受支持");
  const adapterMatchesCategory = config.category === "economic-market" ? config.blueprint.adapter === "market-v1"
    : config.category === "board-strategy" ? ["go-v1", "xiangqi-v1"].includes(config.blueprint.adapter)
      : config.blueprint.adapter === "strategy-v1";
  if (!adapterMatchesCategory) addError("ADAPTER_CATEGORY", "blueprint.adapter", "裁判适配器与当前玩法类型不匹配");
  if (["go-v1", "xiangqi-v1"].includes(config.blueprint.adapter) && config.playerCount !== 2) addError("BOARD_PLAYER_COUNT", "playerCount", "围棋和象棋适配器必须为 2 人");
  if (["go-v1", "xiangqi-v1"].includes(config.blueprint.adapter) && config.blueprint.turnMode !== "turn-based") addError("BOARD_TURN_MODE", "blueprint.turnMode", "围棋和象棋必须使用交替回合制");
  if (["go-v1", "xiangqi-v1"].includes(config.blueprint.adapter) && config.blueprint.limits.maxActionsPerTurn !== 1) addError("BOARD_ACTION_LIMIT", "blueprint.limits.maxActionsPerTurn", "围棋和象棋每回合只能执行 1 个动作");
  if (!nonEmpty(config.blueprint.turnStructure)) addError("TURN_STRUCTURE", "blueprint.turnStructure", "至少需要一个有效的回合阶段");
  if (!nonEmpty(config.blueprint.publicState)) addError("PUBLIC_STATE", "blueprint.publicState", "必须定义可公开观察的状态");
  if (!nonEmpty(config.blueprint.privateState)) addError("PRIVATE_STATE", "blueprint.privateState", "必须明确私有信息边界；没有私有信息时请填写“无”");
  if (!nonEmpty(config.blueprint.legalActions)) addError("LEGAL_ACTIONS", "blueprint.legalActions", "至少需要一种合法动作");
  if (!nonEmpty(config.blueprint.victoryConditions)) addError("VICTORY_CONDITIONS", "blueprint.victoryConditions", "至少需要一个可判定的胜利条件");
  if (!nonEmpty(config.blueprint.tieBreakers)) addError("TIE_BREAKERS", "blueprint.tieBreakers", "必须定义平局或同分处理方式");
  const { maxRounds, maxActionsPerTurn, actionTimeoutSeconds } = config.blueprint.limits;
  if (!Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > 500) addError("MAX_ROUNDS", "blueprint.limits.maxRounds", "最大轮数必须为 1–500");
  if (!Number.isInteger(maxActionsPerTurn) || maxActionsPerTurn < 1 || maxActionsPerTurn > 20) addError("MAX_ACTIONS", "blueprint.limits.maxActionsPerTurn", "每回合动作数必须为 1–20");
  if (!Number.isInteger(actionTimeoutSeconds) || actionTimeoutSeconds < 10 || actionTimeoutSeconds > 600) addError("ACTION_TIMEOUT", "blueprint.limits.actionTimeoutSeconds", "行动时限必须为 10–600 秒");
  const stageMultiplier = config.blueprint.turnMode === "round-based" ? config.blueprint.turnStructure.length : 1;
  const simulationActions = maxRounds * config.playerCount * maxActionsPerTurn * stageMultiplier + 10;
  if (!Number.isSafeInteger(simulationActions) || simulationActions > 50_000) {
    addError("SIMULATION_BUDGET", "blueprint.limits", "规则仿真动作上限不得超过 50000");
  }
  for (const [key, value] of Object.entries(config.prompts)) {
    if (!value.trim() || value.length > 500) addError("PROMPT_LENGTH", `prompts.${key}`, "玩法提示词必须为 1–500 个字符");
  }

  const has = (path: string) => issues.some((issue) => issue.path === path || issue.path.startsWith(`${path}.`));
  const checks: RuleValidationCheck[] = [
    { id: "seat-count", label: `参与者数量为 ${config.playerCount}`, passed: !has("playerCount"), detail: "通用玩法支持 2–32 个参与者" },
    { id: "role-distribution", label: "初始状态定义完整", passed: !has("blueprint.setup"), detail: "资源、棋盘或市场初态必须可复现" },
    { id: "win-condition", label: "胜利条件可判定", passed: !has("blueprint.victoryConditions") && !has("blueprint.tieBreakers"), detail: `${config.blueprint.victoryConditions.length} 条胜利条件` },
    { id: "action-coverage", label: "回合与合法动作已定义", passed: !has("blueprint.turnStructure") && !has("blueprint.legalActions"), detail: `${config.blueprint.turnStructure.length} 个阶段，${config.blueprint.legalActions.length} 类动作` },
    { id: "information-boundary", label: "公开与私有信息已隔离", passed: !has("blueprint.publicState") && !has("blueprint.privateState"), detail: "玩家只能读取裁判分发的可见状态" },
    { id: "bounded-loop", label: "不存在无上限循环", passed: !has("blueprint.limits"), detail: `最多 ${maxRounds} 轮，每回合最多 ${maxActionsPerTurn} 个动作` },
  ];
  return { valid: issues.length === 0 && checks.every((check) => check.passed), issues, checks };
}

export function inspectGenericRulePack(config: GenericRulePackConfig): {
  validation: RuleValidationReport;
  simulation: RuleSimulationReport;
} {
  const validation = validateGenericRulePack(config);
  const runs = validation.valid && config.engineStatus === "ready" ? 4 : 0;
  const stageMultiplier = config.blueprint.turnMode === "round-based" ? config.blueprint.turnStructure.length : 1;
  const maxActions = config.blueprint.limits.maxRounds * config.playerCount * config.blueprint.limits.maxActionsPerTurn * stageMultiplier + 10;
  const simulation: RuleSimulationReport = {
    mode: config.engineStatus === "ready" ? "engine" : "structural",
    executable: config.engineStatus === "ready",
    note: config.engineStatus === "ready" ? "已使用确定性裁判适配器完成沙盒对局。" : "该玩法仅保存为设计蓝图。",
    runs,
    completed: 0,
    failed: 0,
    maxActions,
    winners: { good: 0, wolves: 0, players: 0, draw: 0 },
  };
  if (runs > 0) {
    for (let run = 0; run < runs; run += 1) {
      try {
        const started = startGame(createGenericGame({ seed: `generic-sandbox:${run}`, seats: simulationSeats(config.playerCount), config }));
        const finished = advanceRuleBots(started, maxActions);
        if (finished.status !== "ended" || !finished.winner) simulation.failed += 1;
        else { simulation.completed += 1; simulation.winners[finished.winner] += 1; }
      } catch {
        simulation.failed += 1;
      }
    }
  }
  return { validation, simulation };
}

export function normalizeRulePackConfig(config: WerewolfRulePackConfig): WerewolfRulePackConfig {
  const playerCount = Number.isInteger(config.playerCount)
    ? config.playerCount
    : Object.values(config.roles ?? {}).reduce((sum, count) => sum + (Number.isFinite(count) ? count : 0), 0);
  return {
    ...structuredClone(config),
    playerCount,
    rules: {
      ...structuredClone(config.rules),
      prompts: { ...DEFAULT_RULE_PROMPTS, ...(config.rules?.prompts ?? {}) },
    },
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
  config = normalizeRulePackConfig(config);
  const issues: RuleValidationIssue[] = [];
  const addError = (code: string, path: string, message: string) => issues.push({ code, path, message, severity: "error" });
  const roleEntries = Object.entries(config.roles ?? {}) as Array<[Role, number]>;
  const seatCount = Object.values(config.roles ?? {}).reduce((sum, count) => sum + (Number.isFinite(count) ? count : 0), 0);

  if (config.schemaVersion !== 1) addError("SCHEMA_VERSION", "schemaVersion", "只支持规则结构版本 1");
  if (![CLASSIC_RULE_PACK_ID, FLEXIBLE_RULE_PACK_ID].includes(config.base)) addError("UNKNOWN_BASE", "base", "不支持该规则基础包");
  if (!Number.isInteger(config.playerCount) || config.playerCount < 6 || config.playerCount > 18) addError("PLAYER_COUNT", "playerCount", "玩家数量必须为 6–18 的整数");
  if (seatCount !== config.playerCount) addError("SEAT_COUNT", "roles", `角色总数必须等于 ${config.playerCount} 个席位`);
  for (const [role, count] of roleEntries) if (!Number.isInteger(count) || count < 0 || count > 18) addError("ROLE_DISTRIBUTION", `roles.${role}`, `${role} 数量无效`);
  if (config.roles.wolf < 1) addError("WOLF_REQUIRED", "roles.wolf", "至少需要 1 名狼人");
  if (config.roles.wolf >= config.playerCount / 2) addError("WOLF_BALANCE", "roles.wolf", "狼人人数必须少于总席位的一半");
  if (config.roles.villager < 1) addError("VILLAGER_REQUIRED", "roles.villager", "屠边胜利条件要求至少 1 名村民");
  const godCount = config.roles.seer + config.roles.witch + config.roles.hunter + config.roles.fool;
  if (godCount < 1) addError("GOD_REQUIRED", "roles", "屠边胜利条件要求至少 1 名神职");
  for (const role of ["seer", "witch", "hunter", "fool"] as const) if (config.roles[role] > 1) addError("UNIQUE_SPECIAL", `roles.${role}`, `${role} 当前最多支持 1 名`);
  if (config.base === CLASSIC_RULE_PACK_ID && (config.playerCount !== 12 || roleEntries.some(([role, count]) => CLASSIC_ROLE_COUNTS[role] !== count))) {
    addError("CLASSIC_LOCKED", "roles", "经典预女猎白必须保持 12 人固定牌堆；调整人数时请使用灵活基础包");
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
  for (const [key, value] of Object.entries(config.rules?.prompts ?? {})) {
    if (typeof value !== "string" || value.trim().length < 1 || value.length > 500) addError("PROMPT_LENGTH", `rules.prompts.${key}`, "玩法提示词必须为 1–500 个字符");
  }

  const errorPaths = new Set(issues.map((issue) => issue.path));
  const rolesPassed = !issues.some((issue) => issue.path === "roles" || issue.path.startsWith("roles."));
  const checks: RuleValidationCheck[] = [
    { id: "seat-count", label: `总席位为 ${config.playerCount}`, passed: seatCount === config.playerCount, detail: `当前 ${seatCount} 席` },
    { id: "role-distribution", label: "角色牌堆可执行", passed: rolesPassed, detail: rolesPassed ? `${config.roles.wolf} 狼、${config.roles.villager} 民、${godCount} 神` : "角色数量与引擎能力约束不一致" },
    { id: "win-condition", label: "双方胜利条件可达", passed: rolesPassed, detail: "狼队屠边；好人放逐全部狼人" },
    { id: "action-coverage", label: "每阶段都有合法动作", passed: rolesPassed, detail: "固定阶段图按实际存在的角色自动跳过" },
    { id: "bounded-loop", label: "不存在无上限循环", passed: !errorPaths.has("rules.maxDays"), detail: `最多 ${config.rules?.maxDays ?? "—"} 天后强制平局` },
  ];
  return { valid: issues.length === 0 && checks.every((check) => check.passed), issues, checks };
}

function simulationSeats(playerCount: number): CreateGameSeat[] {
  return Array.from({ length: playerCount }, (_, index) => ({
    id: index + 1,
    name: `${index + 1}号规则机器人`,
    controller: "bot",
  }));
}

function roleDeck(config: WerewolfRulePackConfig): Role[] {
  return (Object.entries(config.roles) as Array<[Role, number]>).flatMap(([role, count]) => Array.from({ length: count }, () => role));
}

export function simulateRulePack(config: WerewolfRulePackConfig, requestedRuns = 8): RuleSimulationReport {
  config = normalizeRulePackConfig(config);
  const validation = validateRulePack(config);
  if (!validation.valid) throw new Error("规则包未通过静态校验");
  const runs = Math.max(1, Math.min(16, Math.trunc(requestedRuns)));
  const report: RuleSimulationReport = {
    mode: "engine",
    executable: true,
    runs,
    completed: 0,
    failed: 0,
    maxActions: 3_000,
    winners: { good: 0, wolves: 0, players: 0, draw: 0 },
  };
  for (let run = 0; run < runs; run += 1) {
    try {
      const started = startGame(createGame({
        seed: `rule-sandbox:${run}`,
        seats: simulationSeats(config.playerCount),
        rules: config.rules,
        roles: roleDeck(config),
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

export function compileRulePack(config: WerewolfRulePackConfig): CompiledRulePack {
  config = normalizeRulePackConfig(config);
  const report = validateRulePack(config);
  if (!report.valid) throw new Error("规则包未通过静态校验");
  return { playerCount: config.playerCount, roles: roleDeck(config), rules: structuredClone(config.rules) };
}
