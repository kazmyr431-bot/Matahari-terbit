import type { SchedulerStore } from "./scheduler-store.ts";
import { inspectExpiredSchedulerLeases } from "./expired-lease-supervisor.ts";
import { DEFAULT_WORKER_RESTART_POLICY, type WorkerRegistryStore, type WorkerRestartPolicyConfig } from "../storage/worker-registry-store.ts";

export type WorkerProcessObservation = "running" | "not_running" | "unknown";

export interface WorkerProcessController {
  /**
   * Must use an OS/service-manager level observation, not heartbeat expiry,
   * before returning not_running. Unknown is the safe fallback.
   */
  inspect(options: { workerId: string; instanceId: string }): Promise<WorkerProcessObservation>;
  /**
   * Must be idempotent for recoveryKey across supervisor retries/restarts.
   * The new process is responsible for registering its own fresh incarnation
   * when its managed worker loop starts.
   */
  restart(options: {
    workerId: string;
    previousInstanceId: string;
    recoveryKey: string;
  }): Promise<
    | { status: "started"; instanceId: string; startedAt: string; leaseMs: number }
    | { status: "failed"; reason: string }
  >;
}

export type WorkerRecoveryDisposition =
  | "healthy"
  | "not_suspected"
  | "replacement_already_healthy"
  | "replacement_starting"
  | "process_still_running"
  | "process_state_unknown"
  | "restarted"
  | "restart_failed"
  | "restart_error"
  | "restart_backoff"
  | "restart_quarantined"
  | "registry_transition_error";

export interface WorkerRecoveryItem {
  workerId: string;
  previousInstanceId: string;
  disposition: WorkerRecoveryDisposition;
  reason?: string;
  newInstanceId?: string;
  expiredClaimCount: number;
  ambiguousDispatchCount: number;
  restartAttempt?: number;
  nextRestartAt?: string;
}

export interface WorkerRecoverySupervisorResult {
  observedAt: string;
  recoveryAllowed: boolean;
  inspectedWorkers: number;
  restartedWorkers: number;
  skippedWorkers: number;
  items: WorkerRecoveryItem[];
  expiredClaimRecoveryCandidates: number;
  dispatchReconciliationCandidates: number;
}

/**
 * One bounded, idempotent recovery-supervisor pass.
 *
 * A missed heartbeat is only suspicion. A process is restarted only after the
 * trusted host adapter independently confirms that exact incarnation is not
 * running. Dispatching occurrences remain reconciliation-only and are never
 * replayed by this supervisor.
 */
