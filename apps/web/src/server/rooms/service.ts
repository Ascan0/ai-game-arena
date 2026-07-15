import "server-only";
import {
  applyAction,
  chooseBotAction,
  createGame,
  getActionRequests,
  projectGame,
  startGame,
  CLASSIC_RULE_PACK_ID,
  type ControllerType,
  type GameAction,
  type ModelProfile,
} from "@ai-arena/game-core";
import { createModelGateway } from "@ai-arena/model-gateway";
import { decryptApiKey, encryptApiKey } from "../model-credentials";
import { validateProviderConfig } from "../model-config";
import { getRoomRepository } from "./repository";
import { buildMatchArchive, replayMatches } from "./archive";
import { createToken, hashToken, tokenMatches } from "./tokens";
import type {
  AutomationJob,
  CreatedRoom,
  ModelSeatConfiguration,
  NewAutomationJob,
  RoomRecord,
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

export interface CreateRoomOptions {
  name: string;
  hostName: string;
  humanCount: number;
  llmCount: number;
  isPublic: boolean;
  autoStart?: boolean;
  seed?: string;
  model?: ModelProfile;
  maxModelTurns?: number;
  maxModelTokens?: number;
  rulePackage?: { id: string; version: number };
}

export interface ConfigureModelSeatOptions {
  provider: string;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  temperature: number;
  strategy?: string;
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
    day: room.game.day,
    occupiedHumans: humanSeats.filter((seat) => isSeatPresent(room, seat.id)).length,
    totalHumans: humanSeats.length,
    rulePackage: room.rulePackage ? structuredClone(room.rulePackage) : undefined,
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
  room.modelRuns ??= [];
  room.automationBlock ??= null;
  room.modelBudget ??= {
    maxTurns: 300,
    maxTokens: 2_000_000,
    turnsStarted: room.modelRuns.length,
    inputTokens: room.modelRuns.reduce((sum, run) => sum + (run.inputTokens ?? 0), 0),
    outputTokens: room.modelRuns.reduce((sum, run) => sum + (run.outputTokens ?? 0), 0),
  };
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
  if (room.game.status !== "playing") return null;
  for (let step = 0; step < 200; step += 1) {
    const request = getActionRequests(room.game).find((item) => {
      const controller = room.game.seats.find((seat) => seat.id === item.seatId)?.controller;
      return controller === "bot" || controller === "llm";
    });
    if (!request) return null;
    const seat = room.game.seats.find((item) => item.id === request.seatId)!;
    if (seat.controller === "bot") {
      applyRecordedAction(room, chooseBotAction(room.game, request));
      continue;
    }
    if (!seat.model || !credentialFor(room, seat.id)) {
      room.automationBlock = {
        seatId: seat.id,
        message: "该模型席位尚未配置 API",
        createdAt: new Date().toISOString(),
      };
      return null;
    }
    return {
      id: `${room.id}:${room.game.version}:${seat.id}`,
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

function modelConfigurationViews(room: RoomRecord): ModelSeatConfiguration[] {
  return room.game.seats
    .filter((seat) => seat.controller === "llm")
    .map((seat) => {
      const credential = credentialFor(room, seat.id);
      return {
        seatId: seat.id,
        provider: credential?.provider ?? seat.model?.provider ?? "openai",
        model: credential?.model ?? seat.model?.model ?? "gpt-4.1-mini",
        temperature: credential?.temperature ?? seat.model?.temperature ?? 0.7,
        baseUrl: credential?.baseUrl,
        strategy: credential?.strategy,
        configured: Boolean(credential),
        updatedAt: credential?.updatedAt,
      };
    });
}

function allModelsConfigured(room: RoomRecord): boolean {
  return room.game.seats.every((seat) => seat.controller !== "llm" || Boolean(credentialFor(room, seat.id)));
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

export async function processAutomationJob(job: AutomationJob, workerId: string): Promise<void> {
  const repository = getRoomRepository();
  const found = await repository.get(job.roomId);
  const room = found ? normalizeRoom(found) : null;
  if (!room || room.game.status !== "playing" || room.game.version !== job.expectedGameVersion) {
    await repository.completeJob(job.id, workerId);
    return;
  }
  const request = getActionRequests(room.game).find((item) => item.seatId === job.seatId);
  const seat = room.game.seats.find((item) => item.id === job.seatId);
  const credential = credentialFor(room, job.seatId);
  if (!request || seat?.controller !== "llm" || !seat.model || !credential) {
    await repository.completeJob(job.id, workerId);
    return;
  }
  let revision = room.revision;
  const consumedTokens = room.modelBudget.inputTokens + room.modelBudget.outputTokens;
  if (room.modelBudget.turnsStarted >= room.modelBudget.maxTurns || consumedTokens >= room.modelBudget.maxTokens) {
    const message = "房间模型调用预算已耗尽";
    room.automationBlock = { seatId: seat.id, message, createdAt: new Date().toISOString() };
    room.revision = revision + 1;
    room.updatedAt = new Date().toISOString();
    await repository.save(room, revision);
    publishRoomRevision(room.id, room.revision);
    await repository.failJob(job.id, workerId, message);
    return;
  }
  room.modelBudget.turnsStarted += 1;
  room.revision = revision + 1;
  room.updatedAt = new Date().toISOString();
  await repository.save(room, revision);
  publishRoomRevision(room.id, room.revision);
  revision = room.revision;
  try {
    const result = await createModelGateway().completeTurn({
      view: projectGame(room.game, seat.id),
      request,
      profile: seat.model,
      credentials: {
        apiKey: decryptApiKey(credential.apiKey, room.id, seat.id),
        baseUrl: credential.baseUrl,
      },
      strategy: credential.strategy,
      memory: memoryFor(room, seat.id),
      seatName: seat.name,
    });
    applyRecordedAction(room, result.action);
    if (result.memory) {
      room.agentMemories = [
        ...room.agentMemories.filter((memory) => memory.seatId !== seat.id),
        {
          seatId: seat.id,
          summary: result.memory,
          sourceGameVersion: room.game.version,
          updatedAt: new Date().toISOString(),
        },
      ];
    }
    room.automationBlock = null;
    room.modelRuns.push({
      seatId: seat.id,
      provider: result.provider,
      model: result.model,
      latencyMs: result.latencyMs,
      inputTokens: result.usage?.inputTokens,
      outputTokens: result.usage?.outputTokens,
      status: "success",
      createdAt: new Date().toISOString(),
    });
    room.modelBudget.inputTokens += result.usage?.inputTokens ?? 0;
    room.modelBudget.outputTokens += result.usage?.outputTokens ?? 0;
    await saveUpdated(room, revision);
    await repository.completeJob(job.id, workerId);
  } catch (error) {
    if (error instanceof Error && (error.message === "ROOM_VERSION_CONFLICT" || error.message === "GAME_VERSION_CONFLICT")) {
      await repository.completeJob(job.id, workerId);
      return;
    }
    const message = safeModelError(error);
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
        await repository.completeJob(job.id, workerId);
        return;
      }
      throw saveError;
    }
  }
}

export async function createRoom(options: CreateRoomOptions, actorUserId: string): Promise<CreatedRoom> {
  if (options.humanCount < 1 || options.humanCount > 12) throw new Error("人类席位数必须为 1–12");
  if (options.llmCount < 0 || options.humanCount + options.llmCount !== 12) throw new Error("API 模式下人类与模型席位必须合计 12 席");
  if (options.maxModelTurns !== undefined && (options.maxModelTurns < 10 || options.maxModelTurns > 2_000)) throw new Error("模型回合预算必须为 10–2000");
  if (options.maxModelTokens !== undefined && (options.maxModelTokens < 10_000 || options.maxModelTokens > 50_000_000)) throw new Error("Token 预算必须为 10000–50000000");
  const id = roomId();
  const defaultModel = options.model ?? {
    provider: process.env.DEFAULT_LLM_PROVIDER ?? "openai",
    model: process.env.DEFAULT_LLM_MODEL ?? "gpt-4.1-mini",
  };
  const selectedRulePackage = options.rulePackage
    ? await resolveRulePackageForRoom(actorUserId, options.rulePackage)
    : null;
  const game = createGame({
    id,
    seed: options.seed,
    seats: Array.from({ length: 12 }, (_, index) => {
      const controller = controllerFor(index, options.humanCount, options.llmCount);
      return {
        id: index + 1,
        name: index === 0 ? options.hostName : controller === "human" ? `${index + 1}号玩家` : `${index + 1}号智能体`,
        controller,
        model: controller === "llm" ? defaultModel : undefined,
      };
    }),
    rules: selectedRulePackage?.rules,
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
      turnsStarted: 0,
      inputTokens: 0,
      outputTokens: 0,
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
    modelReadySeatIds: room.modelCredentials.map((credential) => credential.seatId),
    modelConfigurations: actorIsHost ? modelConfigurationViews(room) : [],
    automation: {
      pending: hasAutomatedRequest(room),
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
  const endpoint = validateProviderConfig(options.provider, options.baseUrl);
  const existing = credentialFor(room, seatId);
  const key = options.apiKey?.trim();
  if (!key && !existing) throw new Error("首次配置必须填写 API Key");
  if (key && (key.length < 8 || key.length > 1_000 || /[\r\n]/.test(key))) throw new Error("API Key 格式不正确");
  const model = options.model.trim();
  if (!model || model.length > 120 || /[\r\n]/.test(model)) throw new Error("模型名称格式不正确");
  const now = new Date().toISOString();
  const next: SeatModelCredential = {
    seatId,
    provider: endpoint.provider,
    model,
    temperature: options.temperature,
    baseUrl: endpoint.baseUrl,
    strategy: options.strategy?.trim() || undefined,
    apiKey: key ? encryptApiKey(key, room.id, seatId) : existing!.apiKey,
    updatedAt: now,
  };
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
): Promise<void> {
  if (!Number.isInteger(maxTurns) || maxTurns < 10 || maxTurns > 2_000) throw new Error("模型回合预算必须为 10–2000");
  if (!Number.isInteger(maxTokens) || maxTokens < 10_000 || maxTokens > 50_000_000) throw new Error("Token 预算必须为 10000–50000000");
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  if (!isHost(room, actorUserId)) throw new Error("无房主权限");
  room.modelBudget.maxTurns = maxTurns;
  room.modelBudget.maxTokens = maxTokens;
  const consumedTokens = room.modelBudget.inputTokens + room.modelBudget.outputTokens;
  if (room.automationBlock?.message === "房间模型调用预算已耗尽"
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
    day: archive.day,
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
    day: archive.day,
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
