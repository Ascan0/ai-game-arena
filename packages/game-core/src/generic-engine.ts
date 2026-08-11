import type { GenericRulePackConfig } from "./rules";
import type {
  ActionRequest,
  CreateGameSeat,
  GameAction,
  GameEvent,
  GameState,
  GameView,
  GenericAdapterState,
  GenericGameView,
  GenericRefereeAdapter,
  Seat,
  StrategyAdapterState,
  XiangqiAdapterState,
} from "./types";

const PLACEHOLDER_RULES: GameState["rules"] = {
  maxDays: 30,
  witchSelfSave: "never",
  wolfTieMeansNoKill: true,
  exileTieMeansNoExile: true,
  allowWolfSelfDestruct: false,
};

interface CreateGenericGameInput {
  id?: string;
  seed?: string;
  seats: CreateGameSeat[];
  config: GenericRulePackConfig;
}

function eventTime(sequence: number): string {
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
    day: state.generic?.round ?? state.day,
    phase: state.phase,
    createdAt: eventTime(sequence),
  });
}

function makeSeats(input: CreateGameSeat[]): Seat[] {
  return input.toSorted((a, b) => a.id - b.id).map((seat) => ({
    ...seat,
    role: "villager",
    alive: true,
    sheriff: false,
    foolRevealed: false,
    canVote: true,
    connected: seat.controller !== "human",
    delegated: false,
    seerChecks: {},
  }));
}

function initialXiangqiBoard(): Array<string | null> {
  const board = Array<string | null>(90).fill(null);
  const put = (row: number, col: number, piece: string) => { board[row * 9 + col] = piece; };
  ["R", "H", "E", "A", "K", "A", "E", "H", "R"].forEach((piece, col) => put(0, col, `b${piece}`));
  put(2, 1, "bC"); put(2, 7, "bC");
  [0, 2, 4, 6, 8].forEach((col) => put(3, col, "bP"));
  [0, 2, 4, 6, 8].forEach((col) => put(6, col, "rP"));
  put(7, 1, "rC"); put(7, 7, "rC");
  ["R", "H", "E", "A", "K", "A", "E", "H", "R"].forEach((piece, col) => put(9, col, `r${piece}`));
  return board;
}

function createAdapterState(adapter: GenericRefereeAdapter, seats: Seat[]): GenericAdapterState {
  if (adapter === "market-v1") {
    return { adapter, price: 100, players: seats.map((seat) => ({ seatId: seat.id, cash: 1_000, inventory: 0 })) };
  }
  if (adapter === "go-v1") {
    return { adapter, size: 9, board: Array<number>(81).fill(0), consecutivePasses: 0, previousBoardHash: null, captures: {}, komi: 6.5 };
  }
  if (adapter === "xiangqi-v1") {
    return { adapter, width: 9, height: 10, board: initialXiangqiBoard() };
  }
  return {
    adapter: "strategy-v1",
    scores: Object.fromEntries(seats.map((seat) => [seat.id, 0])),
    resources: Object.fromEntries(seats.map((seat) => [seat.id, 10])),
  };
}

