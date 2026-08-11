import "server-only";
import {
  applyAction,
  chooseBotAction,
  createGame,
  createGenericGame,
  getActionRequests,
  projectGame,
  startGame,
  CLASSIC_RULE_PACK_ID,
  type ControllerType,
  type GameAction,
  type ModelProfile,
  type Role,
  type SeriesFormat,
} from "@ai-arena/game-core";
import { createModelGateway, estimateModelTurnBudget, type ModelTurnResult } from "@ai-arena/model-gateway";
import { decryptApiKey, encryptApiKey } from "../model-credentials";
import { validateProviderConfig } from "../model-config";
import { getRoomRepository } from "./repository";
import { buildMatchArchive, matchDisplayDay, replayMatches } from "./archive";
import { createToken, hashToken, tokenMatches } from "./tokens";
import type {
  AutomationJob,
  CreatedRoom,
  ModelSeatConfiguration,
  NewAutomationJob,
  RoomRecord,
  RoomRepository,
  RoomSummary,
  RoomViewResponse,
  RoomReplayResponse,
  MatchReplayResponse,
  MatchArchive,
  MatchSummaryResponse,
  ModelProfileDetail,
  ModelProfileStats,
  RoomStreamCursor,
  SeatModelCredential,
} from "./types";
import { publishRoomDeleted, publishRoomRevision } from "./events";
import { resolveRulePackageForRoom } from "../rules/service";
import { observeModelTurn } from "../operations/metrics";
import { getPlatformModelConfig, getPlatformModelPublicConfig, requirePlatformModelConfig } from "../platform-model";
import { cancelPlatformUsage, PlatformUsageLimitError, reservePlatformUsage, settlePlatformUsage } from "../platform-usage";
import { getAuthRepository } from "../auth/repository";

export interface CreateRoomOptions {
  name: string;
  hostName: string;
  humanCount: number;
  llmCount: number;
  isPublic: boolean;
  autoStart?: boolean;
  model?: ModelProfile;
  maxModelTurns?: number;
  maxModelTokens?: number;
  maxModelOutputTokens?: number;
  rulePackage?: { id: string; version: number };
}

export interface ConfigureModelSeatOptions {
  source?: "user" | "platform";
  provider?: string;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  temperature: number;
  strategy?: string;
}

export interface AutomatedSeriesSeat {
  entrantId: string;
  seatId: number;
  name: string;
  role: Role;
  provider: string;
  model: string;
  apiKey: string;
  baseUrl?: string;
  temperature: number;
  strategy?: string;
}

export interface CreateAutomatedSeriesRoomOptions {
  roomId?: string;
  seriesId: string;
  round: number;
  format: SeriesFormat;
  seriesName: string;
  isPublic: boolean;
  seed: string;
  seats: AutomatedSeriesSeat[];
  rulePackage?: { id: string; version: number };
  maxModelTurns: number;
  maxModelTokens: number;
}

function roomId(): string {
  return createToken().replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase();
}

function summarize(room: RoomRecord): RoomSummary {
  const humanSeats = room.game.seats.filter((seat) => seat.controller === "human");
  return {
    id: room.id,
    name: room.name,
    isPublic: room.isPublic,
    status: room.game.status,
    gameKind: room.game.gameKind ?? "werewolf",
    day: room.game.generic
      ? Math.min(room.game.generic.round, room.game.generic.blueprint.limits.maxRounds)
      : room.game.day,
    occupiedHumans: humanSeats.filter((seat) => isSeatPresent(room, seat.id)).length,
    totalHumans: humanSeats.length,
    rulePackage: room.rulePackage ? structuredClone(room.rulePackage) : undefined,
    series: room.series ? structuredClone(room.series) : undefined,
    createdAt: room.createdAt,
  };
}

function controllerFor(index: number, humanCount: number, llmCount: number): ControllerType {
  if (index < humanCount) return "human";
  if (index < humanCount + llmCount) return "llm";
  return "bot";
}

function normalizeRoom(room: RoomRecord): RoomRecord {
  room.modelCredentials ??= [];
  for (const credential of room.modelCredentials) credential.source ??= "user";
  room.modelRuns ??= [];
  room.automationBlock ??= null;
  room.genericActionDeadline ??= null;
  room.modelBudget ??= {
    maxTurns: 300,
    maxTokens: 2_000_000,
    turnsStarted: room.modelRuns.length,
    inputTokens: room.modelRuns.reduce((sum, run) => sum + (run.inputTokens ?? 0), 0),
    outputTokens: room.modelRuns.reduce((sum, run) => sum + (run.outputTokens ?? 0), 0),
  };
  room.modelBudget.maxOutputTokensPerTurn ??= 900;
  room.modelBudget.reservedTokens ??= 0;
  room.modelBudget.unreportedTokens ??= 0;
  room.agentMemories ??= [];
  room.replayInitialGame ??= null;
  room.actionHistory ??= [];
  room.processedMutationIds ??= [];
  room.hostUserId ??= null;
  for (const access of room.access) access.userId ??= null;
  return room;
}

function applyRecordedAction(room: RoomRecord, action: GameAction): void {
  room.game = applyAction(room.game, action);
  room.actionHistory.push(structuredClone(action));
}

function memoryFor(room: RoomRecord, seatId: number): string | undefined {
  return room.agentMemories.find((memory) => memory.seatId === seatId)?.summary;
}

const PRESENCE_TTL_MS = 60_000;

function isSeatPresent(room: RoomRecord, seatId: number, now = Date.now()): boolean {
  const access = room.access.find((item) => item.seatId === seatId);
  if (!access?.userId || !access.lastSeenAt) return false;
  return now - new Date(access.lastSeenAt).getTime() <= PRESENCE_TTL_MS;
}

function allHumansConnected(room: RoomRecord): boolean {
  const now = Date.now();
  return room.game.seats.every((seat) => seat.controller !== "human" || isSeatPresent(room, seat.id, now));
}

function isHost(room: RoomRecord, userId?: string | null): boolean {
  return Boolean(userId && room.hostUserId === userId);
}

function seatIdForUser(room: RoomRecord, userId?: string | null): number | null {
  if (!userId) return null;
  return room.access.find((item) => item.userId === userId)?.seatId ?? null;
}

