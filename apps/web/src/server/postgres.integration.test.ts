import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  classicRulePackConfig,
  createGame,
  simulateRulePack,
  validateRulePack,
} from "@ai-arena/game-core";
import { createPostgresAuthRepository } from "./auth/repository";
import type { AuthUser, UserSession } from "./auth/types";
import {
  decryptApiKey,
  decryptSeriesApiKey,
  encryptApiKey,
  encryptSeriesApiKey,
} from "./model-credentials";
import { closePostgresClientsForTests, getPostgresClient } from "./postgres";
import { createPostgresRoomRepository } from "./rooms/repository";
import type { MatchArchive, RoomRecord } from "./rooms/types";
import { createPostgresRulePackageRepository } from "./rules/repository";
import type { RulePackageRecord, RulePackageVersion } from "./rules/types";
import { createPostgresSeriesRepository } from "./series/repository";
import type { SeriesRecord } from "./series/types";

const testUrl = process.env.POSTGRES_TEST_URL;
const databaseDescribe = testUrl ? describe : describe.skip;
const suffix = randomUUID().replaceAll("-", "");
const ids = {
  user: `db-user-${suffix}`,
  session: `db-session-${suffix}`,
  pendingUser: `db-pending-user-${suffix}`,
  pendingSession: `db-pending-session-${suffix}`,
  room: `DBROOM${suffix.slice(0, 12).toUpperCase()}`,
  job: `db-job-${suffix}`,
  rule: `DBRULE${suffix.slice(0, 12).toUpperCase()}`,
  series: `db-series-${suffix}`,
};