export function createGenericGame(input: CreateGenericGameInput): GameState {
  const { config } = input;
  if (input.seats.length !== config.playerCount) throw new Error("席位数量必须与通用玩法配置一致");
  if (config.playerCount < 2 || config.playerCount > 32) throw new Error("通用玩法必须包含 2–32 个席位");
  if (["go-v1", "xiangqi-v1"].includes(config.blueprint.adapter) && config.playerCount !== 2) {
    throw new Error("围棋与象棋裁判只支持 2 个席位");
  }
  const ids = new Set(input.seats.map((seat) => seat.id));
  if (ids.size !== input.seats.length) throw new Error("席位 ID 必须唯一");
  const seats = makeSeats(input.seats);
  const seed = input.seed ?? crypto.randomUUID();
  return {
    id: input.id ?? crypto.randomUUID().slice(0, 8),
    version: 0,
    seed,
    status: "lobby",
    phase: "lobby",
    day: 1,
    seats,
    rules: structuredClone(PLACEHOLDER_RULES),
    events: [],
    pendingActions: {},
    speechQueue: [],
    speechIndex: 0,
    sheriffElection: "lost",
    sheriffCandidates: [],
    sheriffVoteRound: 1,
    dayPkCandidates: [],
    night: { wolfVotes: {}, wolfTarget: null, seerTarget: null, savedTarget: null, poisonTarget: null },
    witchAntidoteAvailable: false,
    witchPoisonAvailable: false,
    pendingDeaths: [],
    resolutionQueue: [],
    activeResolution: null,
    afterResolution: "night",
    lastWordQueue: [],
    afterLastWords: "night",
    winner: null,
    winningReason: null,
    gameKind: adapterKind(config.blueprint.adapter),
    generic: {
      category: config.category,
      blueprint: structuredClone(config.blueprint),
      prompts: structuredClone(config.prompts),
      round: 1,
      turnSeatId: seats[0].id,
      actionsTaken: 0,
      stageIndex: 0,
      turnSerial: 1,
      turnActionCounts: {},
      completedSeatIds: [],
      pendingGenericActions: [],
      winnerSeatIds: [],
      adapterState: createAdapterState(config.blueprint.adapter, seats),
    },
  };
}

function adapterKind(adapter: GenericRefereeAdapter): GameState["gameKind"] {
  if (adapter === "market-v1") return "market";
  if (adapter === "go-v1") return "go";
  if (adapter === "xiangqi-v1") return "xiangqi";
  return "strategy";
}

export function startGenericGame(state: GameState): GameState {
  if (!state.generic) throw new Error("缺少通用玩法状态");
  if (state.status !== "lobby") throw new Error("游戏已经开始");
  const next = structuredClone(state);
  next.status = "playing";
  next.phase = "generic_turn";
  next.version += 1;
  const generic = next.generic!;
  addEvent(next, { type: "system", visibility: "public", message: `玩法开始：${generic.prompts.publicSummary}` });
  const opening = generic.blueprint.turnMode === "simultaneous"
    ? `第 1 轮，${next.seats.map((seat) => `${seat.id} 号`).join("、")} 同时提交行动。`
    : generic.blueprint.turnMode === "round-based"
      ? `第 1 轮·${generic.blueprint.turnStructure[0]}，由 ${generic.turnSeatId} 号先行动。`
      : `第 1 轮，由 ${generic.turnSeatId} 号先行动。`;
  addEvent(next, { type: "system", visibility: "public", message: opening });
  return next;
}

function boardHash(board: readonly number[]): string {
  return board.join("");
}

function goNeighbors(index: number, size: number): number[] {
  const row = Math.floor(index / size);
  const col = index % size;
  const result: number[] = [];
  if (row > 0) result.push(index - size);
  if (row + 1 < size) result.push(index + size);
  if (col > 0) result.push(index - 1);
  if (col + 1 < size) result.push(index + 1);
  return result;
}

function goGroup(board: readonly number[], start: number, size: number): { stones: number[]; liberties: Set<number> } {
  const color = board[start];
  const stack = [start];
  const seen = new Set<number>([start]);
  const liberties = new Set<number>();
  while (stack.length) {
    const index = stack.pop()!;
    for (const neighbor of goNeighbors(index, size)) {
      if (board[neighbor] === 0) liberties.add(neighbor);
      else if (board[neighbor] === color && !seen.has(neighbor)) {
        seen.add(neighbor);
        stack.push(neighbor);
      }
    }
  }
  return { stones: [...seen], liberties };
}

function applyGoPlacement(
  board: readonly number[],
  index: number,
  seatId: number,
  opponentId: number,
  previousBoardHash: string | null,
): { board: number[]; captured: number } | null {
  if (board[index] !== 0) return null;
  const next = [...board];
  next[index] = seatId;
  let captured = 0;
  for (const neighbor of goNeighbors(index, 9)) {
    if (next[neighbor] !== opponentId) continue;
    const group = goGroup(next, neighbor, 9);
    if (group.liberties.size === 0) {
      captured += group.stones.length;
      group.stones.forEach((stone) => { next[stone] = 0; });
    }
  }
  if (goGroup(next, index, 9).liberties.size === 0) return null;
  if (previousBoardHash && boardHash(next) === previousBoardHash) return null;
  return { board: next, captured };
}

