import "server-only";
import { randomUUID } from "node:crypto";
import { getRoomRepository } from "./repository";
import { processAutomationJob } from "./service";
import { getAuthRepository } from "../auth/repository";

const workerId = `web-${process.pid}-${randomUUID()}`;
const leaseMs = 90_000;
let started = false;
let wake: (() => void) | null = null;
let lastCleanupAt = 0;

function waitForWork(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      wake = null;
      resolve();
    }, 2_000);
    wake = () => {
      clearTimeout(timer);
      wake = null;
      resolve();
    };
  });
}

async function run(): Promise<void> {
  while (started) {
    try {
      const repository = getRoomRepository();
      if (Date.now() - lastCleanupAt > 60 * 60 * 1_000) {
        await Promise.all([repository.cleanupExpired(), getAuthRepository().cleanupExpired()]);
        lastCleanupAt = Date.now();
      }
      const job = await repository.claimJob(workerId, leaseMs);
      if (job) {
        await processAutomationJob(job, workerId);
        continue;
      }
    } catch {
      // Provider errors are persisted as sanitized room state. Infrastructure
      // failures are retried by the durable lease without logging secrets.
    }
    await waitForWork();
  }
}

export function startAutomationWorker(): void {
  if (started) return;
  started = true;
  void run();
}

export function kickAutomationWorker(): void {
  startAutomationWorker();
  wake?.();
}
