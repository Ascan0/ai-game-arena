import { describe, expect, it } from "vitest";
import {
  CLASSIC_ROLE_COUNTS,
  classicRulePackConfig,
  compileRulePack,
  flexibleRulePackConfig,
  genericRulePackConfig,
  inspectGenericRulePack,
  simulateRulePack,
  validateRulePack,
} from "./rules";

describe("restricted rule packages", () => {
  it("accepts the classic versioned configuration and compiles only engine rules", () => {
    const config = classicRulePackConfig();
    const report = validateRulePack(config);

    expect(report.valid).toBe(true);
    expect(report.checks.every((check) => check.passed)).toBe(true);
    expect(compileRulePack(config)).toMatchObject({ playerCount: 12, rules: config.rules });
  });

  it("rejects invalid seat distributions and unbounded day limits", () => {
    const config = classicRulePackConfig();
    config.roles = { ...CLASSIC_ROLE_COUNTS, wolf: 5 };
    config.rules.maxDays = 1000;
    const report = validateRulePack(config);

    expect(report.valid).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining(["SEAT_COUNT", "CLASSIC_LOCKED", "MAX_DAYS"]));
    expect(() => simulateRulePack(config)).toThrow("规则包未通过静态校验");
  });

  it("completes every bounded sandbox run without model or network access", () => {
    const report = simulateRulePack(classicRulePackConfig(), 6);

    expect(report).toMatchObject({ runs: 6, completed: 6, failed: 0, maxActions: 3000 });
    expect(Object.values(report.winners).reduce((sum, count) => sum + count, 0)).toBe(6);
  });

  it("supports validated 6–18 seat decks on the fixed phase graph", () => {
    const config = flexibleRulePackConfig(10);
    const compiled = compileRulePack(config);
    const report = simulateRulePack(config, 4);

    expect(compiled.playerCount).toBe(10);
    expect(compiled.roles).toHaveLength(10);
    expect(report).toMatchObject({ runs: 4, completed: 4, failed: 0 });
  });

  it("validates and simulates a bounded economic-market blueprint with the deterministic referee", () => {
    const config = genericRulePackConfig("economic-market", 6);
    config.blueprint.setup = "每位玩家持有 1000 现金和不同数量的三种虚拟商品，公共订单簿初始为空。";
    config.blueprint.legalActions = ["提交限价买单", "提交限价卖单", "撤销自己的未成交订单", "本轮不行动"];
    config.blueprint.victoryConditions = ["第 20 轮结算后净资产最高的玩家获胜"];
    config.blueprint.limits.maxRounds = 20;

    const inspection = inspectGenericRulePack(config);

    expect(inspection.validation.valid).toBe(true);
    expect(inspection.simulation).toMatchObject({ mode: "engine", executable: true, runs: 4, completed: 4, failed: 0 });
  });

  it("rejects generic blueprints whose deterministic simulation exceeds the CPU action budget", () => {
    const config = genericRulePackConfig("custom", 32);
    config.blueprint.turnMode = "round-based";
    config.blueprint.turnStructure = Array.from({ length: 20 }, (_, index) => `阶段 ${index + 1}`);
    config.blueprint.limits = { maxRounds: 500, maxActionsPerTurn: 20, actionTimeoutSeconds: 60 };

    const inspection = inspectGenericRulePack(config);
    expect(inspection.validation.valid).toBe(false);
    expect(inspection.validation.issues).toContainEqual(expect.objectContaining({ code: "SIMULATION_BUDGET" }));
    expect(inspection.simulation.runs).toBe(0);
  });
});