function projectRoomForUser(room: RoomRecord, seatId: number | null, revealAll: boolean) {
  const view = projectGame(room.game, seatId, revealAll);
  const now = Date.now();
  return {
    ...view,
    seats: view.seats.map((seat) => ({
      ...seat,
      connected: seat.controller === "human" ? isSeatPresent(room, seat.id, now) : seat.connected,
    })),
  };
}

function wakeAutomationWorker(): void {
  if (process.env.NODE_ENV === "test") return;
  void import("./worker").then(({ kickAutomationWorker }) => kickAutomationWorker());
}

function prepareAutomation(room: RoomRecord): NewAutomationJob | null {
  if (room.game.status !== "playing") {
    room.genericActionDeadline = null;
    return null;
  }
  for (let step = 0; step < 200; step += 1) {
    const requests = getActionRequests(room.game);
    if (room.game.generic && requests.length > 0) {
      const turnSerial = room.game.generic.turnSerial ?? 1;
      const seatIds = requests.map((request) => request.seatId).toSorted((left, right) => left - right);
      if (room.genericActionDeadline?.turnSerial !== turnSerial) {
        room.genericActionDeadline = {
          turnSerial,
          seatIds,
          expiresAt: new Date(Date.now() + room.game.generic.blueprint.limits.actionTimeoutSeconds * 1_000).toISOString(),
        };
      } else {
        room.genericActionDeadline.seatIds = seatIds;
      }
    } else {
      room.genericActionDeadline = null;
    }
    const request = requests.find((item) => {
      const controller = room.game.seats.find((seat) => seat.id === item.seatId)?.controller;
      return controller === "bot" || controller === "llm";
    });
    if (!request) {
      const timeoutRequest = requests[0];
      if (!timeoutRequest || !room.game.generic || !room.genericActionDeadline) return null;
      return {
        id: `${room.id}:timeout:${room.game.version}:${timeoutRequest.seatId}`,
        kind: "generic_timeout",
        roomId: room.id,
        seatId: timeoutRequest.seatId,
        expectedGameVersion: room.game.version,
        availableAt: room.genericActionDeadline.expiresAt,
      };
    }
    const seat = room.game.seats.find((item) => item.id === request.seatId)!;
    if (seat.controller === "bot") {
      applyRecordedAction(room, chooseBotAction(room.game, request));
      continue;
    }
    if (!seat.model || !credentialIsReady(credentialFor(room, seat.id))) {
      room.automationBlock = {
        seatId: seat.id,
        message: "该模型席位尚未配置 API",
        createdAt: new Date().toISOString(),
      };
      return null;
    }
    return {
      id: `${room.id}:${room.game.version}:${seat.id}`,
      kind: "model_turn",
      roomId: room.id,
      seatId: seat.id,
      expectedGameVersion: room.game.version,
    };
  }
  throw new Error("自动推进超过安全上限");
}

async function saveUpdated(room: RoomRecord, previousRevision: number): Promise<void> {
  const job = prepareAutomation(room);
  room.revision = previousRevision + 1;
  room.updatedAt = new Date().toISOString();
  await getRoomRepository().save(room, previousRevision, job, buildMatchArchive(room));
  publishRoomRevision(room.id, room.revision);
  if (job) wakeAutomationWorker();
}

function credentialFor(room: RoomRecord, seatId: number): SeatModelCredential | null {
  return room.modelCredentials.find((credential) => credential.seatId === seatId) ?? null;
}

function credentialIsReady(credential: SeatModelCredential | null): boolean {
  if (!credential) return false;
  return credential.source === "platform" ? Boolean(getPlatformModelConfig()) : Boolean(credential.apiKey);
}

function modelConfigurationViews(room: RoomRecord): ModelSeatConfiguration[] {
  return room.game.seats
    .filter((seat) => seat.controller === "llm")
    .map((seat) => {
      const credential = credentialFor(room, seat.id);
      return {
        seatId: seat.id,
        source: credential?.source ?? "user",
        provider: credential?.provider ?? seat.model?.provider ?? "openai",
        model: credential?.model ?? seat.model?.model ?? "gpt-4.1-mini",
        temperature: credential?.temperature ?? seat.model?.temperature ?? 0.7,
        baseUrl: credential?.baseUrl,
        strategy: credential?.strategy,
        configured: credentialIsReady(credential),
        updatedAt: credential?.updatedAt,
      };
    });
}

function allModelsConfigured(room: RoomRecord): boolean {
  return room.game.seats.every((seat) => seat.controller !== "llm" || credentialIsReady(credentialFor(room, seat.id)));
}

function hasAutomatedRequest(room: RoomRecord): boolean {
  if (room.game.status !== "playing") return false;
  return getActionRequests(room.game).some((request) => {
    const controller = room.game.seats.find((seat) => seat.id === request.seatId)?.controller;
    return controller === "bot" || controller === "llm";
  });
}

function safeModelError(error: unknown): string {
  const message = error instanceof Error ? error.message : "模型调用失败";
  if (/^模型服务返回 HTTP \d{3}$/.test(message)) return message;
  if (message.includes("超时") || message.includes("aborted")) return "模型请求超时";
  if (message.includes("fetch failed") || message.includes("network")) return "模型服务网络请求失败";
  if (/^(模型没有返回有效 JSON|模型动作类型|模型选择了不允许的目标|模型响应缺少文本内容|Anthropic 响应缺少文本内容|Gemini 响应缺少文本内容)/.test(message)) {
    return message.slice(0, 180);
  }
  return "模型调用失败";
}

function chargedModelTokens(room: RoomRecord): number {
  return room.modelBudget.inputTokens
    + room.modelBudget.outputTokens
    + (room.modelBudget.unreportedTokens ?? 0)
    + (room.modelBudget.reservedTokens ?? 0);
}

