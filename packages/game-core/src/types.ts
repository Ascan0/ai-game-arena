export type Role = "wolf" | "villager" | "seer" | "witch" | "hunter" | "fool";
export type Faction = "wolves" | "good";
export type ControllerType = "human" | "bot" | "llm";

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
  | "ended";

export type DeathCause = "wolf" | "poison" | "exile" | "hunter" | "self_destruct";
export type Winner = "good" | "wolves" | "draw";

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
  | { type: "badge_transfer"; seatId: number; targetId: number | null };

export type ActionType = GameAction["type"];

export interface ActionRequest {
  seatId: number;
  type: ActionType;
  allowedTargets: number[];
  canPass: boolean;
  channel: "public" | "private" | "wolves";
  prompt: string;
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
}