function colorForSeat(state: GameState, seatId: number): "red" | "black" {
  return state.seats[0].id === seatId ? "red" : "black";
}

function inside(row: number, col: number): boolean {
  return row >= 0 && row < 10 && col >= 0 && col < 9;
}

function pieceColor(piece: string | null): "red" | "black" | null {
  return piece?.startsWith("r") ? "red" : piece?.startsWith("b") ? "black" : null;
}

function palace(color: "red" | "black", row: number, col: number): boolean {
  return col >= 3 && col <= 5 && (color === "red" ? row >= 7 && row <= 9 : row >= 0 && row <= 2);
}

function pseudoXiangqiMoves(board: readonly (string | null)[], from: number): number[] {
  const piece = board[from];
  if (!piece) return [];
  const color = pieceColor(piece)!;
  const kind = piece[1];
  const row = Math.floor(from / 9);
  const col = from % 9;
  const targets: number[] = [];
  const add = (r: number, c: number) => {
    if (!inside(r, c)) return;
    const target = board[r * 9 + c];
    if (pieceColor(target) !== color) targets.push(r * 9 + c);
  };
  if (kind === "R" || kind === "C") {
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      let r = row + dr; let c = col + dc; let screened = false;
      while (inside(r, c)) {
        const target = board[r * 9 + c];
        if (kind === "R") {
          if (!target) targets.push(r * 9 + c);
          else { if (pieceColor(target) !== color) targets.push(r * 9 + c); break; }
        } else if (!screened) {
          if (!target) targets.push(r * 9 + c);
          else screened = true;
        } else if (target) {
          if (pieceColor(target) !== color) targets.push(r * 9 + c);
          break;
        }
        r += dr; c += dc;
      }
    }
  } else if (kind === "H") {
    for (const [dr, dc, lr, lc] of [[-2,-1,-1,0],[-2,1,-1,0],[2,-1,1,0],[2,1,1,0],[-1,-2,0,-1],[1,-2,0,-1],[-1,2,0,1],[1,2,0,1]]) {
      if (inside(row + lr, col + lc) && !board[(row + lr) * 9 + col + lc]) add(row + dr, col + dc);
    }
  } else if (kind === "E") {
    for (const [dr, dc] of [[-2,-2],[-2,2],[2,-2],[2,2]]) {
      const r = row + dr; const c = col + dc;
      const ownSide = color === "red" ? r >= 5 : r <= 4;
      if (ownSide && inside(r, c) && !board[(row + dr / 2) * 9 + col + dc / 2]) add(r, c);
    }
  } else if (kind === "A") {
    for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) if (palace(color, row + dr, col + dc)) add(row + dr, col + dc);
  } else if (kind === "K") {
    for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) if (palace(color, row + dr, col + dc)) add(row + dr, col + dc);
    for (const direction of [-1, 1]) {
      let r = row + direction;
      while (inside(r, col)) {
        const target = board[r * 9 + col];
        if (target) { if (target[1] === "K" && pieceColor(target) !== color) targets.push(r * 9 + col); break; }
        r += direction;
      }
    }
  } else if (kind === "P") {
    const forward = color === "red" ? -1 : 1;
    add(row + forward, col);
    const crossed = color === "red" ? row <= 4 : row >= 5;
    if (crossed) { add(row, col - 1); add(row, col + 1); }
  }
  return targets;
}

function xiangqiInCheck(board: readonly (string | null)[], color: "red" | "black"): boolean {
  const general = board.findIndex((piece) => piece === `${color === "red" ? "r" : "b"}K`);
  if (general < 0) return true;
  return board.some((piece, index) => pieceColor(piece) !== null && pieceColor(piece) !== color && pseudoXiangqiMoves(board, index).includes(general));
}