async function persistSuccessfulModelTurn(
  repository: RoomRepository,
  job: AutomationJob,
  seatId: number,
  reservation: number,
  result: ModelTurnResult,
): Promise<"applied" | "obsolete"> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const found = await repository.get(job.roomId);
    if (!found) return "obsolete";
    const current = normalizeRoom(found);
    const expectedTurnStillActive = current.game.status === "playing" && current.game.version === job.expectedGameVersion;
    current.modelBudget.reservedTokens = Math.max(0, (current.modelBudget.reservedTokens ?? 0) - reservation);
    if (!expectedTurnStillActive) {
      current.modelBudget.unreportedTokens = (current.modelBudget.unreportedTokens ?? 0) + reservation;
      try {
        await saveUpdated(current, current.revision);
        return "obsolete";
      } catch (error) {
        if (error instanceof Error && error.message === "ROOM_VERSION_CONFLICT") continue;
        throw error;
      }
    }
    applyRecordedAction(current, result.action);
    if (result.memory) {
      current.agentMemories = [
        ...current.agentMemories.filter((memory) => memory.seatId !== seatId),
        { seatId, summary: result.memory, sourceGameVersion: current.game.version, updatedAt: new Date().toISOString() },
      ];
    }
    current.automationBlock = null;
    current.modelRuns.push({
      seatId,
      provider: result.provider,
      model: result.model,
      latencyMs: result.latencyMs,
      inputTokens: result.usage?.inputTokens,
      outputTokens: result.usage?.outputTokens,
      status: "success",
      createdAt: new Date().toISOString(),
    });
    if (result.usage?.inputTokens !== undefined && result.usage.outputTokens !== undefined) {
      current.modelBudget.inputTokens += result.usage.inputTokens;
      current.modelBudget.outputTokens += result.usage.outputTokens;
      current.modelBudget.unreportedTokens = (current.modelBudget.unreportedTokens ?? 0)
        + Math.max(0, reservation - result.usage.inputTokens - result.usage.outputTokens);
    } else {
      current.modelBudget.unreportedTokens = (current.modelBudget.unreportedTokens ?? 0) + reservation;
    }
    try {
      await saveUpdated(current, current.revision);
      return "applied";
    } catch (error) {
      if (error instanceof Error && error.message === "ROOM_VERSION_CONFLICT") continue;
      throw error;
    }
  }
  throw new Error("ROOM_VERSION_CONFLICT");
}

export async function processAutomationJob(job: AutomationJob, workerId: string): Promise<void> {
  const repository = getRoomRepository();
  const found = await repository.get(job.roomId);
  const room = found ? normalizeRoom(found) : null;
  if (!room || room.game.status !== "playing" || room.game.version !== job.expectedGameVersion) {
    if (job.kind === "model_turn") observeModelTurn("discarded");
    await repository.completeJob(job.id, workerId);
    return;
  }
  if (job.kind === "generic_timeout") {
    const request = getActionRequests(room.game).find((item) => item.seatId === job.seatId);
    if (!room.game.generic || !request) {
      await repository.completeJob(job.id, workerId);
      return;
    }
    const revision = room.revision;
    applyRecordedAction(room, { type: "generic_timeout", seatId: request.seatId });
    room.automationBlock = null;
    await saveUpdated(room, revision);
    await repository.completeJob(job.id, workerId);
    return;
  }
  const request = getActionRequests(room.game).find((item) => item.seatId === job.seatId);
  const seat = room.game.seats.find((item) => item.id === job.seatId);
  const credential = credentialFor(room, job.seatId);
  if (!request || seat?.controller !== "llm" || !seat.model || !credentialIsReady(credential)) {
    observeModelTurn("discarded");
    await repository.completeJob(job.id, workerId);
    return;
  }
  let revision = room.revision;
  const platform = credential?.source === "platform" ? requirePlatformModelConfig() : null;
  const roomTokensBeforeReservation = chargedModelTokens(room);
  if (platform && room.modelBudget.turnsStarted >= platform.maxTurnsPerRoom) {
    observeModelTurn("budget_exhausted");
    const message = "本房间的平台模型调用额度已耗尽";
    room.automationBlock = { seatId: seat.id, message, createdAt: new Date().toISOString() };
    room.revision = revision + 1;
    room.updatedAt = new Date().toISOString();
    await repository.save(room, revision);
    publishRoomRevision(room.id, room.revision);
    await repository.failJob(job.id, workerId, message);
    return;
  }
  if (room.modelBudget.turnsStarted >= room.modelBudget.maxTurns) {
    observeModelTurn("budget_exhausted");
    const message = "房间模型调用预算已耗尽";
    room.automationBlock = { seatId: seat.id, message, createdAt: new Date().toISOString() };
    room.revision = revision + 1;
    room.updatedAt = new Date().toISOString();
    await repository.save(room, revision);
    publishRoomRevision(room.id, room.revision);
    await repository.failJob(job.id, workerId, message);
    return;
  }
  const profile = platform
    ? { provider: platform.provider, model: platform.model, temperature: credential!.temperature }
    : seat.model;
  const turnBase = {
    view: projectGame(room.game, seat.id),
    request,
    profile,
    credentials: {
      apiKey: platform ? platform.apiKey : decryptApiKey(credential!.apiKey!, room.id, seat.id),
      baseUrl: platform?.baseUrl ?? credential!.baseUrl,
    },
    strategy: credential!.strategy,
    memory: memoryFor(room, seat.id),
    seatName: seat.name,
  };
  const hardTokenLimit = Math.min(room.modelBudget.maxTokens, platform?.maxTokensPerRoom ?? Number.MAX_SAFE_INTEGER);
  const remainingTokens = hardTokenLimit - roomTokensBeforeReservation;
  const configuredOutputLimit = Math.max(64, Math.min(8_192, room.modelBudget.maxOutputTokensPerTurn ?? 900));
  let low = 64;
  let high = configuredOutputLimit;
  let affordableOutputLimit = 0;
  while (low <= high) {
    const candidate = Math.floor((low + high) / 2);
    const estimate = estimateModelTurnBudget({ ...turnBase, maxOutputTokens: candidate });
    if (estimate.totalTokenUpperBound <= remainingTokens) {
      affordableOutputLimit = candidate;
      low = candidate + 1;
    } else {
      high = candidate - 1;
    }
  }
  if (affordableOutputLimit < 64) {
    observeModelTurn("budget_exhausted");
    const message = platform && platform.maxTokensPerRoom <= room.modelBudget.maxTokens
      ? "本房间的平台模型 Token 硬上限不足以安全发起下一次调用"
      : "房间 Token 硬上限不足以安全发起下一次调用";
    room.automationBlock = { seatId: seat.id, message, createdAt: new Date().toISOString() };
    room.revision = revision + 1;
    room.updatedAt = new Date().toISOString();
    await repository.save(room, revision);
    publishRoomRevision(room.id, room.revision);
    await repository.failJob(job.id, workerId, message);
    return;
  }
  const turnInput = { ...turnBase, maxOutputTokens: affordableOutputLimit };
  const reservation = estimateModelTurnBudget(turnInput).totalTokenUpperBound;
  let platformReservationActive = false;
  let platformReservationSettled = false;
  if (platform) {
    if (!room.hostUserId) throw new Error("平台模型房间缺少所属账号");
    try {
      await reservePlatformUsage(job.id, room.hostUserId, reservation);
      platformReservationActive = true;
    } catch (error) {
      if (!(error instanceof PlatformUsageLimitError)) throw error;
      observeModelTurn("budget_exhausted");
      const message = error.message;
      room.automationBlock = { seatId: seat.id, message, createdAt: new Date().toISOString() };
      room.revision = revision + 1;
      room.updatedAt = new Date().toISOString();
      await repository.save(room, revision);
      publishRoomRevision(room.id, room.revision);
      await repository.failJob(job.id, workerId, message);
      return;
    }
  }
  room.modelBudget.turnsStarted += 1;
  room.modelBudget.reservedTokens = (room.modelBudget.reservedTokens ?? 0) + reservation;
  room.revision = revision + 1;
  room.updatedAt = new Date().toISOString();
  try {
    await repository.save(room, revision);
  } catch (error) {
    if (platformReservationActive) await cancelPlatformUsage(job.id);
    throw error;
  }
  publishRoomRevision(room.id, room.revision);
  revision = room.revision;
  try {
    const result = await createModelGateway().completeTurn(turnInput);
    if (platformReservationActive) {
      const reported = result.usage?.inputTokens !== undefined && result.usage.outputTokens !== undefined
        ? result.usage.inputTokens + result.usage.outputTokens
        : 0;
      await settlePlatformUsage(job.id, Math.max(reservation, reported));
      platformReservationSettled = true;
    }
    const persisted = await persistSuccessfulModelTurn(repository, job, seat.id, reservation, result);
    await repository.completeJob(job.id, workerId);
    observeModelTurn(persisted === "applied" ? "success" : "discarded");
  } catch (error) {
    if (platformReservationActive && !platformReservationSettled) {
      await settlePlatformUsage(job.id, reservation);
      platformReservationSettled = true;
    }
    room.modelBudget.reservedTokens = Math.max(0, (room.modelBudget.reservedTokens ?? 0) - reservation);
    room.modelBudget.unreportedTokens = (room.modelBudget.unreportedTokens ?? 0) + reservation;
    if (error instanceof Error && (error.message === "ROOM_VERSION_CONFLICT" || error.message === "GAME_VERSION_CONFLICT")) {
      observeModelTurn("conflict");
      await repository.completeJob(job.id, workerId);
      return;
    }
    const message = safeModelError(error);
    observeModelTurn("provider_error");
    room.modelRuns.push({
      seatId: seat.id,
      provider: seat.model.provider,
      model: seat.model.model,
      latencyMs: 0,
      status: "error",
      createdAt: new Date().toISOString(),
      error: message,
    });
    room.automationBlock = { seatId: seat.id, message, createdAt: new Date().toISOString() };
    try {
      room.revision = revision + 1;
      room.updatedAt = new Date().toISOString();
      await repository.save(room, revision);
      publishRoomRevision(room.id, room.revision);
      await repository.failJob(job.id, workerId, message);
    } catch (saveError) {
      if (saveError instanceof Error && saveError.message === "ROOM_VERSION_CONFLICT") {
        observeModelTurn("conflict");
        await repository.completeJob(job.id, workerId);
        return;
      }
      throw saveError;
    }
  }
}

