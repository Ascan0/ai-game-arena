import "server-only";
import {
  applyAction,
  chooseBotAction,
  createGame,
  getActionRequests,
  projectGame,
  startGame,
  type ControllerType,
  type GameAction,
  type ModelProfile,
} from "@ai-arena/game-core";
import { createModelGateway } from "@ai-arena/model-gateway";
import { getRoomRepository } from "./repository";
import { createToken, hashToken, tokenMatches } from "./tokens";
import type { CreatedRoom, RoomRecord, RoomSummary, RoomViewResponse } from "./types";

export interface CreateRoomOptions {
  name: string;
  hostName: string;
  humanCount: number;
  llmCount: number;
  isPublic: boolean;
  autoStart?: boolean;
  seed?: string;
  model?: ModelProfile;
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

function allHumansConnected(room: RoomRecord): boolean {
  return room.game.seats.every((seat) => seat.controller !== "human" || seat.connected);
}

async function saveUpdated(room: RoomRecord, previousRevision: number): Promise<void> {
  room.revision = previousRevision + 1;
  room.updatedAt = new Date().toISOString();
  await getRoomRepository().save(room, previousRevision);
}

async function automate(room: RoomRecord, maxActions = 600): Promise<void> {
  const gateway = createModelGateway();
  for (let step = 0; step < maxActions && room.game.status === "playing"; step += 1) {
    const request = getActionRequests(room.game).find((item) => {
      const controller = room.game.seats.find((seat) => seat.id === item.seatId)?.controller;
      return controller === "bot" || controller === "llm";
    });
    if (!request) return;
    const seat = room.game.seats.find((item) => item.id === request.seatId)!;
    let action: GameAction;
    if (seat.controller === "llm" && seat.model && gateway.isConfigured(seat.model)) {
      try {
        const result = await gateway.completeTurn({
          view: projectGame(room.game, seat.id),
          request,
          profile: seat.model,
          seatName: seat.name,
        });
        action = result.action;
        room.modelRuns.push({
          seatId: seat.id,
          provider: result.provider,
          model: result.model,
          latencyMs: result.latencyMs,
          fallback: false,
        });
      } catch (error) {
        action = chooseBotAction(room.game, request);
        room.modelRuns.push({
          seatId: seat.id,
          provider: seat.model.provider,
          model: seat.model.model,
          latencyMs: 0,
          fallback: true,
          error: error instanceof Error ? error.message.slice(0, 180) : "模型调用失败",
        });
      }
    } else {
      action = chooseBotAction(room.game, request);
      if (seat.controller === "llm") {
        room.modelRuns.push({
          seatId: seat.id,
          provider: seat.model?.provider ?? "unconfigured",
          model: seat.model?.model ?? "rule-bot-fallback",
          latencyMs: 0,
          fallback: true,
          error: "未配置对应 API Key，已由本地规则 Bot 接管",
        });
      }
    }
    room.game = applyAction(room.game, action);
  }
  if (room.game.status === "playing") throw new Error("自动推进超过安全上限");
}

export async function createRoom(options: CreateRoomOptions): Promise<CreatedRoom> {
  if (options.humanCount < 1 || options.humanCount > 12) throw new Error("人类席位数必须为 1–12");
  if (options.llmCount < 0 || options.humanCount + options.llmCount > 12) throw new Error("模型席位数不合法");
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
    modelRuns: [],
    createdAt: now,
    updatedAt: now,
  };
  if (options.autoStart && allHumansConnected(room)) {
    room.game = startGame(room.game);
    await automate(room);
  }
  await getRoomRepository().create(room);
  return { roomId: id, hostToken, seatToken: hostSeatToken, invites, started: room.game.status !== "lobby" };
}

export async function joinRoom(id: string, inviteToken: string, playerName: string): Promise<{ seatToken: string; seatId: number }> {
  const repository = getRoomRepository();
  const room = await repository.get(id);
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
  const room = await repository.get(id);
  if (!room) throw new Error("房间不存在");
  if (!tokenMatches(hostToken, room.hostTokenHash)) throw new Error("无房主权限");
  if (!allHumansConnected(room)) throw new Error("仍有人类席位未入座");
  const revision = room.revision;
  room.game = startGame(room.game);
  await automate(room);
  await saveUpdated(room, revision);
}

function seatIdForToken(room: RoomRecord, seatToken?: string | null): number | null {
  return room.access.find((item) => tokenMatches(seatToken, item.seatTokenHash))?.seatId ?? null;
}

export async function getRoomView(id: string, seatToken?: string | null, hostToken?: string | null): Promise<RoomViewResponse> {
  const room = await getRoomRepository().get(id);
  if (!room) throw new Error("房间不存在");
  const seatId = seatIdForToken(room, seatToken);
  const isHost = tokenMatches(hostToken, room.hostTokenHash);
  return {
    room: summarize(room),
    view: projectGame(room.game, seatId, isHost && room.game.status === "ended"),
    viewerSeatId: seatId,
    isHost,
    modelRuns: isHost ? room.modelRuns.slice(-30) : [],
  };
}

export async function submitRoomAction(
  id: string,
  seatToken: string,
  action: GameAction,
  expectedVersion?: number,
): Promise<void> {
  const repository = getRoomRepository();
  const room = await repository.get(id);
  if (!room) throw new Error("房间不存在");
  const seatId = seatIdForToken(room, seatToken);
  if (!seatId) throw new Error("无席位权限");
  if (expectedVersion !== undefined && room.game.version !== expectedVersion) throw new Error("GAME_VERSION_CONFLICT");
  if (action.seatId !== seatId) throw new Error("不能替其他席位行动");
  const revision = room.revision;
  room.game = applyAction(room.game, action);
  await automate(room);
  await saveUpdated(room, revision);
}

export async function advanceRoom(id: string, hostToken: string): Promise<void> {
  const repository = getRoomRepository();
  const room = await repository.get(id);
  if (!room) throw new Error("房间不存在");
  if (!tokenMatches(hostToken, room.hostTokenHash)) throw new Error("无房主权限");
  const revision = room.revision;
  await automate(room);
  await saveUpdated(room, revision);
}

export async function listPublicRooms(): Promise<RoomSummary[]> {
  const rooms = await getRoomRepository().listPublic(12);
  return rooms.map(summarize);
}