function legalXiangqiMoves(board: readonly (string | null)[], color: "red" | "black"): Array<{ from: number; to: number }> {
  const moves: Array<{ from: number; to: number }> = [];
  board.forEach((piece, from) => {
    if (pieceColor(piece) !== color) return;
    for (const to of pseudoXiangqiMoves(board, from)) {
      const next = [...board];
      next[to] = next[from]; next[from] = null;
      if (!xiangqiInCheck(next, color)) moves.push({ from, to });
    }
  });
  return moves;
}

function coordinate(index: number, width: number): string {
  return `${String.fromCharCode(65 + (index % width))}${Math.floor(index / width) + 1}`;
}

function ensureRuntime(state: GameState): void {
  const generic = state.generic!;
  generic.stageIndex ??= 0;
  generic.turnSerial ??= 1;
  generic.turnActionCounts ??= {};
  generic.completedSeatIds ??= [];
  generic.pendingGenericActions ??= [];
}

function genericAllowedActions(state: GameState, requestedSeatId = state.generic!.turnSeatId): NonNullable<ActionRequest["allowedActions"]> {
  const generic = state.generic!;
  const adapter = generic.adapterState;
  const seatId = requestedSeatId;
  if (adapter.adapter === "market-v1") {
    const player = adapter.players.find((item) => item.seatId === seatId)!;
    return [
      ...(player.cash >= adapter.price ? [{ id: "buy-1", label: "买入 1 单位", detail: `成本 ${adapter.price}` }] : []),
      ...(player.cash >= adapter.price * 2 ? [{ id: "buy-2", label: "买入 2 单位", detail: `成本 ${adapter.price * 2}` }] : []),
      ...(player.inventory >= 1 ? [{ id: "sell-1", label: "卖出 1 单位", detail: `收入 ${adapter.price}` }] : []),
      ...(player.inventory >= 2 ? [{ id: "sell-2", label: "卖出 2 单位", detail: `收入 ${adapter.price * 2}` }] : []),
      { id: "hold", label: "观望", detail: "本回合不交易" },
    ];
  }
  if (adapter.adapter === "go-v1") {
    const opponentId = state.seats.find((seat) => seat.id !== seatId)!.id;
    const placements = adapter.board.flatMap((value, index) => {
      if (value !== 0 || !applyGoPlacement(adapter.board, index, seatId, opponentId, adapter.previousBoardHash)) return [];
      return [{ id: `place:${index}`, label: `落子 ${coordinate(index, 9)}` }];
    });
    return [...placements, { id: "pass", label: "停一手" }];
  }
  if (adapter.adapter === "xiangqi-v1") {
    return legalXiangqiMoves(adapter.board, colorForSeat(state, seatId)).map(({ from, to }) => ({
      id: `move:${from}:${to}`,
      label: `${coordinate(from, 9)} → ${coordinate(to, 9)}`,
    }));
  }
  const resources = adapter.resources[seatId] ?? 0;
  return generic.blueprint.legalActions.slice(0, 30).flatMap((label, index) => {
    const cost = index % 2;
    return resources >= cost ? [{
      id: `choice-${index + 1}`,
      label,
      detail: `确定性收益 ${index % 3 + 1} 分，消耗 ${cost} 资源`,
    }] : [];
  });
}

export function getGenericActionRequests(state: GameState): ActionRequest[] {
  if (!state.generic || state.status !== "playing") return [];
  ensureRuntime(state);
  const generic = state.generic;
  const seatIds = generic.blueprint.turnMode === "simultaneous"
    ? state.seats.map((seat) => seat.id).filter((seatId) => !generic.completedSeatIds.includes(seatId))
    : [generic.turnSeatId];
  return seatIds.flatMap((seatId) => {
    const count = generic.turnActionCounts[seatId] ?? 0;
    const actions = genericAllowedActions(state, seatId);
    if (count > 0 && generic.blueprint.limits.maxActionsPerTurn > 1) {
      actions.push({ id: "end-turn", label: "结束当前行动", detail: "提前交出本回合的剩余行动数" });
    }
    if (actions.length === 0) return [];
    return [{
      seatId,
      type: "generic_action" as const,
      allowedTargets: [],
      allowedActions: actions,
      canPass: actions.some((action) => action.id === "pass" || action.id === "hold" || action.id === "end-turn"),
      channel: "public" as const,
      prompt: `当前阶段：${generic.blueprint.turnStructure[generic.stageIndex] ?? "行动"}。规则作者说明仅供人类展示；模型只能依据裁判给出的状态和动作白名单选择。`,
    }];
  });
}

