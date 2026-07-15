import "server-only";
import {
  applyAction,
  chooseBotAction,
  createGame,
  getActionRequests,
  projectGame,
  startGame,
  replayGame,
  type ControllerType,
  type GameAction,
  type ModelProfile,
} from "@ai-arena/game-core";
import { createModelGateway } from "@ai-arena/model-gateway";
import { decryptApiKey, encryptApiKey } from "../model-credentials";
import { validateProviderConfig } from "../model-config";
import { getRoomRepository } from "./repository";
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
  SeatModelCredential,
} from "./types";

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
  return createToken().slice(0, 8).toUpperCase();
}

function summarize(room: RoomRecord): RoomSummary {
  const humanSeats = room.game.seats.filter((seat) => seat.controller === "human");
  return {
    id: room.id,
    name: room.name,
    status: room.game.status,
    day: room.game.day,
    occupiedHumans: humanSeats.filter((seat) => seat.connected).length,
    totalHumans: humanSeats.length,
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
  return room;
}

function applyRecordedAction(room: RoomRecord, action: GameAction): void {
  room.game = applyAction(room.game, action);
  room.actionHistory.push(structuredClone(action));
}

function memoryFor(room: RoomRecord, seatId: number): string | undefined {
  return room.agentMemories.find((memory) => memory.seatId === seatId)?.summary;
}

function allHumansConnected(room: RoomRecord): boolean {
  return room.game.seats.every((seat) => seat.controller !== "human" || seat.connected);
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
  await getRoomRepository().save(room, previousRevision, job);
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
    await repository.failJob(job.id, workerId, message);
    return;
  }
  room.modelBudget.turnsStarted += 1;
  room.revision = revision + 1;
  room.updatedAt = new Date().toISOString();
  await repository.save(room, revision);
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

export async function createRoom(options: CreateRoomOptions): Promise<CreatedRoom> {
  if (options.humanCount < 1 || options.humanCount > 12) throw new Error("人类席位数必须为 1–12");
  if (options.llmCount < 0 || options.humanCount + options.llmCount !== 12) throw new Error("API 模式下人类与模型席位必须合计 12 席");
  if (options.maxModelTurns !== undefined && (options.maxModelTurns < 10 || options.maxModelTurns > 2_000)) throw new Error("模型回合预算必须为 10–2000");
  if (options.maxModelTokens !== undefined && (options.maxModelTokens < 10_000 || options.maxModelTokens > 50_000_000)) throw new Error("Token 预算必须为 10000–50000000");
  const id = roomId();
  const hostToken = createToken();
  const hostSeatToken = createToken();
  const defaultModel = options.model ?? {
    provider: process.env.DEFAULT_LLM_PROVIDER ?? "openai",
    model: process.env.DEFAULT_LLM_MODEL ?? "gpt-4.1-mini",
  };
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
  });
  game.seats[0].connected = true;
  const invites: CreatedRoom["invites"] = [];
  const access = game.seats
    .filter((seat) => seat.controller === "human")
    .map((seat) => {
      if (seat.id === 1) return { seatId: 1, inviteTokenHash: null, seatTokenHash: hashToken(hostSeatToken) };
      const inviteToken = createToken();
      invites.push({ seatId: seat.id, inviteToken });
      return { seatId: seat.id, inviteTokenHash: hashToken(inviteToken), seatTokenHash: null };
    });
  const now = new Date().toISOString();
  const room: RoomRecord = {
    id,
    revision: 0,
    name: options.name,
    isPublic: options.isPublic,
    hostTokenHash: hashToken(hostToken),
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
  if (job) wakeAutomationWorker();
  return { roomId: id, hostToken, seatToken: hostSeatToken, invites, started: room.game.status !== "lobby" };
}

export async function joinRoom(id: string, inviteToken: string, playerName: string): Promise<{ seatToken: string; seatId: number }> {
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  if (room.game.status !== "lobby") throw new Error("游戏已经开始");
  const access = room.access.find((item) => tokenMatches(inviteToken, item.inviteTokenHash));
  if (!access) throw new Error("邀请已失效或不正确");
  const token = createToken();
  access.inviteTokenHash = null;
  access.seatTokenHash = hashToken(token);
  const seat = room.game.seats.find((item) => item.id === access.seatId)!;
  seat.name = playerName.trim().slice(0, 24) || `${seat.id}号玩家`;
  seat.connected = true;
  await saveUpdated(room, room.revision);
  return { seatToken: token, seatId: seat.id };
}

export async function startRoom(id: string, hostToken: string): Promise<void> {
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  if (!tokenMatches(hostToken, room.hostTokenHash)) throw new Error("无房主权限");
  if (!allHumansConnected(room)) throw new Error("仍有人类席位未入座");
  if (!allModelsConfigured(room)) throw new Error("仍有模型席位未配置 API");
  const revision = room.revision;
  room.replayInitialGame = structuredClone(room.game);
  room.actionHistory = [];
  room.game = startGame(room.game);
  await saveUpdated(room, revision);
}

function seatIdForToken(room: RoomRecord, seatToken?: string | null): number | null {
  return room.access.find((item) => tokenMatches(seatToken, item.seatTokenHash))?.seatId ?? null;
}

