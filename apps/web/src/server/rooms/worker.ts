import "server-only";
import { randomUUID } from "node:crypto";
import { getRoomRepository } from "./repository";
import { processAutomationJob } from "./service";
import { getAuthRepository } from "../auth/repository";
import { observeWorkerEvent, observeWorkerPoll } from "../operations/metrics";
import { logOperationalError, logOperationalEvent } from "../operations/logger";
import { cleanupExpiredRateLimits } from "../security";

const workerId = `web-${process.pid}-${randomUUID()}`;
const leaseMs = 180_000;
const leaseRenewalMs = 30_000;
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
      observeWorkerPoll();
      const repository = getRoomRepository();
      if (Date.now() - lastCleanupAt > 60 * 60 * 1_000) {
        const [roomsCleaned, sessionsCleaned, rateLimitsCleaned] = await Promise.all([
          repository.cleanupExpired(),
          getAuthRepository().cleanupExpired(),
          cleanupExpiredRateLimits(),
        ]);
        observeWorkerEvent("rooms_cleaned", roomsCleaned);
        observeWorkerEvent("sessions_cleaned", sessionsCleaned);
        observeWorkerEvent("rate_limits_cleaned", rateLimitsCleaned);
        lastCleanupAt = Date.now();
      }
      const job = await repository.claimJob(workerId, leaseMs);
      if (job) {
        observeWorkerEvent("job_claimed");
        let leaseActive = true;
        let leaseTimer: ReturnType<typeof setTimeout> | undefined;
        const renewLease = async () => {
          if (!leaseActive) return;
          try {
            if (!await repository.renewJobLease(job.id, workerId, leaseMs)) {
              logOperationalEvent("warn", "worker.lease_lost", { jobId: job.id });
              leaseActive = false;
              return;
            }
          } catch (error) {
            logOperationalError("worker.lease_renewal_failed", error);
          }
          if (leaseActive) leaseTimer = setTimeout(renewLease, leaseRenewalMs);
        };
        leaseTimer = setTimeout(renewLease, leaseRenewalMs);
        try {
          await processAutomationJob(job, workerId);
        } finally {
          leaseActive = false;
          if (leaseTimer) clearTimeout(leaseTimer);
        }
        observeWorkerPoll(true);
        continue;
      }
    } catch (error) {
      observeWorkerEvent("loop_error");
      logOperationalError("worker.loop_error", error);
      // Provider errors are persisted as sanitized room state. Infrastructure
      // failures are retried by the durable lease without logging secrets.
    }
    await waitForWork();
  }
}

export function startAutomationWorker(): void {
  if (started) return;
  started = true;
  logOperationalEvent("info", "worker.started");
  void run();
}

export function kickAutomationWorker(): void {
  if (process.env.AUTOMATION_WORKER_ENABLED === "false") return;
  startAutomationWorker();
  wake?.();
}