function nextSeat(state: GameState): boolean {
  const generic = state.generic!;
  const index = state.seats.findIndex((seat) => seat.id === generic.turnSeatId);
  const nextIndex = (index + 1) % state.seats.length;
  generic.turnSeatId = state.seats[nextIndex].id;
  return nextIndex === 0;
}

function resetLogicalTurn(state: GameState): void {
  const generic = state.generic!;
  generic.turnActionCounts = {};
  generic.completedSeatIds = [];
  generic.pendingGenericActions = [];
  generic.turnSerial += 1;
}

function advanceLogicalTurn(state: GameState): void {
  const generic = state.generic!;
  if (generic.blueprint.turnMode === "simultaneous") {
    generic.round += 1;
    generic.turnSeatId = state.seats[0].id;
  } else if (generic.blueprint.turnMode === "round-based") {
    if (nextSeat(state)) {
      generic.stageIndex += 1;
      if (generic.stageIndex >= generic.blueprint.turnStructure.length) {
        generic.stageIndex = 0;
        generic.round += 1;
      }
    }
  } else if (nextSeat(state)) {
    generic.round += 1;
  }
  resetLogicalTurn(state);
  state.day = generic.round;
}

function finishWithScores(state: GameState, scores: Array<{ seatId: number; score: number }>, reason: string): void {
  const max = Math.max(...scores.map((item) => item.score));
  const winners = scores.filter((item) => item.score === max).map((item) => item.seatId);
  state.generic!.winnerSeatIds = winners;
  state.status = "ended";
  state.phase = "ended";
  state.winner = winners.length === state.seats.length ? "draw" : "players";
  state.winningReason = `${reason}${winners.length === state.seats.length ? "，完全同分" : `，胜者：${winners.join("、")} 号`}`;
  addEvent(state, { type: "result", visibility: "public", message: state.winningReason });
}

function scoreGo(state: GameState): void {
  const adapter = state.generic!.adapterState;
  if (adapter.adapter !== "go-v1") return;
  const [black, white] = state.seats.map((seat) => seat.id);
  const scores: Record<number, number> = { [black]: adapter.captures[black] ?? 0, [white]: (adapter.captures[white] ?? 0) + adapter.komi };
  adapter.board.forEach((stone) => { if (stone) scores[stone] += 1; });
  const visited = new Set<number>();
  adapter.board.forEach((stone, index) => {
    if (stone !== 0 || visited.has(index)) return;
    const region: number[] = []; const borders = new Set<number>(); const stack = [index]; visited.add(index);
    while (stack.length) {
      const point = stack.pop()!; region.push(point);
      for (const neighbor of goNeighbors(point, 9)) {
        const value = adapter.board[neighbor];
        if (value === 0 && !visited.has(neighbor)) { visited.add(neighbor); stack.push(neighbor); }
        else if (value !== 0) borders.add(value);
      }
    }
    if (borders.size === 1) scores[[...borders][0]] += region.length;
  });
  finishWithScores(state, Object.entries(scores).map(([seatId, score]) => ({ seatId: Number(seatId), score })), "双方连续停一手或达到轮数上限，按 9 路棋盘面积计分");
}

function applyMarketAction(state: GameState, actionId: string): void {
  const adapter = state.generic!.adapterState;
  if (adapter.adapter !== "market-v1") return;
  const player = adapter.players.find((item) => item.seatId === state.generic!.turnSeatId)!;
  const quantity = actionId.endsWith("-2") ? 2 : 1;
  if (actionId.startsWith("buy-")) { player.cash -= adapter.price * quantity; player.inventory += quantity; adapter.price += 4 * quantity; }
  else if (actionId.startsWith("sell-")) { player.cash += adapter.price * quantity; player.inventory -= quantity; adapter.price = Math.max(10, adapter.price - 4 * quantity); }
  else adapter.price = Math.max(10, adapter.price + ((state.generic!.round + player.seatId) % 3 - 1) * 2);
  addEvent(state, { type: "vote", visibility: "public", seatId: player.seatId, message: `${player.seatId} 号执行「${actionId}」，市场价更新为 ${adapter.price}。` });
}

