import { describe, expect, it } from "vitest";
import { classicRulePackConfig, genericRulePackConfig } from "@ai-arena/game-core";
import { ruleConfigSchema, saveRuleDraftSchema } from "./schema";

describe("rule package input boundary", () => {
  it("accepts only the fixed version-one whitelist", () => {
    expect(ruleConfigSchema.parse(classicRulePackConfig())).toEqual(classicRulePackConfig());
  });

  it("rejects executable fields and unknown stage definitions", () => {
    const malicious = {
      name: "恶意规则",
      config: {
        ...classicRulePackConfig(),
        script: "process.env.MODEL_CREDENTIALS_KEY",
        stages: [{ onEnter: "while(true){}" }],
      },
    };

    expect(saveRuleDraftSchema.safeParse(malicious).success).toBe(false);
  });

  it("accepts a strict version-two cross-genre blueprint", () => {
    const blueprint = genericRulePackConfig("board-strategy", 2);
    expect(ruleConfigSchema.parse(blueprint)).toEqual(blueprint);
  });
});