export async function createRoom(options: CreateRoomOptions, actorUserId: string): Promise<CreatedRoom> {
  if (options.humanCount < 1 || options.humanCount > 32) throw new Error("人类席位数必须为 1–32");
  if (options.maxModelTurns !== undefined && (options.maxModelTurns < 10 || options.maxModelTurns > 2_000)) throw new Error("模型回合预算必须为 10–2000");
  if (options.maxModelTokens !== undefined && (options.maxModelTokens < 10_000 || options.maxModelTokens > 50_000_000)) throw new Error("Token 预算必须为 10000–50000000");
  if (options.maxModelOutputTokens !== undefined && (!Number.isInteger(options.maxModelOutputTokens) || options.maxModelOutputTokens < 64 || options.maxModelOutputTokens > 8_192)) throw new Error("单次输出 Token 上限必须为 64–8192");
  const id = roomId();
  const defaultModel = options.model ?? {
    provider: process.env.DEFAULT_LLM_PROVIDER ?? "openai",
    model: process.env.DEFAULT_LLM_MODEL ?? "gpt-4.1-mini",
  };
  const selectedRulePackage = options.rulePackage
    ? await resolveRulePackageForRoom(actorUserId, options.rulePackage)
    : null;
  const playerCount = selectedRulePackage?.playerCount ?? 12;
  if (options.llmCount < 0 || options.humanCount + options.llmCount !== playerCount) {
    throw new Error(`当前玩法要求人类与模型席位合计 ${playerCount} 席`);
  }
  const gameSeats = Array.from({ length: playerCount }, (_, index) => {
    const controller = controllerFor(index, options.humanCount, options.llmCount);
    return {
      id: index + 1,
      name: index === 0 ? options.hostName : controller === "human" ? `${index + 1}号玩家` : `${index + 1}号智能体`,
      controller,
      model: controller === "llm" ? defaultModel : undefined,
    };
  });
  const game = selectedRulePackage?.kind === "generic" ? createGenericGame({
    id,
    seed: createToken(),
    seats: gameSeats,
    config: selectedRulePackage.config,
  }) : createGame({
    id,
    seed: createToken(),
    seats: gameSeats,
    rules: selectedRulePackage?.kind === "werewolf" ? selectedRulePackage.rules : undefined,
    roles: selectedRulePackage?.kind === "werewolf" ? selectedRulePackage.roles : undefined,
  });
  game.seats[0].connected = true;
  const now = new Date().toISOString();
  const access = game.seats
    .filter((seat) => seat.controller === "human")
    .map((seat) => ({
      seatId: seat.id,
      userId: seat.id === 1 ? actorUserId : null,
      lastSeenAt: seat.id === 1 ? now : undefined,
      inviteTokenHash: null,
      seatTokenHash: null,
    }));
  const room: RoomRecord = {
    id,
    revision: 0,
    name: options.name,
    isPublic: options.isPublic,
    hostUserId: actorUserId,
    hostTokenHash: "",
    rulePackage: selectedRulePackage?.reference ?? {
      id: "builtin-classic-werewolf-12",
      version: 1,
      base: CLASSIC_RULE_PACK_ID,
      name: "经典预女猎白",
    },
    access,
    game,
    modelCredentials: [],
    modelRuns: [],
    modelBudget: {
      maxTurns: options.maxModelTurns ?? 300,
      maxTokens: options.maxModelTokens ?? 2_000_000,
      maxOutputTokensPerTurn: options.maxModelOutputTokens ?? 900,
      turnsStarted: 0,
      inputTokens: 0,
      outputTokens: 0,
      reservedTokens: 0,
      unreportedTokens: 0,
    },
    agentMemories: [],
    replayInitialGame: null,
    actionHistory: [],
    processedMutationIds: [],
    automationBlock: null,
    createdAt: now,
    updatedAt: now,
  };
  if (options.autoStart && allHumansConnected(room) && allModelsConfigured(room)) {
    room.replayInitialGame = structuredClone(room.game);
    room.game = startGame(room.game);
  }
  const job = prepareAutomation(room);
  await getRoomRepository().create(room, job);
  publishRoomRevision(room.id, room.revision);
  if (job) wakeAutomationWorker();
  return { roomId: id, started: room.game.status !== "lobby" };
}

