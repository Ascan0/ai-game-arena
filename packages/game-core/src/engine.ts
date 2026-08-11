import { deterministicPick, seededShuffle } from "./random";
import { applyGenericAction, getGenericActionRequests, startGenericGame } from "./generic-engine";
import type {
  ActionRequest,
  CreateGameInput,
  DeathCause,
  DeathRecord,
  GameAction,
  GameEvent,
  GamePhase,
  GameRules,
  GameState,
  ResolutionTask,
  Role,
  Seat,
  Winner,
} from "./types";

const DEFAULT_RULES: GameRules = {
  maxDays: 10,
  witchSelfSave: "first-night",
  wolfTieMeansNoKill: true,
  exileTieMeansNoExile: true,
  allowWolfSelfDestruct: true,
};

const ROLE_DECK: Role[] = [
  "wolf",
  "wolf",
  "wolf",
  "wolf",
  "villager",
  "villager",
  "villager",
  "villager",
  "seer",
  "witch",
  "hunter",
  "fool",
];

function cloneState(state: GameState): GameState {
  return structuredClone(state);
}

function nowForSequence(sequence: number): string {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString();
}

function addEvent(
  state: GameState,
  event: Omit<GameEvent, "id" | "sequence" | "day" | "phase" | "createdAt">,
): void {
  const sequence = state.events.length + 1;
  state.events.push({
    ...event,
    id: `${state.id}-${sequence}`,
    sequence,
    day: state.day,
    phase: state.phase,
    createdAt: nowForSequence(sequence),
  });
}

function living(state: GameState): Seat[] {
  return state.seats.filter((seat) => seat.alive);
}

function seatById(state: GameState, seatId: number): Seat {
  const seat = state.seats.find((item) => item.id === seatId);
  if (!seat) throw new Error(`席位 ${seatId} 不存在`);
  return seat;
}

function livingIds(state: GameState): number[] {
  return living(state).map((seat) => seat.id);
}

function factionForRole(role: Role): "wolves" | "good" {
  return role === "wolf" ? "wolves" : "good";
}

function createNight(): GameState["night"] {
  return {
    wolfVotes: {},
    wolfTarget: null,
    seerTarget: null,
    savedTarget: null,
    poisonTarget: null,
  };
}

export function createGame(input: CreateGameInput): GameState {
  if (input.seats.length < 6 || input.seats.length > 18) throw new Error("狼人杀玩法必须包含 6–18 个席位");
  const ids = new Set(input.seats.map((seat) => seat.id));
  if (ids.size !== input.seats.length) throw new Error("席位 ID 必须唯一");

  const seed = input.seed ?? crypto.randomUUID();
  const roles = input.roles ? [...input.roles] : seededShuffle(ROLE_DECK, `${seed}:roles`);
  if (roles.length !== input.seats.length) throw new Error("显式角色表必须与席位数量一致");
  if (!input.roles && input.seats.length !== ROLE_DECK.length) throw new Error("非十二人牌局必须提供显式角色表");
  if (!roles.includes("wolf") || roles.every((role) => role === "wolf")) throw new Error("显式角色表必须同时包含狼人和好人");
  const seats: Seat[] = input.seats
    .toSorted((a, b) => a.id - b.id)
    .map((seat, index) => ({
      ...seat,
      role: roles[index],
      alive: true,
      sheriff: false,
      foolRevealed: false,
      canVote: true,
      connected: seat.controller !== "human",
      delegated: false,
      seerChecks: {},
    }));

  return {
    id: input.id ?? crypto.randomUUID().slice(0, 8),
    version: 0,
    seed,
    status: "lobby",
    phase: "lobby",
    day: 1,
    seats,
    rules: { ...DEFAULT_RULES, ...input.rules },
    events: [],
    pendingActions: {},
    speechQueue: [],
    speechIndex: 0,
    sheriffElection: "pending",
    sheriffCandidates: [],
    sheriffVoteRound: 1,
    dayPkCandidates: [],
    night: createNight(),
    witchAntidoteAvailable: true,
    witchPoisonAvailable: true,
    pendingDeaths: [],
    resolutionQueue: [],
    activeResolution: null,
    afterResolution: "day_speech",
    lastWordQueue: [],
    afterLastWords: "day_speech",
    winner: null,
    winningReason: null,
  };
}

