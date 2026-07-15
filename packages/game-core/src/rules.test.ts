import { describe, expect, it } from "vitest";
import {
  CLASSIC_ROLE_COUNTS,
  classicRulePackConfig,
  compileRulePack,
  simulateRulePack,
  validateRulePack,
} from "./rules";

describe("restricted rule packages", () => {
  it("accepts the classic versioned configuration and compiles only engine rules", () => {
    const config = classicRulePackConfig();
    const report = validateRulePack(config);

    expect(report.valid).toBe(true);
    expect(report.checks.every((check) => check.passed)).toBe(true);
    expect(compileRulePack(config)).toEqual(config.rules);
  });

  it("rejects invalid seat distributions and unbounded day limits", () => {
    const config = classicRulePackConfig();
    config.roles = { ...CLASSIC_ROLE_COUNTS, wolf: 5 };
    config.rules.maxDays = 1000;
    const report = validateRulePack(config);

    expect(report.valid).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining(["SEAT_COUNT", "ROLE_DISTRIBUTION", "MAX_DAYS"]));
    expect(() => simulateRulePack(config)).toThrow("规则包未通过静态校验");
  });

  it("completes every bounded sandbox run without model or network access", () => {
    const report = simulateRulePack(classicRulePackConfig(), 6);

    expect(report).toMatchObject({ runs: 6, completed: 6, failed: 0, maxActions: 3000 });
    expect(Object.values(report.winners).reduce((sum, count) => sum + count, 0)).toBe(6);
  });
});