export async function createAutomatedSeriesRoom(
  options: CreateAutomatedSeriesRoomOptions,
  actorUserId: string,
): Promise<CreatedRoom> {
  if (options.seats.length !== 12 || new Set(options.seats.map((seat) => seat.seatId)).size !== 12) {
    throw new Error("系列赛每局必须配置 12 个唯一席位");
  }
  const seatIds = options.seats.map((seat) => seat.seatId).toSorted((left, right) => left - right);
  if (seatIds.some((seatId, index) => seatId !== index + 1)) {
    throw new Error("系列赛席位编号必须恰好为 1–12");
  }
  if (new Set(options.seats.map((seat) => seat.entrantId)).size !== 12) {
    throw new Error("系列赛每局必须包含 12 名唯一智能体");
  }
  if (options.maxModelTurns < 10 || options.maxModelTurns > 2_000) throw new Error("模型回合预算必须为 10–2000");
  if (options.maxModelTokens < 10_000 || options.maxModelTokens > 50_000_000) throw new Error("Token 预算必须为 10000–50000000");
  const selectedRulePackage = options.rulePackage
    ? await resolveRulePackageForRoom(actorUserId, options.rulePackage)
    : null;
  if (selectedRulePackage && selectedRulePackage.playerCount !== 12) throw new Error("公平系列赛当前只支持 12 人玩法");
  if (selectedRulePackage?.kind === "generic") throw new Error("公平系列赛当前只支持狼人杀玩法");
  const normalizedSeats = options.seats.toSorted((left, right) => left.seatId - right.seatId).map((seat) => {
    const endpoint = validateProviderConfig(seat.provider, seat.baseUrl);
    const apiKey = seat.apiKey.trim();
    const model = seat.model.trim();
    if (apiKey.length < 8 || apiKey.length > 1_000 || /[\r\n]/.test(apiKey)) throw new Error("API Key 格式不正确");
    if (!model || model.length > 120 || /[\r\n]/.test(model)) throw new Error("模型名称格式不正确");
    return { ...seat, provider: endpoint.provider, baseUrl: endpoint.baseUrl, apiKey, model };
  });
  const id = options.roomId ?? roomId();
  if (!/^[A-Z0-9]{8}$/.test(id)) throw new Error("系列赛房间编号格式不正确");
  let game = createGame({
    id,
    seed: options.seed,
    seats: normalizedSeats.map((seat) => ({
      id: seat.seatId,
      name: seat.name,
      controller: "llm",
      model: { provider: seat.provider, model: seat.model, temperature: seat.temperature },
    })),
    roles: normalizedSeats.map((seat) => seat.role),
    rules: selectedRulePackage?.kind === "werewolf" ? selectedRulePackage.rules : undefined,
  });
  const replayInitialGame = structuredClone(game);
  game = startGame(game);
  const now = new Date().toISOString();
  const room: RoomRecord = {
    id,
    revision: 0,
    name: `${options.seriesName} · 第 ${options.round} 局`,
    isPublic: options.isPublic,
    hostUserId: actorUserId,
    hostTokenHash: "",
    rulePackage: selectedRulePackage?.reference ?? {
      id: "builtin-classic-werewolf-12",
      version: 1,
      base: CLASSIC_RULE_PACK_ID,
      name: "经典预女猎白",
    },
    series: { id: options.seriesId, round: options.round, format: options.format },
    access: [],
    game,
    modelCredentials: normalizedSeats.map((seat) => ({
      seatId: seat.seatId,
      provider: seat.provider,
      model: seat.model,
      temperature: seat.temperature,
      baseUrl: seat.baseUrl,
      strategy: seat.strategy?.trim() || undefined,
      apiKey: encryptApiKey(seat.apiKey, id, seat.seatId),
      updatedAt: now,
    })),
    modelRuns: [],
    modelBudget: {
      maxTurns: options.maxModelTurns,
      maxTokens: options.maxModelTokens,
      maxOutputTokensPerTurn: 900,
      turnsStarted: 0,
      inputTokens: 0,
      outputTokens: 0,
      reservedTokens: 0,
      unreportedTokens: 0,
    },
    agentMemories: [],
    replayInitialGame,
    actionHistory: [],
    processedMutationIds: [],
    automationBlock: null,
    createdAt: now,
    updatedAt: now,
  };
  const job = prepareAutomation(room);
  const repository = getRoomRepository();
  try {
    await repository.create(room, job);
  } catch (error) {
    const existing = await repository.get(id);
    if (
      existing?.hostUserId === actorUserId
      && existing.series?.id === options.seriesId
      && existing.series.round === options.round
      && existing.series.format === options.format
    ) {
      return { roomId: id, started: existing.game.status !== "lobby" };
    }
    throw error;
  }
  publishRoomRevision(room.id, room.revision);
  if (job) wakeAutomationWorker();
  return { roomId: id, started: true };
}

