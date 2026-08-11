import type { ActionRequest, GameAction, GameView, ModelProfile } from "@ai-arena/game-core";

export interface ModelTurnInput {
  view: GameView;
  request: ActionRequest;
  profile: ModelProfile;
  credentials: ModelCredentials;
  strategy?: string;
  memory?: string;
  seatName: string;
  /** Hard provider-side cap for each generation attempt. */
  maxOutputTokens: number;
  signal?: AbortSignal;
}

export interface ModelCredentials {
  apiKey: string;
  baseUrl?: string;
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
  memory?: string;
}

export interface ModelGateway {
  completeTurn(input: ModelTurnInput): Promise<ModelTurnResult>;
}

export interface ProviderResponse {
  text: string;
  usage?: ModelUsage;
}

export interface ProviderAdapter {
  readonly id: string;
  generate(input: {
    model: string;
    apiKey: string;
    baseUrl?: string;
    temperature?: number;
    maxOutputTokens: number;
    system: string;
    prompt: string;
    signal?: AbortSignal;
  }): Promise<ProviderResponse>;
}
