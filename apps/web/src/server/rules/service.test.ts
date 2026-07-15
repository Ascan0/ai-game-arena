import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { classicRulePackConfig } from "@ai-arena/game-core";
import { createMemoryRoomRepository, setRoomRepositoryForTests } from "../rooms/repository";
import { createRoom } from "../rooms/service";
import { createMemoryRulePackageRepository, setRulePackageRepositoryForTests } from "./repository";
import {
  getRulePackage,
  inspectRuleConfig,
  listRulePackages,
  publishRulePackage,
  resolveRulePackageForRoom,
  saveRuleDraft,
} from "./service";

describe("versioned restricted rule packages", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("ROOM_STORAGE_FILE", "");
    vi.stubEnv("RULE_STORAGE_FILE", "");
    setRulePackageRepositoryForTests(createMemoryRulePackageRepository());
    setRoomRepositoryForTests(createMemoryRoomRepository());
  });

  it("saves immutable versions and detects stale editor writes", async () => {
    const first = await saveRuleDraft({ name: "测试规则", config: classicRulePackConfig() }, "owner");
    const changed = classicRulePackConfig();
    changed.rules.maxDays = 8;
    const second = await saveRuleDraft({
      id: first.id,
      expectedVersion: 1,
      name: "测试规则 v2",
      description: "缩短最长对局",
      config: changed,
    }, "owner");

    expect(second).toMatchObject({ version: 2, latestVersion: 2, owned: true });
    expect((await getRulePackage(first.id, "owner", 1)).config.rules.maxDays).toBe(10);
    expect((await getRulePackage(first.id, "owner", 2)).config.rules.maxDays).toBe(8);
    await expect(saveRuleDraft({
      id: first.id,
      expectedVersion: 1,
      name: "过期编辑",
      config: changed,
    }, "owner")).rejects.toThrow("RULE_VERSION_CONFLICT");
  });

  it("keeps drafts private and exposes only the explicitly published version", async () => {
    const draft = await saveRuleDraft({ name: "公开候选", config: classicRulePackConfig() }, "owner");
    await expect(getRulePackage(draft.id, "other")).rejects.toThrow("无规则包权限");

    const published = await publishRulePackage(draft.id, "owner", 1);
    expect(published).toMatchObject({ visibility: "public", publishedVersion: 1 });
    expect(await getRulePackage(draft.id, null)).toMatchObject({ version: 1, owned: false });
    expect(await listRulePackages(null, "public")).toHaveLength(1);
  });

  it("refuses invalid role decks before simulation or persistence", async () => {
    const invalid = classicRulePackConfig();
    invalid.roles.wolf = 5;
    const inspected = inspectRuleConfig(invalid);

    expect(inspected.validation.valid).toBe(false);
    expect(inspected.simulation).toBeNull();
    await expect(saveRuleDraft({ name: "非法规则", config: invalid }, "owner")).rejects.toThrow("规则包未通过静态校验");
  });

  it("compiles an owned version into a room and records the exact reference", async () => {
    const config = classicRulePackConfig();
    config.rules.maxDays = 6;
    config.rules.allowWolfSelfDestruct = false;
    const saved = await saveRuleDraft({ name: "六日无自爆", config }, "owner");
    const resolved = await resolveRulePackageForRoom("owner", { id: saved.id, version: saved.version });

    expect(resolved.rules).toMatchObject({ maxDays: 6, allowWolfSelfDestruct: false });
    const repository = createMemoryRoomRepository();
    setRoomRepositoryForTests(repository);
    const recreated = await createRoom({
      name: "自定义规则牌局",
      hostName: "房主",
      humanCount: 1,
      llmCount: 11,
      isPublic: false,
      rulePackage: { id: saved.id, version: saved.version },
    }, "owner");
    const stored = await repository.get(recreated.roomId);
    expect(stored?.game.rules).toMatchObject({ maxDays: 6, allowWolfSelfDestruct: false });
    expect(stored?.rulePackage).toMatchObject({ id: saved.id, version: 1, name: "六日无自爆" });
  });
});