export async function runWorkerRecoverySupervisorTick(options: {
  workerRegistry: WorkerRegistryStore;
  schedulerStore: Pick<SchedulerStore, "listExpiredOccurrences">;
  processController: WorkerProcessController;
  now: string;
  /** Trusted server-side policy gate; never derive this from model/browser input. */
  isRecoveryAllowed: () => boolean | Promise<boolean>;
  limit?: number;
  restartPolicy?: WorkerRestartPolicyConfig;
  restartJitterSample?: () => number;
}): Promise<WorkerRecoverySupervisorResult> {
  if (!options || !options.workerRegistry || !options.schedulerStore
    || !options.processController || typeof options.isRecoveryAllowed !== "function") {
    throw new TypeError("workerRegistry, schedulerStore, processController and isRecoveryAllowed are required.");
  }
  if (typeof options.now !== "string" || !Number.isFinite(Date.parse(options.now))
    || new Date(Date.parse(options.now)).toISOString() !== options.now) {
    throw new TypeError("now must be a canonical ISO-8601 UTC timestamp.");
  }
  const limit = options.limit ?? 100;
  if (!Number.isInteger(limit) || limit < 1 || limit > 10_000) {
    throw new RangeError("limit must be an integer between 1 and 10000.");
  }

  const allowed = await options.isRecoveryAllowed();
  if (typeof allowed !== "boolean") {
    throw new TypeError("isRecoveryAllowed must resolve to a boolean.");
  }
  if (!allowed) {
    return {
      observedAt: options.now,
      recoveryAllowed: false,
      inspectedWorkers: 0,
      restartedWorkers: 0,
      skippedWorkers: 0,
      items: [],
      expiredClaimRecoveryCandidates: 0,
      dispatchReconciliationCandidates: 0,
    };
  }

  const [workers, expired] = await Promise.all([
    options.workerRegistry.listWorkers({ now: options.now, limit }),
    inspectExpiredSchedulerLeases({ schedulerStore: options.schedulerStore, now: options.now, limit }),
  ]);
  const healthyWorkerIds = new Set(
    workers.filter((worker) => worker.state === "active" && worker.health === "healthy")
      .map((worker) => worker.workerId),
  );
  const occurrencesByWorker = new Map<string, { claims: number; dispatches: number }>();
  for (const item of expired.items) {
    const counts = occurrencesByWorker.get(item.workerId) ?? { claims: 0, dispatches: 0 };
    if (item.disposition === "claim_recovery_candidate") counts.claims += 1;
    else counts.dispatches += 1;
    occurrencesByWorker.set(item.workerId, counts);
  }

  const items: WorkerRecoveryItem[] = [];
  for (const worker of workers) {
    const counts = occurrencesByWorker.get(worker.workerId) ?? { claims: 0, dispatches: 0 };
    const base = {
      workerId: worker.workerId,
      previousInstanceId: worker.instanceId,
      expiredClaimCount: counts.claims,
      ambiguousDispatchCount: counts.dispatches,
    };
    if (worker.state !== "active" || worker.health !== "suspected_unavailable") {
      if (worker.state === "active" && worker.health === "healthy") {
        await options.workerRegistry.resetRestartPolicyAfterStable({ workerId: worker.workerId, now: options.now, startedAt: worker.startedAt, stableAfterMs: (options.restartPolicy ?? DEFAULT_WORKER_RESTART_POLICY).stableAfterMs });
      }
      items.push({ ...base, disposition: worker.health === "healthy" ? "healthy" : "not_suspected" });
      continue;
    }
    if (healthyWorkerIds.has(worker.workerId)) {
      try {
        await options.workerRegistry.transitionWorker({
          workerId: worker.workerId,
          instanceId: worker.instanceId,
          now: options.now,
          state: "stopped",
        });
        items.push({ ...base, disposition: "replacement_already_healthy" });
      } catch (error) {
        items.push({
          ...base,
          disposition: "registry_transition_error",
          reason: error instanceof Error ? error.message : "Could not retire the superseded worker incarnation.",
        });
      }
      continue;
    }

    let observation: WorkerProcessObservation;
    try {
      observation = await options.processController.inspect({
        workerId: worker.workerId, instanceId: worker.instanceId,
      });
    } catch (error) {
      items.push({ ...base, disposition: "process_state_unknown", reason: error instanceof Error ? error.message : "Process inspection failed." });
      continue;
    }
    if (observation === "running") {
      items.push({ ...base, disposition: "process_still_running" });
      continue;
    }
    if (observation !== "not_running") {
      items.push({ ...base, disposition: "process_state_unknown" });
      continue;
    }

    const config = options.restartPolicy ?? DEFAULT_WORKER_RESTART_POLICY;
    const policyDecision = await options.workerRegistry.claimRestartAttempt({ workerId: worker.workerId, now: options.now, config, jitterSample: options.restartJitterSample?.() ?? Math.random() });
    if (!policyDecision.allowed) {
      items.push({ ...base, disposition: policyDecision.reason === "quarantined" ? "restart_quarantined" : "restart_backoff", nextRestartAt: policyDecision.nextAllowedAt });
      continue;
    }
    const recoveryKey = `worker-recovery:${worker.workerId}:${worker.instanceId}`;
    let restart: Awaited<ReturnType<WorkerProcessController["restart"]>>;
    try {
      restart = await options.processController.restart({
        workerId: worker.workerId,
        previousInstanceId: worker.instanceId,
        recoveryKey,
      });
    } catch (error) {
      await options.workerRegistry.recordRestartFailure({ workerId: worker.workerId, now: options.now, failureCode: "controller_error", maxAttempts: config.maxAttempts }).catch(() => {});
      items.push({ ...base, disposition: "restart_error", restartAttempt: policyDecision.attempt, nextRestartAt: policyDecision.nextAllowedAt, reason: error instanceof Error ? error.message : "Process restart failed." });
      continue;
    }
    if (!restart || typeof restart !== "object" || !("status" in restart)) {
      await options.workerRegistry.recordRestartFailure({ workerId: worker.workerId, now: options.now, failureCode: "invalid_result", maxAttempts: config.maxAttempts }).catch(() => {});
      items.push({ ...base, disposition: "restart_error", restartAttempt: policyDecision.attempt, nextRestartAt: policyDecision.nextAllowedAt, reason: "Process controller returned an invalid restart result." });
      continue;
    }
    if (restart.status === "failed") {
      await options.workerRegistry.recordRestartFailure({ workerId: worker.workerId, now: options.now, failureCode: "controller_failed", maxAttempts: config.maxAttempts }).catch(() => {});
      items.push({ ...base, disposition: "restart_failed", restartAttempt: policyDecision.attempt, nextRestartAt: policyDecision.nextAllowedAt, reason: restart.reason });
      continue;
    }
    if (typeof restart.instanceId !== "string" || !restart.instanceId.trim()
      || restart.instanceId === worker.instanceId
      || typeof restart.startedAt !== "string" || !Number.isFinite(Date.parse(restart.startedAt))
      || new Date(Date.parse(restart.startedAt)).toISOString() !== restart.startedAt
      || !Number.isInteger(restart.leaseMs) || restart.leaseMs < 1_000 || restart.leaseMs > 86_400_000) {
      await options.workerRegistry.recordRestartFailure({ workerId: worker.workerId, now: options.now, failureCode: "invalid_result", maxAttempts: config.maxAttempts }).catch(() => {});
      items.push({ ...base, disposition: "restart_error", restartAttempt: policyDecision.attempt, nextRestartAt: policyDecision.nextAllowedAt, reason: "Process controller returned an invalid new incarnation." });
      continue;
    }

    try {
      // A host manager reporting an active process is not application readiness.
      // The new worker must first register its own invocation identity and lease.
      const latestWorkers = await options.workerRegistry.listWorkers({ now: options.now, limit: 10_000 });
      const replacement = latestWorkers.find((candidate) =>
        candidate.workerId === worker.workerId && candidate.instanceId === restart.instanceId);
      if (!replacement || replacement.state !== "active" || replacement.health !== "healthy") {
        items.push({
          ...base,
          disposition: "replacement_starting",
          newInstanceId: restart.instanceId,
          restartAttempt: policyDecision.attempt,
          nextRestartAt: policyDecision.nextAllowedAt,
          reason: "Host process is running; waiting for the new worker to register a healthy lease.",
        });
        continue;
      }
      await options.workerRegistry.transitionWorker({
        workerId: worker.workerId,
        instanceId: worker.instanceId,
        now: options.now,
        state: "stopped",
      });
      await options.workerRegistry.resetRestartPolicyAfterStable({ workerId: worker.workerId, now: options.now, startedAt: replacement.startedAt, stableAfterMs: config.stableAfterMs });
      items.push({ ...base, disposition: "restarted", newInstanceId: restart.instanceId, restartAttempt: policyDecision.attempt, nextRestartAt: policyDecision.nextAllowedAt });
    } catch (error) {
      await options.workerRegistry.recordRestartFailure({ workerId: worker.workerId, now: options.now, failureCode: "readiness_failed", maxAttempts: config.maxAttempts }).catch(() => {});
      items.push({
        ...base,
        disposition: "registry_transition_error",
        newInstanceId: restart.instanceId,
        reason: error instanceof Error ? error.message : "Could not retire the previous worker incarnation.",
      });
    }
  }

  const restartedWorkers = items.filter((item) => item.disposition === "restarted").length;
  return {
    observedAt: options.now,
    recoveryAllowed: true,
    inspectedWorkers: items.length,
    restartedWorkers,
    skippedWorkers: items.length - restartedWorkers,
    items,
    expiredClaimRecoveryCandidates: expired.claimRecoveryCandidates,
    dispatchReconciliationCandidates: expired.dispatchReconciliationCandidates,
  };
}
