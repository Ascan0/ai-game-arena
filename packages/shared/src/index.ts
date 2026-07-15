export interface ApiErrorBody {
  error: string;
  code?: string;
  details?: unknown;
}

export interface HealthStatus {
  ok: true;
  service: "ai-game-arena";
  storage: "memory" | "file" | "postgres";
  timestamp: string;
}

export function assertNever(value: never): never {
  throw new Error(`未处理的分支：${JSON.stringify(value)}`);
}
