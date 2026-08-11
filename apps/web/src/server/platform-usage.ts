import "server-only";
import { createHash } from "node:crypto";
import { getPostgresClient } from "./postgres";

export interface PlatformUsageLimits {
  maxTurnsPerUserDay: number;
  maxTokensPerUserDay: number;
}

export interface PlatformUsageSnapshot extends PlatformUsageLimits {
  date: string;
  turnsStarted: number;
  reservedTokens: number;
  chargedTokens: number;
}

interface UsageRow {
  turnsStarted: number;
  reservedTokens: number;
  chargedTokens: number;
}

interface Reservation {
  id: string;
  userId: string;
  date: string;
  tokens: number;
  status: "active" | "settled" | "cancelled";
}

const globalUsage = globalThis as typeof globalThis & {
  __aiArenaPlatformUsage?: Map<string, UsageRow>;
  __aiArenaPlatformReservations?: Map<string, Reservation>;
};

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function platformUsageLimits(): PlatformUsageLimits {
  return {
    maxTurnsPerUserDay: positiveInteger(process.env.PLATFORM_LLM_MAX_TURNS_PER_USER_DAY, 200),
    maxTokensPerUserDay: positiveInteger(process.env.PLATFORM_LLM_MAX_TOKENS_PER_USER_DAY, 1_000_000),
  };
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function memoryUsage(): Map<string, UsageRow> {
  globalUsage.__aiArenaPlatformUsage ??= new Map();
  return globalUsage.__aiArenaPlatformUsage;
}

function memoryReservations(): Map<string, Reservation> {
  globalUsage.__aiArenaPlatformReservations ??= new Map();
  return globalUsage.__aiArenaPlatformReservations;
}

export class PlatformUsageLimitError extends Error {}

function reservationKey(value: string): string {
  if (!value || value.length > 512) throw new Error("平台用量预留参数不合法");
  return createHash("sha256").update(value).digest("hex");
}

function assertCapacity(row: UsageRow, tokens: number, limits: PlatformUsageLimits): void {
  if (row.turnsStarted + 1 > limits.maxTurnsPerUserDay) throw new PlatformUsageLimitError("平台模型每日回合配额已耗尽");
  if (row.chargedTokens + row.reservedTokens + tokens > limits.maxTokensPerUserDay) {
    throw new PlatformUsageLimitError("平台模型每日 Token 配额不足");
  }
}

export async function reservePlatformUsage(reservationId: string, userId: string, tokens: number): Promise<void> {
  if (!userId || !Number.isSafeInteger(tokens) || tokens <= 0) throw new Error("平台用量预留参数不合法");
  reservationId = reservationKey(reservationId);
  const date = today();
  const limits = platformUsageLimits();
  if (!process.env.DATABASE_URL) {
    const reservations = memoryReservations();
    const existing = reservations.get(reservationId);
    if (existing?.status === "active" || existing?.status === "settled") return;
    if (existing?.status === "cancelled") throw new Error("平台用量预留已取消");
    const key = `${userId}:${date}`;
    const row = memoryUsage().get(key) ?? { turnsStarted: 0, reservedTokens: 0, chargedTokens: 0 };
    assertCapacity(row, tokens, limits);
    row.turnsStarted += 1;
    row.reservedTokens += tokens;
    memoryUsage().set(key, row);
    reservations.set(reservationId, { id: reservationId, userId, date, tokens, status: "active" });
    return;
  }

  const sql = getPostgresClient(process.env.DATABASE_URL);
  await sql.begin(async (transaction) => {
    const existing = await transaction<Array<{ status: Reservation["status"] }>>`
      select status from platform_usage_reservations where id = ${reservationId} limit 1
    `;
    if (existing[0]?.status === "active" || existing[0]?.status === "settled") return;
    if (existing[0]?.status === "cancelled") throw new Error("平台用量预留已取消");
    await transaction`
      insert into platform_usage_daily (user_id, usage_date, turns_started, reserved_tokens, charged_tokens, updated_at)
      values (${userId}, ${date}, 0, 0, 0, now()) on conflict (user_id, usage_date) do nothing
    `;
    const rows = await transaction<Array<UsageRow>>`
      select turns_started as "turnsStarted", reserved_tokens as "reservedTokens", charged_tokens as "chargedTokens"
      from platform_usage_daily where user_id = ${userId} and usage_date = ${date} for update
    `;
    const row = rows[0]!;
    assertCapacity(row, tokens, limits);
    await transaction`
      update platform_usage_daily set turns_started = turns_started + 1,
        reserved_tokens = reserved_tokens + ${tokens}, updated_at = now()
      where user_id = ${userId} and usage_date = ${date}
    `;
    await transaction`
      insert into platform_usage_reservations (id, user_id, usage_date, reserved_tokens, status, charged_tokens, created_at, updated_at)
      values (${reservationId}, ${userId}, ${date}, ${tokens}, 'active', 0, now(), now())
    `;
  });
}

async function transitionReservation(reservationId: string, status: "settled" | "cancelled", chargedTokens: number): Promise<void> {
  reservationId = reservationKey(reservationId);
  if (!process.env.DATABASE_URL) {
    const reservation = memoryReservations().get(reservationId);
    if (!reservation || reservation.status !== "active") return;
    const effectiveCharge = status === "settled" ? Math.max(reservation.tokens, chargedTokens) : 0;
    const row = memoryUsage().get(`${reservation.userId}:${reservation.date}`);
    if (row) {
      row.reservedTokens = Math.max(0, row.reservedTokens - reservation.tokens);
      if (status === "settled") row.chargedTokens += effectiveCharge;
      else row.turnsStarted = Math.max(0, row.turnsStarted - 1);
    }
    reservation.status = status;
    return;
  }
  const sql = getPostgresClient(process.env.DATABASE_URL);
  await sql.begin(async (transaction) => {
    const rows = await transaction<Array<{ userId: string; date: string | Date; tokens: number }>>`
      select user_id as "userId", usage_date as date, reserved_tokens as tokens
      from platform_usage_reservations where id = ${reservationId} and status = 'active' for update
    `;
    const reservation = rows[0];
    if (!reservation) return;
    const effectiveCharge = status === "settled" ? Math.max(reservation.tokens, chargedTokens) : 0;
    await transaction`
      update platform_usage_daily set
        reserved_tokens = greatest(0, reserved_tokens - ${reservation.tokens}),
        charged_tokens = charged_tokens + ${effectiveCharge},
        turns_started = greatest(0, turns_started - ${status === "cancelled" ? 1 : 0}),
        updated_at = now()
      where user_id = ${reservation.userId} and usage_date = ${reservation.date}
    `;
    await transaction`
      update platform_usage_reservations set status = ${status}, charged_tokens = ${effectiveCharge}, updated_at = now()
      where id = ${reservationId}
    `;
  });
}

export async function settlePlatformUsage(reservationId: string, chargedTokens: number): Promise<void> {
  if (!Number.isSafeInteger(chargedTokens) || chargedTokens < 0) throw new Error("平台结算 Token 不合法");
  await transitionReservation(reservationId, "settled", chargedTokens);
}

export async function cancelPlatformUsage(reservationId: string): Promise<void> {
  await transitionReservation(reservationId, "cancelled", 0);
}

export async function getPlatformUsage(userId: string): Promise<PlatformUsageSnapshot> {
  const date = today();
  const limits = platformUsageLimits();
  if (!process.env.DATABASE_URL) {
    const row = memoryUsage().get(`${userId}:${date}`) ?? { turnsStarted: 0, reservedTokens: 0, chargedTokens: 0 };
    return { date, ...row, ...limits };
  }
  const sql = getPostgresClient(process.env.DATABASE_URL);
  const rows = await sql<Array<UsageRow>>`
    select turns_started as "turnsStarted", reserved_tokens as "reservedTokens", charged_tokens as "chargedTokens"
    from platform_usage_daily where user_id = ${userId} and usage_date = ${date} limit 1
  `;
  return { date, ...(rows[0] ?? { turnsStarted: 0, reservedTokens: 0, chargedTokens: 0 }), ...limits };
}

export function resetPlatformUsageForTests(): void {
  if (process.env.NODE_ENV !== "test") throw new Error("仅测试环境可重置平台用量");
  globalUsage.__aiArenaPlatformUsage = new Map();
  globalUsage.__aiArenaPlatformReservations = new Map();
}