function applyStrategyAction(state: GameState, actionId: string): void {
  const adapter = state.generic!.adapterState as StrategyAdapterState;
  const index = Math.max(0, Number(actionId.replace("choice-", "")) - 1);
  const seatId = state.generic!.turnSeatId;
  const cost = index % 2;
  if (adapter.resources[seatId] < cost) throw new Error("资源不足，不能执行该动作");
  adapter.resources[seatId] -= cost;
  adapter.scores[seatId] += index % 3 + 1;
  if (index % 4 === 3) adapter.resources[seatId] += 2;
  addEvent(state, { type: "vote", visibility: "public", seatId, message: `${seatId} 号执行策略动作，当前得分 ${adapter.scores[seatId]}。` });
}

function applyResolvedAction(state: GameState, seatId: number, actionId: string): void {
  const generic = state.generic!;
  generic.turnSeatId = seatId;
  const adapter = generic.adapterState;
  if (adapter.adapter === "market-v1") applyMarketAction(state, actionId);
  else if (adapter.adapter === "strategy-v1") applyStrategyAction(state, actionId);
  else if (adapter.adapter === "go-v1") {
    if (actionId === "pass") {
      adapter.consecutivePasses += 1;
      addEvent(state, { type: "vote", visibility: "public", seatId, message: `${seatId} 号停一手。` });
    } else {
      const index = Number(actionId.split(":")[1]);
      const opponent = state.seats.find((seat) => seat.id !== seatId)!.id;
      const result = applyGoPlacement(adapter.board, index, seatId, opponent, adapter.previousBoardHash);
      if (!result) throw new Error("该落子不符合围棋规则");
      adapter.previousBoardHash = boardHash(adapter.board);
      adapter.board = result.board;
      adapter.captures[seatId] = (adapter.captures[seatId] ?? 0) + result.captured;
      adapter.consecutivePasses = 0;
      addEvent(state, { type: "vote", visibility: "public", seatId, message: `${seatId} 号落子 ${coordinate(index, 9)}${result.captured ? `，提 ${result.captured} 子` : ""}。` });
    }
  } else {
    const [, fromRaw, toRaw] = actionId.split(":");
    const from = Number(fromRaw); const to = Number(toRaw);
    const captured = adapter.board[to];
    adapter.board[to] = adapter.board[from]; adapter.board[from] = null;
    addEvent(state, { type: "vote", visibility: "public", seatId, message: `${seatId} 号走子 ${coordinate(from, 9)} → ${coordinate(to, 9)}。` });
    if (captured?.endsWith("K")) {
      generic.winnerSeatIds = [seatId]; state.status = "ended"; state.phase = "ended"; state.winner = "players";
      state.winningReason = `${seatId} 号将死并取得胜利。`;
      addEvent(state, { type: "result", visibility: "public", message: state.winningReason });
    }
  }
}

function resolveSimultaneousActions(state: GameState): void {
  const generic = state.generic!;
  const seatOrder = new Map(state.seats.map((seat, index) => [seat.id, index]));
  const pending = generic.pendingGenericActions.toSorted((left, right) =>
    (seatOrder.get(left.seatId)! - seatOrder.get(right.seatId)!) || left.sequence - right.sequence,
  );
  for (const submitted of pending) {
    if (state.status !== "playing") break;
    const stillAllowed = genericAllowedActions(state, submitted.seatId).some((option) => option.id === submitted.actionId);
    if (!stillAllowed) {
      addEvent(state, { type: "system", visibility: "public", seatId: submitted.seatId, message: `${submitted.seatId} 号的已提交动作在顺序结算时已失效，裁判按跳过处理。` });
      continue;
    }
    applyResolvedAction(state, submitted.seatId, submitted.actionId);
  }
}

