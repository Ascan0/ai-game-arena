import type { ActionRequest, GameAction, GameView, ModelProfile } from "@ai-arena/game-core";

export interface ModelTurnInput {
  view: GameView;
  request: ActionRequest;
  profile: ModelProfile;
  seatName: string;
  signal?: AbortSignal;
}

export interface ModelUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface ModelTurnResult {
  action: GameAction;
  rawText: string;
  provider: string;
  model: string;
  latencyMs: number;
  usage?: ModelUsage;
}

export interface ModelGateway {
  completeTurn(input: ModelTurnInput): Promise<ModelTurnResult>;
  isConfigured(profile: ModelProfile): boolean;
}

export interface ProviderResponse {
  text: string;
  usage?: ModelUsage;
}

export interface ProviderAdapter {
  readonly id: string;
  isConfigured(): boolean;
  generate(model: string, system: string, prompt: string, signal?: AbortSignal): Promise<ProviderResponse>;
}