export async function getRoomView(id: string, seatToken?: string | null, hostToken?: string | null): Promise<RoomViewResponse> {
  const found = await getRoomRepository().get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  const seatId = seatIdForToken(room, seatToken);
  const isHost = tokenMatches(hostToken, room.hostTokenHash);
  return {
    room: summarize(room),
    view: projectGame(room.game, seatId, isHost && room.game.status === "ended"),
    viewerSeatId: seatId,
    isHost,
    modelConfigurations: isHost ? modelConfigurationViews(room) : [],
    automation: {
      pending: hasAutomatedRequest(room),
      blocked: isHost
        ? room.automationBlock
        : room.automationBlock
          ? { seatId: room.automationBlock.seatId, message: "模型席位暂时无法继续", createdAt: room.automationBlock.createdAt }
          : null,
    },
    modelRuns: isHost ? room.modelRuns.slice(-30) : [],
    modelBudget: isHost ? room.modelBudget : null,
  };
}

export async function submitRoomAction(
  id: string,
  seatToken: string,
  action: GameAction,
  expectedVersion?: number,
): Promise<void> {
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  const seatId = seatIdForToken(room, seatToken);
  if (!seatId) throw new Error("无席位权限");
  if (expectedVersion !== undefined && room.game.version !== expectedVersion) throw new Error("GAME_VERSION_CONFLICT");
  if (action.seatId !== seatId) throw new Error("不能替其他席位行动");
  const revision = room.revision;
  applyRecordedAction(room, action);
  await saveUpdated(room, revision);
}

export async function advanceRoom(id: string, hostToken: string, force = false): Promise<void> {
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  if (!tokenMatches(hostToken, room.hostTokenHash)) throw new Error("无房主权限");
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
    await repository.save(room, room.revision - 1, job);
  } else if (job) {
    await repository.enqueue(job);
  }
  if (job) wakeAutomationWorker();
}

export async function configureModelSeat(
  id: string,
  hostToken: string,
  seatId: number,
  options: ConfigureModelSeatOptions,
): Promise<void> {
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  if (!tokenMatches(hostToken, room.hostTokenHash)) throw new Error("无房主权限");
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

export async function clearModelSeat(id: string, hostToken: string, seatId: number): Promise<void> {
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  if (!tokenMatches(hostToken, room.hostTokenHash)) throw new Error("无房主权限");
  if (room.game.status !== "lobby") throw new Error("开局后不能更换模型配置");
  const seat = room.game.seats.find((item) => item.id === seatId);
  if (!seat || seat.controller !== "llm") throw new Error("该席位不是模型玩家");
  room.modelCredentials = room.modelCredentials.filter((item) => item.seatId !== seatId);
  await saveUpdated(room, room.revision);
}

export async function listPublicRooms(): Promise<RoomSummary[]> {
  const rooms = await getRoomRepository().listPublic(12);
  return rooms.map(summarize);
}

export async function deleteRoom(id: string, hostToken: string): Promise<void> {
  const repository = getRoomRepository();
  const room = await repository.get(id);
  if (!room) throw new Error("房间不存在");
  if (!tokenMatches(hostToken, room.hostTokenHash)) throw new Error("无房主权限");
  await repository.delete(id);
}

export async function updateModelBudget(
  id: string,
  hostToken: string,
  maxTurns: number,
  maxTokens: number,
): Promise<void> {
  if (!Number.isInteger(maxTurns) || maxTurns < 10 || maxTurns > 2_000) throw new Error("模型回合预算必须为 10–2000");
  if (!Number.isInteger(maxTokens) || maxTokens < 10_000 || maxTokens > 50_000_000) throw new Error("Token 预算必须为 10000–50000000");
  const repository = getRoomRepository();
  const found = await repository.get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  if (!tokenMatches(hostToken, room.hostTokenHash)) throw new Error("无房主权限");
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

function replayMatches(room: RoomRecord): boolean {
  if (!room.replayInitialGame) return false;
  try {
    const replayed = replayGame(room.replayInitialGame, room.actionHistory);
    return replayed.version === room.game.version
      && replayed.phase === room.game.phase
      && replayed.status === room.game.status
      && replayed.winner === room.game.winner
      && replayed.seats.every((seat, index) => seat.alive === room.game.seats[index]?.alive && seat.role === room.game.seats[index]?.role);
  } catch {
    return false;
  }
}

export async function getRoomReplay(
  id: string,
  seatToken?: string | null,
  hostToken?: string | null,
): Promise<RoomReplayResponse> {
  const found = await getRoomRepository().get(id);
  const room = found ? normalizeRoom(found) : null;
  if (!room) throw new Error("房间不存在");
  if (room.game.status !== "ended") throw new Error("游戏尚未结束");
  const seatId = seatIdForToken(room, seatToken);
  const isHost = tokenMatches(hostToken, room.hostTokenHash);
  if (!room.isPublic && !seatId && !isHost) throw new Error("无复盘权限");
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    room: summarize(room),
    seed: room.game.seed,
    view: projectGame(room.game, seatId, isHost),
    replayVerified: replayMatches(room),
    actionCount: room.actionHistory.length,
    actions: isHost ? structuredClone(room.actionHistory) : undefined,
  };
}