function settleTerminalConditions(state: GameState): void {
  const generic = state.generic!;
  const adapter = generic.adapterState;
  if (state.status === "ended") return;
  if (adapter.adapter === "xiangqi-v1") {
    const moves = legalXiangqiMoves(adapter.board, colorForSeat(state, generic.turnSeatId));
    if (moves.length === 0) {
      const winner = state.seats.find((seat) => seat.id !== generic.turnSeatId)!.id;
      generic.winnerSeatIds = [winner]; state.status = "ended"; state.phase = "ended"; state.winner = "players";
      state.winningReason = `${generic.turnSeatId} 号无合法着法，${winner} 号获胜。`;
      addEvent(state, { type: "result", visibility: "public", message: state.winningReason });
      return;
    }
  }
  if (adapter.adapter === "go-v1" && adapter.consecutivePasses >= 2) { scoreGo(state); return; }
  if (generic.round <= generic.blueprint.limits.maxRounds) return;
  generic.round = generic.blueprint.limits.maxRounds;
  state.day = generic.round;
  if (adapter.adapter === "market-v1") finishWithScores(state, adapter.players.map((player) => ({ seatId: player.seatId, score: player.cash + player.inventory * adapter.price })), "达到最大轮数，按总资产结算");
  else if (adapter.adapter === "strategy-v1") finishWithScores(state, Object.entries(adapter.scores).map(([seatId, score]) => ({ seatId: Number(seatId), score })), "达到最大轮数，按公开得分结算");
  else if (adapter.adapter === "go-v1") scoreGo(state);
  else {
    state.status = "ended"; state.phase = "ended"; state.winner = "draw"; state.winningReason = "达到最大轮数，象棋和局。";
    addEvent(state, { type: "result", visibility: "public", message: state.winningReason });
  }
}

export function applyGenericAction(state: GameState, action: GameAction): GameState {
  if (!state.generic || (action.type !== "generic_action" && action.type !== "generic_timeout")) throw new Error("当前不是通用玩法动作");
  if (state.status !== "playing") throw new Error("游戏未在进行中");
  const next = structuredClone(state);
  ensureRuntime(next);
  const generic = next.generic!;
  const requests = getGenericActionRequests(next);
  if (action.type === "generic_timeout") {
    if (!requests.some((request) => request.seatId === action.seatId)) throw new Error("超时席位不在当前待行动集合中");
    const timedOut = generic.blueprint.turnMode === "simultaneous" ? requests.map((request) => request.seatId) : [action.seatId];
    generic.completedSeatIds.push(...timedOut.filter((seatId) => !generic.completedSeatIds.includes(seatId)));
    addEvent(next, { type: "system", visibility: "public", message: `${timedOut.join("、")} 号行动超时，裁判已按放弃剩余行动处理。` });
    if (generic.blueprint.turnMode === "simultaneous") resolveSimultaneousActions(next);
    advanceLogicalTurn(next);
  } else {
    const request = requests.find((item) => item.seatId === action.seatId);
    if (!request) throw new Error("当前未轮到该席位行动");
    if (!request.allowedActions?.some((option) => option.id === action.actionId)) throw new Error("动作不在裁判白名单中");
    const count = generic.turnActionCounts[action.seatId] ?? 0;
    const endsTurn = action.actionId === "end-turn";
    if (generic.blueprint.turnMode === "simultaneous") {
      if (!endsTurn) {
        generic.pendingGenericActions.push({ seatId: action.seatId, actionId: action.actionId, sequence: generic.pendingGenericActions.length + 1 });
        generic.actionsTaken += 1;
      }
      const nextCount = count + (endsTurn ? 0 : 1);
      generic.turnActionCounts[action.seatId] = nextCount;
      if (endsTurn || nextCount >= generic.blueprint.limits.maxActionsPerTurn) generic.completedSeatIds.push(action.seatId);
      if (generic.completedSeatIds.length === next.seats.length) {
        resolveSimultaneousActions(next);
        if (next.status === "playing") advanceLogicalTurn(next);
      }
    } else {
      if (!endsTurn) {
        applyResolvedAction(next, action.seatId, action.actionId);
        generic.actionsTaken += 1;
      }
      const nextCount = count + (endsTurn ? 0 : 1);
      generic.turnActionCounts[action.seatId] = nextCount;
      if (next.status === "playing" && (endsTurn || nextCount >= generic.blueprint.limits.maxActionsPerTurn)) advanceLogicalTurn(next);
    }
  }
  next.version += 1;
  settleTerminalConditions(next);
  return next;
}

