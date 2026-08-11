export type Role = "wolf" | "villager" | "seer" | "witch" | "hunter" | "fool";
export type Faction = "wolves" | "good";
export type ControllerType = "human" | "bot" | "llm";
export type GameKind = "werewolf" | "market" | "go" | "xiangqi" | "strategy";

export type GenericGameCategory =
  | "economic-market"
  | "board-strategy"
  | "negotiation"
  | "auction-resource"
  | "card-strategy"
  | "custom";
export type GenericTurnMode = "turn-based" | "simultaneous" | "round-based";
export type GenericRefereeAdapter = "market-v1" | "go-v1" | "xiangqi-v1" | "strategy-v1";

export interface GenericRuleBlueprint {
  adapter: GenericRefereeAdapter;
  turnMode: GenericTurnMode;
  setup: string;
  turnStructure: string[];
  publicState: string[];
  privateState: string[];
  legalActions: string[];
  victoryConditions: string[];
  tieBreakers: string[];
  limits: {
    maxRounds: number;
    maxActionsPerTurn: number;
    actionTimeoutSeconds: number;
  };
}

export interface GenericPromptSettings {
  publicSummary: string;
  agentObjective: string;
  observationGuidance: string;
  decisionGuidance: string;
}

export type GamePhase =
  | "lobby"
  | "night_wolf_vote"
  | "night_seer"
  | "night_witch"
  | "sheriff_nomination"
  | "sheriff_speech"
  | "sheriff_vote"
  | "dawn"
  | "last_words"
  | "day_speech"
  | "day_vote"
  | "day_pk_speech"
  | "day_pk_vote"
  | "hunter_shot"
  | "badge_transfer"
  | "generic_turn"
  | "ended";

export type DeathCause = "wolf" | "poison" | "exile" | "hunter" | "self_destruct";
export type Winner = "good" | "wolves" | "players" | "draw";

export interface ModelProfile {
  provider: string;
  model: string;
  temperature?: number;
}

export interface Seat {
  id: number;
  name: string;
  controller: ControllerType;
  model?: ModelProfile;
  role: Role;
  alive: boolean;
  sheriff: boolean;
  foolRevealed: boolean;
  canVote: boolean;
  connected: boolean;
  delegated: boolean;
  seerChecks: Record<number, Faction>;
}

export type EventVisibility = "public" | "wolves" | "seat" | "system";

export interface GameEvent {
  id: string;
  sequence: number;
  day: number;
  phase: GamePhase;
  type:
    | "system"
    | "speech"
    | "private"
    | "vote"
    | "death"
    | "role_reveal"
    | "controller"
    | "result";
  message: string;
  visibility: EventVisibility;
  seatId?: number;
  targetSeatId?: number;
  createdAt: string;
  data?: Record<string, string | number | boolean | null>;
}

export interface NightState {
  wolfVotes: Record<number, number | null>;
  wolfTarget: number | null;
  seerTarget: number | null;
  savedTarget: number | null;
  poisonTarget: number | null;
}

export interface DeathRecord {
  seatId: number;
  cause: DeathCause;
}

export type ResolutionTask =
  | { type: "hunter"; seatId: number }
  | { type: "badge"; seatId: number };

export interface GameRules {
  maxDays: number;
  witchSelfSave: "first-night" | "always" | "never";
  wolfTieMeansNoKill: boolean;
  exileTieMeansNoExile: boolean;
  allowWolfSelfDestruct: boolean;
  prompts?: RulePromptSettings;
}

export interface RulePromptSettings {
  publicSummary: string;
  agentObjective: string;
  speaking: string;
  voting: string;
  wolf: string;
  seer: string;
  witch: string;
}

export interface GameState {
  id: string;
  version: number;
  seed: string;
  status: "lobby" | "playing" | "ended";
  phase: GamePhase;
  day: number;
  seats: Seat[];
  rules: GameRules;
  events: GameEvent[];
  pendingActions: Record<number, GameAction>;
  speechQueue: number[];
  speechIndex: number;
  sheriffElection: "pending" | "running" | "completed" | "lost";
  sheriffCandidates: number[];
  sheriffVoteRound: 1 | 2;
  dayPkCandidates: number[];
  night: NightState;
  witchAntidoteAvailable: boolean;
  witchPoisonAvailable: boolean;
  pendingDeaths: DeathRecord[];
  resolutionQueue: ResolutionTask[];
  activeResolution: ResolutionTask | null;
  afterResolution: "day_speech" | "last_words" | "night";
  lastWordQueue: number[];
  afterLastWords: "day_speech" | "night";
  winner: Winner | null;
  winningReason: string | null;
  gameKind?: GameKind;
  generic?: GenericRuntimeState;
}

