import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { classicRulePackConfig, flexibleRulePackConfig, genericRulePackConfig } from "@ai-arena/game-core";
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
    const firstVersion = (await getRulePackage(first.id, "owner", 1)).config;
    const secondVersion = (await getRulePackage(first.id, "owner", 2)).config;
    if (firstVersion.base === "generic-strategy" || secondVersion.base === "generic-strategy") throw new Error("expected werewolf configs");
    expect(firstVersion.rules.maxDays).toBe(10);
    expect(secondVersion.rules.maxDays).toBe(8);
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

    expect(resolved.kind).toBe("werewolf");
    if (resolved.kind !== "werewolf") throw new Error("预期为狼人杀规则包");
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

  it("creates a dynamic-seat room from a retained flexible rule version", async () => {
    const config = flexibleRulePackConfig(10);
    const saved = await saveRuleDraft({ name: "十人创意玩法", config }, "owner");
    await publishRulePackage(saved.id, "owner", saved.version);
    const repository = createMemoryRoomRepository();
    setRoomRepositoryForTests(repository);

    const created = await createRoom({
      name: "十人测试局",
      hostName: "房主",
      humanCount: 2,
      llmCount: 8,
      isPublic: true,
      rulePackage: { id: saved.id, version: saved.version },
    }, "owner");
    const stored = await repository.get(created.roomId);

    expect(stored?.game.seats).toHaveLength(10);
    expect(stored?.game.seats.map((seat) => seat.role).toSorted()).toEqual(
      Object.entries(config.roles).flatMap(([role, count]) => Array.from({ length: count }, () => role)).toSorted(),
    );
    expect((await listRulePackages(null, "public"))[0]).toMatchObject({ id: saved.id, publishedVersion: 1, config: { playerCount: 10 } });
  });

  it("versions, publishes, and resolves generic blueprints with a referee adapter", async () => {
    const config = genericRulePackConfig("board-strategy", 2);
    config.blueprint.setup = "在 9×9 棋盘上开始，棋盘为空，两名玩家轮流落子。";
    config.blueprint.legalActions = ["在裁判判定为空且合法的交叉点落下一枚己方棋子", "在允许停着时选择停着"];
    config.blueprint.victoryConditions = ["双方连续停着后按领地与提子计分，得分较高者获胜"];
    const saved = await saveRuleDraft({ name: "九路领地棋", config }, "owner");
    const published = await publishRulePackage(saved.id, "owner", saved.version);

    expect(published).toMatchObject({ visibility: "public", config: { base: "generic-strategy", engineStatus: "ready", blueprint: { adapter: "go-v1" } } });
    await expect(resolveRulePackageForRoom("owner", { id: saved.id, version: saved.version })).resolves.toMatchObject({ kind: "generic", playerCount: 2, config: { blueprint: { adapter: "go-v1" } } });
  });
});