function genericViewState(state: GameState, viewerSeatId: number | null): Pick<GenericGameView, "publicState" | "privateState"> {
  const generic = state.generic!;
  const adapter = generic.adapterState;
  if (adapter.adapter === "market-v1") {
    const own = adapter.players.find((player) => player.seatId === viewerSeatId);
    return {
      publicState: { price: adapter.price, netWorth: adapter.players.map((player) => `${player.seatId}:${player.cash + player.inventory * adapter.price}`) },
      privateState: own ? { cash: own.cash, inventory: own.inventory, netWorth: own.cash + own.inventory * adapter.price } : {},
    };
  }
  if (adapter.adapter === "go-v1") return { publicState: { size: 9, board: [...adapter.board], captures: state.seats.map((seat) => `${seat.id}:${adapter.captures[seat.id] ?? 0}`), komi: adapter.komi }, privateState: {} };
  if (adapter.adapter === "xiangqi-v1") return { publicState: { width: 9, height: 10, board: [...adapter.board], redSeatId: state.seats[0].id, blackSeatId: state.seats[1].id }, privateState: {} };
  return { publicState: { scores: Object.entries(adapter.scores).map(([id, score]) => `${id}:${score}`) }, privateState: viewerSeatId ? { resources: adapter.resources[viewerSeatId] ?? 0, score: adapter.scores[viewerSeatId] ?? 0 } : {} };
}

export function projectGenericGame(state: GameState, viewerSeatId: number | null): GameView {
  if (!state.generic) throw new Error("缺少通用玩法状态");
  ensureRuntime(state);
  const request = viewerSeatId ? getGenericActionRequests(state).find((item) => item.seatId === viewerSeatId) ?? null : null;
  const visibleEvents = state.events.filter((event) => event.visibility === "public" || (event.visibility === "seat" && event.seatId === viewerSeatId));
  const visible = genericViewState(state, viewerSeatId);
  return {
    id: state.id,
    version: state.version,
    status: state.status,
    phase: state.phase,
    day: state.day,
    seats: state.seats.map((seat) => ({ id: seat.id, name: seat.name, controller: seat.controller, model: seat.model, alive: true, sheriff: false, foolRevealed: false, canVote: true, connected: seat.connected, delegated: seat.delegated })),
    events: visibleEvents,
    actionRequest: request,
    privateFacts: Object.entries(visible.privateState).map(([key, value]) => `${key}: ${value}`),
    winner: state.winner,
    winningReason: state.winningReason,
    rules: state.rules,
    gameKind: state.gameKind,
    generic: {
      category: state.generic.category,
      adapter: state.generic.blueprint.adapter,
      round: state.generic.round,
      maxRounds: state.generic.blueprint.limits.maxRounds,
      turnSeatId: state.generic.turnSeatId,
      turnMode: state.generic.blueprint.turnMode,
      stageIndex: state.generic.stageIndex,
      stage: state.generic.blueprint.turnStructure[state.generic.stageIndex] ?? "行动",
      stageCount: state.generic.blueprint.turnStructure.length,
      turnSerial: state.generic.turnSerial,
      actionsRemaining: Math.max(0, state.generic.blueprint.limits.maxActionsPerTurn - (state.generic.turnActionCounts[viewerSeatId ?? state.generic.turnSeatId] ?? 0)),
      waitingForSeatIds: getGenericActionRequests(state).map((item) => item.seatId),
      winnerSeatIds: [...state.generic.winnerSeatIds],
      ...visible,
      blueprint: structuredClone(state.generic.blueprint),
      prompts: structuredClone(state.generic.prompts),
    },
  };
}