export interface MarketPlayerState {
  seatId: number;
  cash: number;
  inventory: number;
}

export interface MarketAdapterState {
  adapter: "market-v1";
  price: number;
  players: MarketPlayerState[];
}

export interface GoAdapterState {
  adapter: "go-v1";
  size: 9;
  board: number[];
  consecutivePasses: number;
  previousBoardHash: string | null;
  captures: Record<number, number>;
  komi: number;
}

export interface XiangqiAdapterState {
  adapter: "xiangqi-v1";
  width: 9;
  height: 10;
  board: Array<string | null>;
}

export interface StrategyAdapterState {
  adapter: "strategy-v1";
  scores: Record<number, number>;
  resources: Record<number, number>;
}

export type GenericAdapterState = MarketAdapterState | GoAdapterState | XiangqiAdapterState | StrategyAdapterState;

export interface GenericPendingAction {
  seatId: number;
  actionId: string;
  sequence: number;
}

export interface GenericRuntimeState {
  category: GenericGameCategory;
  blueprint: GenericRuleBlueprint;
  prompts: GenericPromptSettings;
  round: number;
  turnSeatId: number;
  actionsTaken: number;
  /** Index into blueprint.turnStructure. Used by round-based games. */
  stageIndex: number;
  /** Increments only when the logical turn/phase changes, not for each submission. */
  turnSerial: number;
  /** Per-seat actions already submitted in the current logical turn. */
  turnActionCounts: Record<number, number>;
  /** Seats that have finished the current simultaneous phase. */
  completedSeatIds: number[];
  /** Hidden until a simultaneous phase is resolved. */
  pendingGenericActions: GenericPendingAction[];
  winnerSeatIds: number[];
  adapterState: GenericAdapterState;
}

export type GameAction =
  | { type: "wolf_vote"; seatId: number; targetId: number | null }
  | { type: "seer_check"; seatId: number; targetId: number | null }
  | {
      type: "witch_action";
      seatId: number;
      choice: "save" | "poison" | "pass";
      targetId?: number | null;
    }
  | { type: "sheriff_nominate"; seatId: number; run: boolean }
  | { type: "sheriff_vote"; seatId: number; targetId: number | null }
  | { type: "speak"; seatId: number; text: string; selfDestruct?: boolean }
  | { type: "vote"; seatId: number; targetId: number | null }
  | { type: "hunter_shoot"; seatId: number; targetId: number | null }
  | { type: "badge_transfer"; seatId: number; targetId: number | null }
  | { type: "generic_action"; seatId: number; actionId: string }
  /** Internal, replayable action. It is deliberately not accepted by the public action API. */
  | { type: "generic_timeout"; seatId: number };

export type ActionType = GameAction["type"];

export interface ActionRequest {
  seatId: number;
  type: Exclude<ActionType, "generic_timeout">;
  allowedTargets: number[];
  canPass: boolean;
  channel: "public" | "private" | "wolves";
  prompt: string;
  allowedActions?: Array<{ id: string; label: string; detail?: string }>;
}

export interface CreateGameSeat {
  id: number;
  name: string;
  controller: ControllerType;
  model?: ModelProfile;
}

export interface CreateGameInput {
  id?: string;
  seed?: string;
  seats: CreateGameSeat[];
  rules?: Partial<GameRules>;
  roles?: Role[];
}

export interface SeatView {
  id: number;
  name: string;
  controller: ControllerType;
  model?: ModelProfile;
  alive: boolean;
  sheriff: boolean;
  foolRevealed: boolean;
  canVote: boolean;
  connected: boolean;
  delegated: boolean;
  role?: Role;
}

export interface GameView {
  id: string;
  version: number;
  status: GameState["status"];
  phase: GamePhase;
  day: number;
  seats: SeatView[];
  events: GameEvent[];
  actionRequest: ActionRequest | null;
  privateFacts: string[];
  winner: Winner | null;
  winningReason: string | null;
  rules: GameRules;
  gameKind?: GameKind;
  generic?: GenericGameView;
}

export interface GenericGameView {
  category: GenericGameCategory;
  adapter: GenericRefereeAdapter;
  round: number;
  maxRounds: number;
  turnSeatId: number;
  turnMode: GenericTurnMode;
  stageIndex: number;
  stage: string;
  stageCount: number;
  turnSerial: number;
  actionsRemaining: number;
  waitingForSeatIds: number[];
  winnerSeatIds: number[];
  publicState: Record<string, string | number | boolean | null | Array<string | number | null>>;
  privateState: Record<string, string | number | boolean | null>;
  blueprint: GenericRuleBlueprint;
  prompts: GenericPromptSettings;
}
