export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.AUTOMATION_WORKER_ENABLED === "false") return;
  const { startAutomationWorker } = await import("./server/rooms/worker");
  startAutomationWorker();
}