export async function joinRoom(id: string, actorUserId: string, inviteToken: string, playerName: string): Promise<{ seatId: number }> {
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  if (room.game.status !== "lobby") throw new Error("游戏已经开始");
  const existingAccess = room.access.find((item) => item.userId === actorUserId);
  if (existingAccess) {
    existingAccess.lastSeenAt = new Date().toISOString();
    const existingSeat = room.game.seats.find((item) => item.id === existingAccess.seatId)!;
    existingSeat.connected = true;
    await saveUpdated(room, room.revision);
    return { seatId: existingSeat.id };
  }
  const access = room.access.find((item) => tokenMatches(inviteToken, item.inviteTokenHash));
  if (!access) throw new Error("邀请已失效或不正确");
  access.inviteTokenHash = null;
  access.seatTokenHash = null;
  access.userId = actorUserId;
  access.lastSeenAt = new Date().toISOString();
  const seat = room.game.seats.find((item) => item.id === access.seatId)!;
  seat.name = playerName.trim().slice(0, 24) || `${seat.id}号玩家`;
  seat.connected = true;
  await saveUpdated(room, room.revision);
  return { seatId: seat.id };
}

export async function startRoom(id: string, actorUserId: string): Promise<void> {
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  if (!isHost(room, actorUserId)) throw new Error("无房主权限");
  if (!allHumansConnected(room)) throw new Error("仍有人类席位未入座");
  if (!allModelsConfigured(room)) throw new Error("仍有模型席位未配置 API");
  const revision = room.revision;
  room.replayInitialGame = structuredClone(room.game);
  room.actionHistory = [];
  room.game = startGame(room.game);
  await saveUpdated(room, revision);
}

export async function getRoomView(id: string, actorUserId?: string | null): Promise<RoomViewResponse> {
  const found = await getRoomRepository().get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  const seatId = seatIdForUser(room, actorUserId);
  const actorIsHost = isHost(room, actorUserId);
  if (!room.isPublic && !seatId && !actorIsHost) throw new Error("无房间访问权限");
  return {
    revision: room.revision,
    room: summarize(room),
    view: projectRoomForUser(room, seatId, actorIsHost && room.game.status === "ended"),
    viewerSeatId: seatId,
    viewerMode: actorIsHost ? "host" : seatId ? "player" : "spectator",
    isHost: actorIsHost,
    inviteAvailableSeatIds: actorIsHost
      ? room.access.filter((access) => !access.userId && room.game.seats.find((seat) => seat.id === access.seatId)?.controller === "human").map((access) => access.seatId)
      : [],
    modelReadySeatIds: room.modelCredentials.filter((credential) => credentialIsReady(credential)).map((credential) => credential.seatId),
    modelConfigurations: actorIsHost ? modelConfigurationViews(room) : [],
    platformModel: actorIsHost ? getPlatformModelPublicConfig() : null,
    automation: {
      pending: hasAutomatedRequest(room),
      deadlineAt: room.genericActionDeadline?.expiresAt ?? null,
      waitingForSeatIds: room.genericActionDeadline?.seatIds ?? [],
      blocked: actorIsHost
        ? room.automationBlock
        : room.automationBlock
          ? { seatId: room.automationBlock.seatId, message: "模型席位暂时无法继续", createdAt: room.automationBlock.createdAt }
          : null,
    },
    modelRuns: actorIsHost ? room.modelRuns.slice(-30) : [],
    modelBudget: actorIsHost ? room.modelBudget : null,
  };
}

export async function getRoomStreamCursor(id: string, actorUserId?: string | null): Promise<RoomStreamCursor> {
  const found = await getRoomRepository().get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  const seatId = seatIdForUser(room, actorUserId);
  const actorIsHost = isHost(room, actorUserId);
  if (!room.isPublic && !seatId && !actorIsHost) throw new Error("无房间访问权限");
  return {
    revision: room.revision,
    viewerMode: actorIsHost ? "host" : seatId ? "player" : "spectator",
  };
}

export async function submitRoomAction(
  id: string,
  actorUserId: string,
  action: GameAction,
  expectedVersion?: number,
  mutationId?: string,
): Promise<void> {
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  const seatId = seatIdForUser(room, actorUserId);
  if (!seatId) throw new Error("无席位权限");
  if (mutationId && room.processedMutationIds?.includes(mutationId)) return;
  if (expectedVersion !== undefined && room.game.version !== expectedVersion) throw new Error("GAME_VERSION_CONFLICT");
  if (action.seatId !== seatId) throw new Error("不能替其他席位行动");
  const revision = room.revision;
  applyRecordedAction(room, action);
  if (mutationId) room.processedMutationIds = [...(room.processedMutationIds ?? []), mutationId].slice(-200);
  await saveUpdated(room, revision);
}

export async function advanceRoom(id: string, actorUserId: string, force = false): Promise<void> {
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  if (!isHost(room, actorUserId)) throw new Error("无房主权限");
  if (room.automationBlock && !force) return;
  if (force) {
    room.automationBlock = null;
    await saveUpdated(room, room.revision);
    return;
  }
  const versionBefore = room.game.version;
  const job = prepareAutomation(room);
  if (room.game.version !== versionBefore) {
    room.revision += 1;
    room.updatedAt = new Date().toISOString();
    await repository.save(room, room.revision - 1, job, buildMatchArchive(room));
    publishRoomRevision(room.id, room.revision);
  } else if (job) {
    await repository.enqueue(job);
  }
  if (job) wakeAutomationWorker();
}