export function startGame(state: GameState): GameState {
  if (state.generic) return startGenericGame(state);
  if (state.status !== "lobby") throw new Error("游戏已经开始");
  const next = cloneState(state);
  next.status = "playing";
  next.phase = "night_wolf_vote";
  next.version += 1;
  addEvent(next, {
    type: "system",
    visibility: "public",
    message: "第 1 夜开始，所有玩家请确认自己的身份。",
  });
  addEvent(next, {
    type: "private",
    visibility: "wolves",
    message: `狼队成员：${next.seats
      .filter((seat) => seat.role === "wolf")
      .map((seat) => `${seat.id.toString().padStart(2, "0")}号`)
      .join("、")}`,
  });
  return next;
}

function uniqueTopTarget(votes: Array<number | null>): number | null {
  const counts = new Map<number, number>();
  for (const target of votes) {
    if (target === null) continue;
    counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  if (counts.size === 0) return null;
  let max = 0;
  let winners: number[] = [];
  for (const [target, count] of counts) {
    if (count > max) {
      max = count;
      winners = [target];
    } else if (count === max) {
      winners.push(target);
    }
  }
  return winners.length === 1 ? winners[0] : null;
}

function topTargets(votes: Array<number | null>): number[] {
  const counts = new Map<number, number>();
  for (const target of votes) {
    if (target === null) continue;
    counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  const max = Math.max(0, ...counts.values());
  return [...counts]
    .filter(([, count]) => max > 0 && count === max)
    .map(([target]) => target)
    .toSorted((left, right) => left - right);
}

function weightedVoteResult(
  state: GameState,
  actions: Array<Extract<GameAction, { type: "vote" }>>,
): { target: number | null; tied: number[] } {
  const counts = new Map<number, number>();
  for (const action of actions) {
    if (action.targetId === null) continue;
    const voter = seatById(state, action.seatId);
    const weight = voter.sheriff ? 1.5 : 1;
    counts.set(action.targetId, (counts.get(action.targetId) ?? 0) + weight);
  }
  const max = Math.max(0, ...counts.values());
  const tied = [...counts]
    .filter(([, count]) => count === max && max > 0)
    .map(([id]) => id)
    .toSorted((a, b) => a - b);
  return { target: tied.length === 1 ? tied[0] : null, tied };
}

function currentSpeechSeat(state: GameState): number | null {
  return state.speechQueue[state.speechIndex] ?? null;
}

function requestForSeat(state: GameState, seatId: number): ActionRequest | null {
  const seat = seatById(state, seatId);
  const aliveTargets = livingIds(state).filter((id) => id !== seatId);

  switch (state.phase) {
    case "night_wolf_vote":
      if (seat.role !== "wolf" || !seat.alive) return null;
      return {
        seatId,
        type: "wolf_vote",
        allowedTargets: livingIds(state),
        canPass: true,
        channel: "wolves",
        prompt: `选择今晚狼队的袭击目标。允许自刀；最高票并列${state.rules.wolfTieMeansNoKill ? "则空刀" : "时由规则种子裁定"}。`,
      };
    case "night_seer":
      if (seat.role !== "seer" || !seat.alive) return null;
      return {
        seatId,
        type: "seer_check",
        allowedTargets: aliveTargets,
        canPass: true,
        channel: "private",
        prompt: "选择一名其他存活玩家进行查验。",
      };
    case "night_witch":
      if (seat.role !== "witch" || !seat.alive) return null;
      return {
        seatId,
        type: "witch_action",
        allowedTargets: aliveTargets,
        canPass: true,
        channel: "private",
        prompt: state.night.wolfTarget
          ? `今晚 ${state.night.wolfTarget.toString().padStart(2, "0")} 号成为刀口。选择救、毒或不用药。`
          : "狼队今晚空刀。你可以使用毒药或不用药。",
      };
    case "sheriff_nomination":
      return {
        seatId,
        type: "sheriff_nominate",
        allowedTargets: [],
        canPass: true,
        channel: "public",
        prompt: "选择是否参加警长竞选。",
      };
    case "sheriff_speech":
    case "day_speech":
    case "day_pk_speech":
    case "last_words":
      if (currentSpeechSeat(state) !== seatId) return null;
      return {
        seatId,
        type: "speak",
        allowedTargets: [],
        canPass: true,
        channel: "public",
        prompt: state.phase === "last_words" ? "发表遗言。" : "发表本轮公开发言。",
      };
    case "sheriff_vote": {
      const candidates = state.sheriffCandidates;
      if (candidates.includes(seatId)) return null;
      return {
        seatId,
        type: "sheriff_vote",
        allowedTargets: candidates,
        canPass: true,
        channel: "public",
        prompt: "投票选出警长。",
      };
    }
    case "day_vote":
      if (!seat.alive || !seat.canVote) return null;
      return {
        seatId,
        type: "vote",
        allowedTargets: aliveTargets,
        canPass: true,
        channel: "public",
        prompt: "选择一名其他存活玩家放逐，或弃票。",
      };
    case "day_pk_vote":
      if (!seat.alive || !seat.canVote || state.dayPkCandidates.includes(seatId)) return null;
      return {
        seatId,
        type: "vote",
        allowedTargets: state.dayPkCandidates,
        canPass: true,
        channel: "public",
        prompt: "仅可在 PK 候选人中投票，或弃票。",
      };
    case "hunter_shot":
      if (state.activeResolution?.type !== "hunter" || state.activeResolution.seatId !== seatId) return null;
      return {
        seatId,
        type: "hunter_shoot",
        allowedTargets: aliveTargets,
        canPass: true,
        channel: "public",
        prompt: "选择是否开枪带走一名存活玩家。",
      };
    case "badge_transfer":
      if (state.activeResolution?.type !== "badge" || state.activeResolution.seatId !== seatId) return null;
      return {
        seatId,
        type: "badge_transfer",
        allowedTargets: livingIds(state),
        canPass: true,
        channel: "public",
        prompt: "选择移交警徽的目标，或撕毁警徽。",
      };
    default:
      return null;
  }
}

export function getActionRequests(state: GameState): ActionRequest[] {
  if (state.generic) return getGenericActionRequests(state);
  if (state.status !== "playing") return [];
  const requests: ActionRequest[] = [];
  for (const seat of state.seats) {
    if (state.pendingActions[seat.id]) continue;
    const request = requestForSeat(state, seat.id);
    if (request) requests.push(request);
  }
  return requests;
}

function validateAction(state: GameState, action: GameAction): ActionRequest {
  const request = requestForSeat(state, action.seatId);
  if (!request || request.type !== action.type) {
    throw new Error("当前阶段不允许该动作");
  }
  const targetId = "targetId" in action ? action.targetId : undefined;
  if (targetId !== undefined && targetId !== null && !request.allowedTargets.includes(targetId)) {
    throw new Error("目标不合法");
  }
  return request;
}

function allRequestsSubmitted(state: GameState, actionType: GameAction["type"]): boolean {
  const actorIds = state.seats
    .map((seat) => requestForSeat(state, seat.id))
    .filter((request): request is ActionRequest => request?.type === actionType)
    .map((request) => request.seatId);
  return actorIds.every((id) => Boolean(state.pendingActions[id]));
}

function setPhase(state: GameState, phase: GamePhase): void {
  state.phase = phase;
  state.pendingActions = {};
}

function beginSheriffSpeech(state: GameState, candidates: number[]): void {
  state.sheriffCandidates = candidates;
  state.speechQueue = [...candidates];
  state.speechIndex = 0;
  setPhase(state, "sheriff_speech");
  addEvent(state, {
    type: "system",
    visibility: "public",
    message: `警上玩家：${candidates.map((id) => `${id.toString().padStart(2, "0")}号`).join("、") || "无人"}`,
  });
  if (candidates.length === 0) {
    state.sheriffElection = "lost";
    addEvent(state, { type: "system", visibility: "public", message: "无人上警，本局警徽流失。" });
    beginDawn(state);
  }
}

function resolveWolfVotes(state: GameState): void {
  const actions = Object.values(state.pendingActions).filter(
    (action): action is Extract<GameAction, { type: "wolf_vote" }> => action.type === "wolf_vote",
  );
  state.night.wolfVotes = Object.fromEntries(actions.map((action) => [action.seatId, action.targetId]));
  const votes = actions.map((action) => action.targetId);
  const tied = topTargets(votes);
  state.night.wolfTarget = uniqueTopTarget(votes)
    ?? (!state.rules.wolfTieMeansNoKill && tied.length > 1
      ? deterministicPick(tied, `${state.seed}:wolf-tie:${state.day}`)
      : null);
  addEvent(state, {
    type: "private",
    visibility: "wolves",
    message: state.night.wolfTarget
      ? `狼队最终选择袭击 ${state.night.wolfTarget.toString().padStart(2, "0")} 号。`
      : "狼队票型未形成唯一目标，今晚空刀。",
    targetSeatId: state.night.wolfTarget ?? undefined,
  });
  const seer = state.seats.find((seat) => seat.alive && seat.role === "seer");
  if (seer) setPhase(state, "night_seer");
  else beginWitchOrResolve(state);
}

function beginWitchOrResolve(state: GameState): void {
  const witch = state.seats.find((seat) => seat.alive && seat.role === "witch");
  if (witch && (state.witchAntidoteAvailable || state.witchPoisonAvailable)) {
    setPhase(state, "night_witch");
  } else {
    finishNightActions(state);
  }
}

function finishNightActions(state: GameState): void {
  const deaths: DeathRecord[] = [];
  if (state.night.wolfTarget !== null && state.night.savedTarget !== state.night.wolfTarget) {
    deaths.push({ seatId: state.night.wolfTarget, cause: "wolf" });
  }
  if (state.night.poisonTarget !== null) {
    const existing = deaths.find((death) => death.seatId === state.night.poisonTarget);
    if (existing) existing.cause = "poison";
    else deaths.push({ seatId: state.night.poisonTarget, cause: "poison" });
  }
  state.pendingDeaths = deaths;
  if (state.day === 1 && state.sheriffElection === "pending") {
    state.sheriffElection = "running";
    setPhase(state, "sheriff_nomination");
    addEvent(state, { type: "system", visibility: "public", message: "天亮前进入首日警长竞选。" });
  } else {
    beginDawn(state);
  }
}

function beginDawn(state: GameState): void {
  setPhase(state, "dawn");
  const deaths = state.pendingDeaths;
  state.pendingDeaths = [];
  if (deaths.length === 0) {
    addEvent(state, { type: "system", visibility: "public", message: "天亮了，昨夜是平安夜。" });
    beginDaySpeech(state);
    return;
  }
  addEvent(state, {
    type: "system",
    visibility: "public",
    message: `天亮了，昨夜死亡：${deaths.map((death) => `${death.seatId.toString().padStart(2, "0")}号`).join("、")}。`,
  });
  const lastWords = state.day === 1 ? deaths.map((death) => death.seatId) : [];
  beginDeathResolution(state, deaths, lastWords.length > 0 ? "last_words" : "day_speech", lastWords, "day_speech");
}

function beginDaySpeech(state: GameState): void {
  const alive = livingIds(state);
  const offset = alive.length === 0 ? 0 : (state.day - 1) % alive.length;
  state.speechQueue = [...alive.slice(offset), ...alive.slice(0, offset)];
  state.speechIndex = 0;
  setPhase(state, "day_speech");
  addEvent(state, {
    type: "system",
    visibility: "public",
    message: `第 ${state.day} 天放逐发言开始。`,
  });
}

function startNextNight(state: GameState): void {
  if (state.day >= state.rules.maxDays) {
    endGame(state, "draw", `达到 ${state.rules.maxDays} 天安全上限，比赛平局。`);
    return;
  }
  state.day += 1;
  state.night = createNight();
  setPhase(state, "night_wolf_vote");
  addEvent(state, { type: "system", visibility: "public", message: `第 ${state.day} 夜开始。` });
}

function checkWinner(state: GameState): { winner: Winner; reason: string } | null {
  const aliveSeats = living(state);
  const wolvesDead = aliveSeats.every((seat) => seat.role !== "wolf");
  const villagersDead = aliveSeats.every((seat) => seat.role !== "villager");
  const godsDead = aliveSeats.every((seat) => !["seer", "witch", "hunter", "fool"].includes(seat.role));
  const wolfWin = villagersDead || godsDead;
  if (wolvesDead && wolfWin) return { winner: "draw", reason: "同一批结算同时满足好人与狼人胜利条件。" };
  if (wolvesDead) return { winner: "good", reason: "所有狼人均已出局。" };
  if (wolfWin) return { winner: "wolves", reason: villagersDead ? "狼人完成屠民。" : "狼人完成屠神。" };
  return null;
}

function endGame(state: GameState, winner: Winner, reason: string): void {
  state.status = "ended";
  state.phase = "ended";
  state.winner = winner;
  state.winningReason = reason;
  state.pendingActions = {};
  addEvent(state, {
    type: "result",
    visibility: "public",
    message: `${winner === "good" ? "好人胜利" : winner === "wolves" ? "狼人胜利" : "比赛平局"}：${reason}`,
  });
}

function finalizeResolution(state: GameState): void {
  const result = checkWinner(state);
  if (result) {
    endGame(state, result.winner, result.reason);
    return;
  }
  if (state.afterResolution === "last_words" && state.lastWordQueue.length > 0) {
    state.speechQueue = [...state.lastWordQueue];
    state.speechIndex = 0;
    setPhase(state, "last_words");
  } else if (state.afterResolution === "day_speech") {
    beginDaySpeech(state);
  } else {
    startNextNight(state);
  }
}

function processResolutionQueue(state: GameState): void {
  const task = state.resolutionQueue.shift() ?? null;
  state.activeResolution = task;
  if (!task) {
    finalizeResolution(state);
    return;
  }
  setPhase(state, task.type === "hunter" ? "hunter_shot" : "badge_transfer");
}

function beginDeathResolution(
  state: GameState,
  deaths: DeathRecord[],
  afterResolution: GameState["afterResolution"],
  lastWords: number[],
  afterLastWords: GameState["afterLastWords"],
): void {
  const unique = new Map<number, DeathRecord>();
  for (const death of deaths) unique.set(death.seatId, death);
  const tasks: ResolutionTask[] = [];
  for (const death of [...unique.values()].toSorted((a, b) => a.seatId - b.seatId)) {
    const seat = seatById(state, death.seatId);
    if (!seat.alive) continue;
    seat.alive = false;
    seat.canVote = false;
    addEvent(state, {
      type: "death",
      visibility: "public",
      seatId: seat.id,
      message: `${seat.id.toString().padStart(2, "0")}号死亡。`,
      data: { cause: death.cause },
    });
    if (seat.role === "hunter" && death.cause !== "poison") tasks.push({ type: "hunter", seatId: seat.id });
    if (seat.sheriff) tasks.push({ type: "badge", seatId: seat.id });
  }
  state.resolutionQueue.push(...tasks);
  state.afterResolution = afterResolution;
  state.lastWordQueue = lastWords.filter((id) => !seatById(state, id).alive);
  state.afterLastWords = afterLastWords;
  processResolutionQueue(state);
}

function resolveSheriffVote(state: GameState): void {
  const votes = Object.values(state.pendingActions)
    .filter((action): action is Extract<GameAction, { type: "sheriff_vote" }> => action.type === "sheriff_vote")
    .map((action) => action.targetId);
  const target = uniqueTopTarget(votes);
  if (target !== null) {
    seatById(state, target).sheriff = true;
    state.sheriffElection = "completed";
    addEvent(state, {
      type: "vote",
      visibility: "public",
      targetSeatId: target,
      message: `${target.toString().padStart(2, "0")}号当选警长。`,
    });
    beginDawn(state);
    return;
  }

  const counts = new Map<number, number>();
  for (const vote of votes) if (vote !== null) counts.set(vote, (counts.get(vote) ?? 0) + 1);
  const max = Math.max(0, ...counts.values());
  const tied = [...counts].filter(([, count]) => count === max && max > 0).map(([id]) => id);
  if (state.sheriffVoteRound === 1 && tied.length > 1) {
    state.sheriffVoteRound = 2;
    beginSheriffSpeech(state, tied);
    addEvent(state, { type: "system", visibility: "public", message: "警长投票平票，进入 PK 发言。" });
  } else {
    state.sheriffElection = "lost";
    addEvent(state, { type: "system", visibility: "public", message: "警长复投仍未产生唯一最高票，警徽流失。" });
    beginDawn(state);
  }
}

function resolveDayVote(state: GameState, isPk: boolean): void {
  const actions = Object.values(state.pendingActions).filter(
    (action): action is Extract<GameAction, { type: "vote" }> => action.type === "vote",
  );
  const { target, tied } = weightedVoteResult(state, actions);
  if (target !== null) {
    resolveExile(state, target);
    return;
  }
  if (!isPk && tied.length > 1) {
    state.dayPkCandidates = tied;
    state.speechQueue = tied;
    state.speechIndex = 0;
    setPhase(state, "day_pk_speech");
    addEvent(state, { type: "system", visibility: "public", message: "放逐投票平票，进入 PK 发言。" });
  } else if (isPk && tied.length > 1 && !state.rules.exileTieMeansNoExile) {
    const selected = deterministicPick(tied, `${state.seed}:exile-tie:${state.day}`);
    if (selected === null) {
      addEvent(state, { type: "vote", visibility: "public", message: "复投没有有效票，本日无人出局。" });
      startNextNight(state);
    } else {
      addEvent(state, { type: "system", visibility: "public", message: "复投平票，按规则种子执行确定性裁定。" });
      resolveExile(state, selected);
    }
  } else {
    addEvent(state, { type: "vote", visibility: "public", message: "复投仍未产生唯一最高票，本日无人出局。" });
    startNextNight(state);
  }
}

function resolveExile(state: GameState, targetId: number): void {
  const target = seatById(state, targetId);
  addEvent(state, {
    type: "vote",
    visibility: "public",
    targetSeatId: targetId,
    message: `${targetId.toString().padStart(2, "0")}号成为放逐最高票。`,
  });
  if (target.role === "fool" && !target.foolRevealed) {
    target.foolRevealed = true;
    target.canVote = false;
    addEvent(state, {
      type: "role_reveal",
      visibility: "public",
      seatId: targetId,
      message: `${targetId.toString().padStart(2, "0")}号翻牌为白痴，免于放逐但失去普通投票权。`,
    });
    startNextNight(state);
    return;
  }
  beginDeathResolution(state, [{ seatId: targetId, cause: "exile" }], "last_words", [targetId], "night");
}

function advanceSpeechQueue(state: GameState): void {
  state.speechIndex += 1;
  state.pendingActions = {};
  if (state.speechIndex < state.speechQueue.length) return;
  if (state.phase === "sheriff_speech") setPhase(state, "sheriff_vote");
  else if (state.phase === "day_speech") setPhase(state, "day_vote");
  else if (state.phase === "day_pk_speech") setPhase(state, "day_pk_vote");
  else if (state.phase === "last_words") {
    if (state.afterLastWords === "day_speech") beginDaySpeech(state);
    else startNextNight(state);
  }
}

export function applyAction(state: GameState, action: GameAction): GameState {
  if (state.generic) return applyGenericAction(state, action);
  if (state.status !== "playing") throw new Error("游戏未在进行中");
  validateAction(state, action);
  if (
    ["wolf_vote", "sheriff_nominate", "sheriff_vote", "vote"].includes(action.type)
    && state.pendingActions[action.seatId]
  ) {
    throw new Error("本阶段动作已经提交，不能重复覆盖");
  }
  const next = cloneState(state);
  next.version += 1;

  switch (action.type) {
    case "wolf_vote":
      next.pendingActions[action.seatId] = action;
      if (allRequestsSubmitted(next, "wolf_vote")) resolveWolfVotes(next);
      break;
    case "seer_check": {
      if (action.targetId !== null) {
        const seer = seatById(next, action.seatId);
        const target = seatById(next, action.targetId);
        const faction = factionForRole(target.role);
        seer.seerChecks[target.id] = faction;
        next.night.seerTarget = target.id;
        addEvent(next, {
          type: "private",
          visibility: "seat",
          seatId: seer.id,
          targetSeatId: target.id,
          message: `查验结果：${target.id.toString().padStart(2, "0")}号属于${faction === "wolves" ? "狼人" : "好人"}阵营。`,
        });
      }
      beginWitchOrResolve(next);
      break;
    }
    case "witch_action": {
      if (action.choice === "save") {
        const canSelfSave =
          next.rules.witchSelfSave === "always" ||
          (next.rules.witchSelfSave === "first-night" && next.day === 1) ||
          next.night.wolfTarget !== action.seatId;
        if (!next.witchAntidoteAvailable || next.night.wolfTarget === null || !canSelfSave) {
          throw new Error("当前不能使用解药");
        }
        next.night.savedTarget = next.night.wolfTarget;
        next.witchAntidoteAvailable = false;
        addEvent(next, { type: "private", visibility: "seat", seatId: action.seatId, message: "你使用了解药。" });
      } else if (action.choice === "poison") {
        if (!next.witchPoisonAvailable || !action.targetId || action.targetId === action.seatId) {
          throw new Error("当前不能对该目标使用毒药");
        }
        next.night.poisonTarget = action.targetId;
        next.witchPoisonAvailable = false;
        addEvent(next, {
          type: "private",
          visibility: "seat",
          seatId: action.seatId,
          targetSeatId: action.targetId,
          message: `你对 ${action.targetId.toString().padStart(2, "0")} 号使用了毒药。`,
        });
      }
      finishNightActions(next);
      break;
    }
    case "sheriff_nominate":
      next.pendingActions[action.seatId] = action;
      if (allRequestsSubmitted(next, "sheriff_nominate")) {
        const candidates = Object.values(next.pendingActions)
          .filter(
            (item): item is Extract<GameAction, { type: "sheriff_nominate" }> =>
              item.type === "sheriff_nominate" && item.run,
          )
          .map((item) => item.seatId)
          .toSorted((a, b) => a - b);
        beginSheriffSpeech(next, candidates);
      }
      break;
    case "sheriff_vote":
      next.pendingActions[action.seatId] = action;
      if (allRequestsSubmitted(next, "sheriff_vote")) resolveSheriffVote(next);
      break;
    case "speak": {
      const speaker = seatById(next, action.seatId);
      if (action.selfDestruct && speaker.role === "wolf" && speaker.alive && next.rules.allowWolfSelfDestruct) {
        addEvent(next, {
          type: "role_reveal",
          visibility: "public",
          seatId: speaker.id,
          message: `${speaker.id.toString().padStart(2, "0")}号自爆并公开狼人身份，白天流程中止。`,
        });
        beginDeathResolution(next, [{ seatId: speaker.id, cause: "self_destruct" }], "night", [], "night");
        break;
      }
      addEvent(next, {
        type: "speech",
        visibility: "public",
        seatId: speaker.id,
        message: action.text.trim() || "本轮无补充。",
      });
      advanceSpeechQueue(next);
      break;
    }
    case "vote":
      next.pendingActions[action.seatId] = action;
      if (allRequestsSubmitted(next, "vote")) resolveDayVote(next, next.phase === "day_pk_vote");
      break;
    case "hunter_shoot": {
      const hunterId = action.seatId;
      next.activeResolution = null;
      if (action.targetId !== null) {
        addEvent(next, {
          type: "system",
          visibility: "public",
          seatId: hunterId,
          targetSeatId: action.targetId,
          message: `${hunterId.toString().padStart(2, "0")}号猎人开枪带走 ${action.targetId.toString().padStart(2, "0")}号。`,
        });
        const target = seatById(next, action.targetId);
        target.alive = false;
        target.canVote = false;
        addEvent(next, {
          type: "death",
          visibility: "public",
          seatId: target.id,
          message: `${target.id.toString().padStart(2, "0")}号被猎人带走。`,
          data: { cause: "hunter" },
        });
        if (target.sheriff) next.resolutionQueue.unshift({ type: "badge", seatId: target.id });
      } else {
        addEvent(next, { type: "system", visibility: "public", seatId: hunterId, message: "猎人选择不开枪。" });
      }
      processResolutionQueue(next);
      break;
    }
    case "badge_transfer": {
      const oldSheriff = seatById(next, action.seatId);
      oldSheriff.sheriff = false;
      next.activeResolution = null;
      if (action.targetId !== null) {
        const target = seatById(next, action.targetId);
        target.sheriff = true;
        addEvent(next, {
          type: "system",
          visibility: "public",
          targetSeatId: target.id,
          message: `警徽移交给 ${target.id.toString().padStart(2, "0")}号。`,
        });
      } else {
        addEvent(next, { type: "system", visibility: "public", message: "警徽被撕毁。" });
      }
      processResolutionQueue(next);
      break;
    }
  }

  return next;
}

export function defaultActionForRequest(state: GameState, request: ActionRequest): GameAction {
  if (request.type === "generic_action") {
    const actions = request.allowedActions ?? [];
    const selected = deterministicPick(actions, `${state.seed}:${state.version}:${request.seatId}:generic`);
    if (!selected) throw new Error("当前没有可用的通用玩法动作");
    return { type: "generic_action", seatId: request.seatId, actionId: selected.id };
  }
  const pick = deterministicPick(request.allowedTargets, `${state.seed}:${state.version}:${request.seatId}:${request.type}`);
  switch (request.type) {
    case "wolf_vote":
      return { type: "wolf_vote", seatId: request.seatId, targetId: pick };
    case "seer_check":
      return { type: "seer_check", seatId: request.seatId, targetId: pick };
    case "witch_action":
      return { type: "witch_action", seatId: request.seatId, choice: "pass" };
    case "sheriff_nominate":
      return { type: "sheriff_nominate", seatId: request.seatId, run: request.seatId % 3 === 1 };
    case "sheriff_vote":
      return { type: "sheriff_vote", seatId: request.seatId, targetId: pick };
    case "speak":
      return { type: "speak", seatId: request.seatId, text: "我会结合公开票型继续观察，暂不轻易下结论。" };
    case "vote":
      return { type: "vote", seatId: request.seatId, targetId: pick };
    case "hunter_shoot":
      return { type: "hunter_shoot", seatId: request.seatId, targetId: null };
    case "badge_transfer":
      return { type: "badge_transfer", seatId: request.seatId, targetId: pick };
  }
}

export function replayGame(initial: GameState, actions: readonly GameAction[]): GameState {
  return actions.reduce((state, action) => applyAction(state, action), startGame(initial));
}

export const CLASSIC_ROLES = [...ROLE_DECK];
export const CLASSIC_RULES = { ...DEFAULT_RULES };