databaseDescribe("PostgreSQL production persistence", () => {
  const sql = testUrl ? getPostgresClient(testUrl) : null;

  afterAll(async () => {
    await sql!`delete from series_competitions where id = ${ids.series}`;
    await sql!`delete from rule_packages where id = ${ids.rule}`;
    await sql!`delete from game_rooms where id = ${ids.room}`;
    await sql!`delete from arena_users where id = ${ids.user}`;
    await sql!`delete from arena_users where id = ${ids.pendingUser}`;
    await closePostgresClientsForTests();
  });

  it("persists accounts, hashed sessions, matches, rules, series and encrypted model credentials", async () => {
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
    const account: AuthUser = {
      id: ids.user,
      kind: "account",
      displayName: "数据库测试玩家",
      emailNormalized: `${suffix}@example.test`,
      passwordHash: `scrypt:test-only-hash:${suffix}`,
      createdAt: now,
      updatedAt: now,
    };
    const session: UserSession = {
      id: ids.session,
      idHash: `sha256-${suffix}`,
      userId: ids.user,
      userAgent: "database-integration-test",
      createdAt: now,
      lastSeenAt: now,
      expiresAt,
    };
    await createPostgresAuthRepository(testUrl!).createGuest(account, session);
    await expect(createPostgresAuthRepository(testUrl!).getSession(session.idHash)).resolves.toMatchObject({
      user: { id: ids.user, kind: "account", emailNormalized: account.emailNormalized },
      session: { id: ids.session, userId: ids.user },
    });

    const pendingGuest: AuthUser = {
      id: ids.pendingUser,
      kind: "guest",
      displayName: "待确认访客",
      createdAt: now,
      updatedAt: now,
    };
    const pendingSession: UserSession = {
      id: ids.pendingSession,
      idHash: `pending-session-${suffix}`,
      userId: ids.pendingUser,
      userAgent: "database-pending-registration-test",
      createdAt: now,
      lastSeenAt: now,
      expiresAt,
    };
    const authRepository = createPostgresAuthRepository(testUrl!);
    await authRepository.createGuest(pendingGuest, pendingSession);
    await authRepository.createPendingRegistration({
      idHash: `pending-token-${suffix}`,
      guestUserId: ids.pendingUser,
      emailNormalized: `pending-${suffix}@example.test`,
      displayName: "已确认账号",
      passwordHash: `scrypt:test-pending-hash:${suffix}`,
      createdAt: now,
      expiresAt,
    });
    await expect(authRepository.completePendingRegistration(`pending-token-${suffix}`, now)).resolves.toMatchObject({
      id: ids.pendingUser,
      kind: "account",
      displayName: "已确认账号",
      emailVerifiedAt: now,
    });
    await expect(authRepository.completePendingRegistration(`pending-token-${suffix}`, now)).resolves.toBeNull();
    await expect(authRepository.getSession(pendingSession.idHash)).resolves.toMatchObject({
      user: { id: ids.pendingUser, kind: "account" },
    });

    const plainRoomKey = `room-plain-api-key-${suffix}`;
    const room: RoomRecord = {
      id: ids.room,
      revision: 0,
      name: "数据库持久化验证局",
      isPublic: false,
      hostUserId: ids.user,
      hostTokenHash: `host-hash-${suffix}`,
      access: [{ seatId: 1, userId: ids.user, inviteTokenHash: null, seatTokenHash: `seat-hash-${suffix}` }],
      game: createGame({
        id: ids.room,
        seed: `seed-${suffix}`,
        seats: Array.from({ length: 12 }, (_, index) => ({
          id: index + 1,
          name: `${index + 1}号玩家`,
          controller: index === 0 ? "llm" as const : "human" as const,
          model: index === 0 ? { provider: "openai", model: "db-test-model" } : undefined,
        })),
      }),
      modelCredentials: [{
        seatId: 1,
        provider: "openai",
        model: "db-test-model",
        temperature: 0.4,
        apiKey: encryptApiKey(plainRoomKey, ids.room, 1),
        updatedAt: now,
      }],
      modelRuns: [],
      modelBudget: { maxTurns: 300, maxTokens: 2_000_000, turnsStarted: 0, inputTokens: 0, outputTokens: 0 },
      agentMemories: [],
      replayInitialGame: null,
      actionHistory: [],
      automationBlock: null,
      createdAt: now,
      updatedAt: now,
    };
    const roomRepository = createPostgresRoomRepository(testUrl!);
    await roomRepository.create(room, {
      id: ids.job,
      roomId: ids.room,
      seatId: 1,
      expectedGameVersion: room.game.version,
    });

    const archive: MatchArchive = {
      schemaVersion: 1,
      id: ids.room,
      name: room.name,
      isPublic: false,
      hostUserId: ids.user,
      participants: [{ userId: ids.user, seatId: 1 }],
      createdAt: now,
      endedAt: now,
      winner: "wolves",
      winningReason: "数据库集成测试结束",
      day: 1,
      seed: `archive-seed-${suffix}`,
      replayVerified: true,
      actionCount: 0,
      rules: room.game.rules,
      seats: [{
        seatId: 1,
        name: "1号玩家",
        controller: "llm",
        role: "wolf",
        faction: "wolves",
        result: "win",
        provider: "openai",
        model: "db-test-model",
        profileId: `profile-${suffix}`,
        calls: 1,
        successfulCalls: 1,
        inputTokens: 20,
        outputTokens: 10,
        latencyMs: 100,
      }],
      publicEvents: [],
    };
    room.revision = 1;
    room.updatedAt = new Date().toISOString();
    await roomRepository.save(room, 0, null, archive);

    const restoredRoomRepository = createPostgresRoomRepository(testUrl!);
    const restoredRoom = await restoredRoomRepository.get(ids.room);
    expect(restoredRoom).toMatchObject({ id: ids.room, revision: 1, hostUserId: ids.user });
    expect(await restoredRoomRepository.queueDepth()).toBeGreaterThanOrEqual(1);
    expect(await restoredRoomRepository.getMatchArchive(ids.room)).toMatchObject({
      id: ids.room,
      hostUserId: ids.user,
      winner: "wolves",
    });
    expect(decryptApiKey(restoredRoom!.modelCredentials[0].apiKey!, ids.room, 1)).toBe(plainRoomKey);

    const config = classicRulePackConfig();
    const ruleRecord: RulePackageRecord = {
      id: ids.rule,
      ownerUserId: ids.user,
      name: "数据库经典狼人杀",
      description: "持久化规则版本",
      base: config.base,
      visibility: "private",
      latestVersion: 1,
      publishedVersion: null,
      publishedAt: null,
      playerCount: config.playerCount,
      createdAt: now,
      updatedAt: now,
    };
    const ruleVersion: RulePackageVersion = {
      packageId: ids.rule,
      version: 1,
      config,
      validation: validateRulePack(config),
      simulation: simulateRulePack(config, 1),
      createdAt: now,
    };
    await createPostgresRulePackageRepository(testUrl!).create(ruleRecord, ruleVersion);
    await expect(createPostgresRulePackageRepository(testUrl!).getVersion(ids.rule, 1)).resolves.toMatchObject({
      packageId: ids.rule,
      version: 1,
    });

    const entrantId = `entrant-${suffix}`;
    const plainSeriesKey = `series-plain-api-key-${suffix}`;
    const series: SeriesRecord = {
      schemaVersion: 1,
      id: ids.series,
      revision: 0,
      ownerUserId: ids.user,
      name: "数据库模型系列赛",
      description: "验证参赛模型凭据密文持久化",
      isPublic: false,
      status: "ready",
      format: "faction-3",
      rulePackage: { id: ids.rule, version: 1, base: config.base, name: ruleRecord.name },
      entrants: [{
        id: entrantId,
        name: "测试智能体",
        provider: "openai",
        model: "db-test-model",
        temperature: 0.4,
        apiKey: encryptSeriesApiKey(plainSeriesKey, ids.series, entrantId),
      }],
      rounds: [],
      maxModelTurns: 300,
      maxModelTokens: 2_000_000,
      createdAt: now,
      updatedAt: now,
    };
    await createPostgresSeriesRepository(testUrl!).create(series);
    const restoredSeries = await createPostgresSeriesRepository(testUrl!).get(ids.series);
    expect(restoredSeries).toMatchObject({ id: ids.series, ownerUserId: ids.user });
    expect(decryptSeriesApiKey(restoredSeries!.entrants[0].apiKey, ids.series, entrantId)).toBe(plainSeriesKey);

    const [roomRow] = await sql!<{ payloadText: string }[]>`
      select payload::text as "payloadText" from game_rooms where id = ${ids.room}
    `;
    const [seriesRow] = await sql!<{ payloadText: string }[]>`
      select payload::text as "payloadText" from series_competitions where id = ${ids.series}
    `;
    const [accountRow] = await sql!<{ passwordHash: string }[]>`
      select password_hash as "passwordHash" from arena_users where id = ${ids.user}
    `;
    expect(roomRow.payloadText).not.toContain(plainRoomKey);
    expect(roomRow.payloadText).toContain("ciphertext");
    expect(seriesRow.payloadText).not.toContain(plainSeriesKey);
    expect(seriesRow.payloadText).toContain("ciphertext");
    expect(accountRow.passwordHash).toBe(account.passwordHash);
    expect(accountRow.passwordHash).not.toContain("database-password-plaintext");
  }, 30_000);
});
