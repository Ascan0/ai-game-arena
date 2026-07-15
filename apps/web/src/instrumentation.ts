export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startAutomationWorker } = await import("./server/rooms/worker");
  startAutomationWorker();
}