export async function configureModelSeat(
  id: string,
  actorUserId: string,
  seatId: number,
  options: ConfigureModelSeatOptions,
): Promise<void> {
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  if (!isHost(room, actorUserId)) throw new Error("无房主权限");
  if (room.game.status !== "lobby") throw new Error("开局后不能更换模型配置");
  const seat = room.game.seats.find((item) => item.id === seatId);
  if (!seat || seat.controller !== "llm") throw new Error("该席位不是模型玩家");
  const existing = credentialFor(room, seatId);
  const now = new Date().toISOString();
  const source = options.source ?? "user";
  let next: SeatModelCredential;
  if (source === "platform") {
    const platform = requirePlatformModelConfig();
    const requireVerified = process.env.PLATFORM_LLM_REQUIRE_VERIFIED_ACCOUNT !== "false" && process.env.NODE_ENV === "production";
    if (requireVerified) {
      const actor = await getAuthRepository().getUserById(actorUserId);
      if (!actor?.emailVerifiedAt) throw new Error("平台托管模型仅对已验证账号开放");
    }
    next = {
      seatId,
      source,
      provider: platform.provider,
      model: platform.model,
      temperature: options.temperature,
      baseUrl: platform.baseUrl,
      strategy: options.strategy?.trim() || undefined,
      updatedAt: now,
    };
  } else {
    if (!options.provider || !options.model) throw new Error("自带 API 必须填写提供商和模型名称");
    const endpoint = validateProviderConfig(options.provider, options.baseUrl);
    const key = options.apiKey?.trim();
    const reusableKey = existing?.source !== "platform" ? existing?.apiKey : undefined;
    if (!key && !reusableKey) throw new Error("首次配置自带 API 必须填写 API Key");
    if (key && (key.length < 8 || key.length > 1_000 || /[\r\n]/.test(key))) throw new Error("API Key 格式不正确");
    const model = options.model.trim();
    if (!model || model.length > 120 || /[\r\n]/.test(model)) throw new Error("模型名称格式不正确");
    next = {
      seatId,
      source,
      provider: endpoint.provider,
      model,
      temperature: options.temperature,
      baseUrl: endpoint.baseUrl,
      strategy: options.strategy?.trim() || undefined,
      apiKey: key ? encryptApiKey(key, room.id, seatId) : reusableKey,
      updatedAt: now,
    };
  }
  room.modelCredentials = [...room.modelCredentials.filter((item) => item.seatId !== seatId), next];
  seat.model = { provider: next.provider, model: next.model, temperature: next.temperature };
  if (room.automationBlock?.seatId === seatId) room.automationBlock = null;
  await saveUpdated(room, room.revision);
}

export async function clearModelSeat(id: string, actorUserId: string, seatId: number): Promise<void> {
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  if (!isHost(room, actorUserId)) throw new Error("无房主权限");
  if (room.game.status !== "lobby") throw new Error("开局后不能更换模型配置");
  const seat = room.game.seats.find((item) => item.id === seatId);
  if (!seat || seat.controller !== "llm") throw new Error("该席位不是模型玩家");
  room.modelCredentials = room.modelCredentials.filter((item) => item.seatId !== seatId);
  await saveUpdated(room, room.revision);
}

export async function rotateSeatInvite(id: string, actorUserId: string, seatId: number): Promise<{ inviteToken: string }> {
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  if (!isHost(room, actorUserId)) throw new Error("无房主权限");
  if (room.game.status !== "lobby") throw new Error("游戏已经开始");
  const access = room.access.find((item) => item.seatId === seatId);
  const seat = room.game.seats.find((item) => item.id === seatId);
  if (!access || seat?.controller !== "human") throw new Error("该席位不是人类玩家");
  if (access.userId) throw new Error("该席位已经有人入座");
  const inviteToken = createToken();
  access.inviteTokenHash = hashToken(inviteToken);
  await saveUpdated(room, room.revision);
  return { inviteToken };
}

export async function heartbeatRoom(id: string, actorUserId: string): Promise<{ seatId: number }> {
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  const access = room.access.find((item) => item.userId === actorUserId);
  if (!access) throw new Error("无席位权限");
  const now = new Date().toISOString();
  if (!access.lastSeenAt || Date.now() - new Date(access.lastSeenAt).getTime() >= 10_000) {
    access.lastSeenAt = now;
    const seat = room.game.seats.find((item) => item.id === access.seatId);
    if (seat) seat.connected = true;
    await saveUpdated(room, room.revision);
  }
  return { seatId: access.seatId };
}

export async function claimLegacyRoomAccess(
  id: string,
  actorUserId: string,
  legacyHostToken?: string,
  legacySeatToken?: string,
): Promise<{ claimedHost: boolean; claimedSeatId: number | null }> {
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  let changed = false;
  let claimedHost = isHost(room, actorUserId);
  let claimedSeatId = seatIdForUser(room, actorUserId);
  if (!claimedHost && legacyHostToken && tokenMatches(legacyHostToken, room.hostTokenHash)) {
    room.hostUserId = actorUserId;
    room.hostTokenHash = "";
    claimedHost = true;
    changed = true;
  }
  if (!claimedSeatId && legacySeatToken) {
    const access = room.access.find((item) => tokenMatches(legacySeatToken, item.seatTokenHash));
    if (access) {
      access.userId = actorUserId;
      access.seatTokenHash = null;
      access.lastSeenAt = new Date().toISOString();
      claimedSeatId = access.seatId;
      changed = true;
    }
  }
  if (!claimedHost && !claimedSeatId) throw new Error("旧版房间凭据无效");
  if (changed) await saveUpdated(room, room.revision);
  return { claimedHost, claimedSeatId };
}

export async function listPublicRooms(): Promise<RoomSummary[]> {
  const rooms = await getRoomRepository().listPublic(12);
  return rooms.map(summarize);
}

export async function deleteRoom(id: string, actorUserId: string): Promise<void> {
  const repository = getRoomRepository();
  const room = await repository.get(id);
  if (!room) throw new Error("房间不存在");
  if (!isHost(normalizeRoom(room), actorUserId)) throw new Error("无房主权限");
  await repository.delete(id);
  publishRoomDeleted(id);
}

