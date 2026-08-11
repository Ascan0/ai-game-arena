import "server-only";

const SAFE_EVENT = /^[a-z][a-z0-9_.-]{1,63}$/;
const SAFE_CODE = /^[A-Z0-9_]{2,32}$/;

type OperationalLevel = "info" | "warn" | "error";

export function logOperationalEvent(
  level: OperationalLevel,
  event: string,
  details: Record<string, string | number | boolean | null | undefined> = {},
): void {
  const record: Record<string, string | number | boolean> = {
    timestamp: new Date().toISOString(),
    level,
    event: SAFE_EVENT.test(event) ? event : "operations.invalid_event",
  };
  for (const [key, value] of Object.entries(details)) {
    if (!/^[a-z][a-zA-Z0-9]{0,31}$/.test(key) || value === null || value === undefined) continue;
    if (typeof value === "number" && Number.isFinite(value)) record[key] = value;
    else if (typeof value === "boolean") record[key] = value;
    else if (typeof value === "string" && /^[A-Za-z0-9_.:-]{1,80}$/.test(value)) record[key] = value;
  }
  const line = JSON.stringify(record);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}

export function logOperationalError(event: string, error: unknown): void {
  const details: Record<string, string> = {
    errorType: error instanceof Error ? error.name.slice(0, 80) : "UnknownError",
  };
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  if (SAFE_CODE.test(code)) details.errorCode = code;
  // Intentionally omit error.message, stack, request data and environment
  // values: provider/transport exceptions may contain secrets or raw payloads.
  logOperationalEvent("error", event, details);
}
