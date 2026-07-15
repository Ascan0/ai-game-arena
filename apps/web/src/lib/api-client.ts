export function mutationHeaders(json = true): HeadersInit {
  return {
    ...(json ? { "Content-Type": "application/json" } : {}),
    "x-ai-arena-action": "1",
  };
}

