import "server-only";
import { getRoomRepository } from "../rooms/repository";
import { getRulePackageRepository } from "../rules/repository";
import { getSeriesRepository } from "../series/repository";
import { getAuthRepository } from "./repository";
import type { AuthContext } from "./session";

const SECRET_FIELDS = new Set([
  "passwordHash", "idHash", "hostTokenHash", "seatTokenHash", "inviteTokenHash",
  "apiKey", "encryptedApiKey", "apiKeyEncrypted", "ciphertext", "authTag", "iv",
]);

function withoutSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSecrets);
  if (!value || typeof value !== "object") return value;
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (SECRET_FIELDS.has(key) || /(?:token|secret|credential)(?:hash)?$/i.test(key)) continue;
    result[key] = withoutSecrets(item);
  }
  return result;
}

export async function exportAccountData(auth: AuthContext): Promise<Record<string, unknown>> {
  if (auth.kind !== "account") throw new Error("请先升级为正式账号");
  const authRepository = getAuthRepository();
  const roomRepository = getRoomRepository();
  const ruleRepository = getRulePackageRepository();
  const seriesRepository = getSeriesRepository();
  const [user, sessions, rooms, matches, rules, series] = await Promise.all([
    authRepository.getUserById(auth.userId),
    authRepository.listSessions(auth.userId),
    roomRepository.listOwnedByUser(auth.userId, 1_000),
    roomRepository.listMatchArchives({ userId: auth.userId, limit: 1_000 }),
    ruleRepository.listByOwner(auth.userId, 1_000),
    seriesRepository.listByOwner(auth.userId, 1_000),
  ]);
  if (!user || user.kind !== "account") throw new Error("账号不存在");
  const ruleVersions = await Promise.all(rules.map((record) => ruleRepository.getVersion(record.id, record.latestVersion)));
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    retentionNote: "已结束的公开比赛记录会在账号删除后以不可直接识别的用户 ID 保留，用于复盘和排名完整性。",
    account: {
      id: user.id,
      displayName: user.displayName,
      email: user.emailNormalized,
      emailVerifiedAt: user.emailVerifiedAt ?? null,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    },
    sessions: sessions.map(({ id, userAgent, createdAt, lastSeenAt, expiresAt }) => ({ id, userAgent, createdAt, lastSeenAt, expiresAt })),
    activeRooms: withoutSecrets(rooms),
    matchArchives: withoutSecrets(matches.archives),
    rules: withoutSecrets(rules.map((record, index) => ({ ...record, latestDefinition: ruleVersions[index] }))),
    series: withoutSecrets(series),
    truncated: {
      activeRooms: rooms.length >= 1_000,
      matchArchives: Boolean(matches.nextCursor),
      rules: rules.length >= 1_000,
      series: series.length >= 1_000,
    },
  };
}

export async function deleteOwnedAccountData(userId: string): Promise<{ rooms: number; rules: number; series: number }> {
  const rooms = await getRoomRepository().deleteOwnedByUser(userId);
  const rules = await getRulePackageRepository().deleteByOwner(userId);
  const series = await getSeriesRepository().deleteByOwner(userId);
  return { rooms, rules, series };
}