export async function updateModelBudget(
  id: string,
  actorUserId: string,
  maxTurns: number,
  maxTokens: number,
  maxOutputTokensPerTurn = 900,
): Promise<void> {
  if (!Number.isInteger(maxTurns) || maxTurns < 10 || maxTurns > 2_000) throw new Error("模型回合预算必须为 10–2000");
  if (!Number.isInteger(maxTokens) || maxTokens < 10_000 || maxTokens > 50_000_000) throw new Error("Token 预算必须为 10000–50000000");
  if (!Number.isInteger(maxOutputTokensPerTurn) || maxOutputTokensPerTurn < 64 || maxOutputTokensPerTurn > 8_192) throw new Error("单次输出 Token 上限必须为 64–8192");
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  if (!isHost(room, actorUserId)) throw new Error("无房主权限");
  room.modelBudget.maxTurns = maxTurns;
  room.modelBudget.maxTokens = maxTokens;
  room.modelBudget.maxOutputTokensPerTurn = maxOutputTokensPerTurn;
  const consumedTokens = chargedModelTokens(room);
  if (room.automationBlock?.message && ["房间模型调用预算已耗尽", "房间 Token 硬上限不足以安全发起下一次调用"].includes(room.automationBlock.message)
    && room.modelBudget.turnsStarted < maxTurns
    && consumedTokens < maxTokens) {
    room.automationBlock = null;
  }
  await saveUpdated(room, room.revision);
}

export async function getRoomReplay(
  id: string,
  actorUserId?: string | null,
): Promise<RoomReplayResponse> {
  const found = await getRoomRepository().get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  if (room.game.status !== "ended") throw new Error("游戏尚未结束");
  const seatId = seatIdForUser(room, actorUserId);
  const actorIsHost = isHost(room, actorUserId);
  if (!room.isPublic && !seatId && !actorIsHost) throw new Error("无复盘权限");
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    room: summarize(room),
    seed: room.game.seed,
    view: projectRoomForUser(room, seatId, actorIsHost),
    replayVerified: replayMatches(room),
    actionCount: room.actionHistory.length,
    actions: actorIsHost ? structuredClone(room.actionHistory) : undefined,
  };
}

function encodeHistoryCursor(cursor: { endedAt: string; id: string } | null): string | null {
  return cursor ? Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url") : null;
}

function decodeHistoryCursor(value?: string): { endedAt: string; id: string } | undefined {
  if (!value) return undefined;
  if (value.length > 300) throw new Error("历史游标不合法");
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as { endedAt?: unknown; id?: unknown };
    if (typeof parsed.endedAt !== "string" || !Number.isFinite(Date.parse(parsed.endedAt))
      || typeof parsed.id !== "string" || !/^[A-Z0-9]{6,12}$/.test(parsed.id)) throw new Error();
    return { endedAt: parsed.endedAt, id: parsed.id };
  } catch {
    throw new Error("历史游标不合法");
  }
}

function matchSummary(archive: MatchArchive, actorUserId?: string | null): MatchSummaryResponse {
  const mySeatIds = new Set(archive.participants.filter((participant) => participant.userId === actorUserId).map((participant) => participant.seatId));
  return {
    id: archive.id,
    name: archive.name,
    isPublic: archive.isPublic,
    createdAt: archive.createdAt,
    endedAt: archive.endedAt,
    winner: archive.winner,
    winningReason: archive.winningReason,
    gameKind: archive.gameKind,
    winningSeatIds: archive.winningSeatIds ? [...archive.winningSeatIds] : undefined,
    generic: archive.generic ? structuredClone(archive.generic) : undefined,
    day: matchDisplayDay(archive),
    replayVerified: archive.replayVerified,
    actionCount: archive.actionCount,
    seats: structuredClone(archive.seats),
    myResults: archive.seats.filter((seat) => mySeatIds.has(seat.seatId)).map((seat) => ({ seatId: seat.seatId, result: seat.result })),
  };
}

export async function listMatchHistory(options: {
  scope: "public" | "mine";
  actorUserId?: string | null;
  cursor?: string;
  limit: number;
}): Promise<{ matches: MatchSummaryResponse[]; nextCursor: string | null }> {
  if (options.scope === "mine" && !options.actorUserId) throw new Error("未登录或会话已过期");
  const page = await getRoomRepository().listMatchArchives({
    limit: options.limit,
    publicOnly: options.scope === "public",
    userId: options.scope === "mine" ? options.actorUserId! : undefined,
    before: decodeHistoryCursor(options.cursor),
  });
  return {
    matches: page.archives.map((archive) => matchSummary(archive, options.actorUserId)),
    nextCursor: encodeHistoryCursor(page.nextCursor),
  };
}

export async function getMatchReplay(id: string, actorUserId?: string | null): Promise<MatchReplayResponse> {
  const archive = await getRoomRepository().getMatchArchive(id);
  if (!archive) throw new Error("复盘不存在");
  const canAccess = archive.isPublic || archive.hostUserId === actorUserId
    || archive.participants.some((participant) => participant.userId === actorUserId);
  if (!canAccess) throw new Error("无复盘权限");
  return structuredClone({
    schemaVersion: archive.schemaVersion,
    id: archive.id,
    name: archive.name,
    isPublic: archive.isPublic,
    createdAt: archive.createdAt,
    endedAt: archive.endedAt,
    winner: archive.winner,
    winningReason: archive.winningReason,
    gameKind: archive.gameKind,
    winningSeatIds: archive.winningSeatIds,
    generic: archive.generic,
    day: matchDisplayDay(archive),
    seed: archive.seed,
    replayVerified: archive.replayVerified,
    actionCount: archive.actionCount,
    rules: archive.rules,
    seats: archive.seats,
    publicEvents: archive.publicEvents,
  });
}

export async function listModelProfiles(limit = 50): Promise<ModelProfileStats[]> {
  return getRoomRepository().listModelProfiles(limit);
}

export async function getModelProfile(profileId: string): Promise<ModelProfileDetail> {
  const profile = await getRoomRepository().getModelProfile(profileId);
  if (!profile) throw new Error("模型档案不存在");
  return profile;
}
