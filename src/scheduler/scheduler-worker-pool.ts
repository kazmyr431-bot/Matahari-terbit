import type { ExecutionStore } from "../storage/execution-store.ts";
import {
  dispatchSchedulerOccurrence,
  type SchedulerDispatchResult,
} from "./durable-scheduler-dispatcher.ts";
import type { NodeHandler } from "../engine/workflow-engine.ts";
import type { WorkflowDefinition } from "../domain/workflow.ts";
import { SchedulerStoreConflictError, type SchedulerOccurrence, type SchedulerStore } from "./scheduler-store.ts";

export interface SchedulerWorkerPoolTickOptions {
  schedulerStore: SchedulerStore;
  executionStore: ExecutionStore;
  workerId: string;
  concurrency: number;
  leaseMs: number;
  heartbeatIntervalMs?: number;
  resolveWorkflow: (occurrence: SchedulerOccurrence) => Promise<WorkflowDefinition | undefined>;
  resolveHandlers?: (occurrence: SchedulerOccurrence) => Promise<ReadonlyMap<string, NodeHandler> | undefined>;
  now?: () => Date;
}

export interface SchedulerWorkerPoolItem {
  occurrenceId: string;
  result?: SchedulerDispatchResult;
  dispatchError?: string;
  heartbeatError?: string;
  leaseRenewalRejected?: boolean;
}

export interface SchedulerWorkerPoolTickResult {
  workerId: string;
  claimed: number;
  completedDispatches: number;
  dispatchErrors: number;
  items: SchedulerWorkerPoolItem[];
}

/**
 * Runs one bounded scheduler batch. This is deliberately a one-shot tick, not
 * a daemon: callers own cadence, lifecycle and graceful shutdown.
 */
export async function runSchedulerWorkerPoolTick(
  options: SchedulerWorkerPoolTickOptions,
): Promise<SchedulerWorkerPoolTickResult> {
  if (!options || typeof options.workerId !== "string" || !options.workerId.trim()) {
    throw new TypeError("A non-empty workerId is required.");
  }
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > 32) {
    throw new RangeError("concurrency must be an integer between 1 and 32.");
  }
  if (!Number.isInteger(options.leaseMs) || options.leaseMs < 1_000 || options.leaseMs > 86_400_000) {
    throw new RangeError("leaseMs must be between 1000 and 86400000.");
  }
  if (typeof options.resolveWorkflow !== "function") {
    throw new TypeError("resolveWorkflow is required.");
  }

  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? Math.max(250, Math.floor(options.leaseMs / 3));
  if (!Number.isInteger(heartbeatIntervalMs) || heartbeatIntervalMs < 1
    || heartbeatIntervalMs > Math.floor(options.leaseMs / 2)) {
    throw new RangeError("heartbeatIntervalMs must be an integer between 1 and half of leaseMs.");
  }

  const now = options.now ?? (() => new Date());
  const claimedAt = now();
  if (!(claimedAt instanceof Date) || !Number.isFinite(claimedAt.getTime())) {
    throw new TypeError("now must return a valid Date.");
  }
  const workerId = options.workerId.trim();
  const occurrences = await options.schedulerStore.claimDueOccurrences({
    now: claimedAt.toISOString(),
    workerId,
    limit: options.concurrency,
    leaseMs: options.leaseMs,
  });

  const items = await Promise.all(occurrences.map(async (occurrence): Promise<SchedulerWorkerPoolItem> => {
    let heartbeatError: string | undefined;
    let leaseRenewalRejected = false;
    const cancellation = new AbortController();
    let heartbeatInFlight = false;
    let heartbeatPromise: Promise<void> | undefined;
    let result: SchedulerDispatchResult | undefined;
    let dispatchError: string | undefined;

    const heartbeatTimer = setInterval(() => {
      if (heartbeatInFlight || heartbeatError !== undefined) return;
      heartbeatInFlight = true;
      heartbeatPromise = options.schedulerStore.renewOccurrenceLease({
        occurrenceId: occurrence.occurrenceId,
        workerId,
        now: now().toISOString(),
        leaseMs: options.leaseMs,
      }).then(() => undefined).catch((error: unknown) => {
        heartbeatError = error instanceof Error ? error.message : "Unknown scheduler lease heartbeat error.";
        if (error instanceof SchedulerStoreConflictError) {
          leaseRenewalRejected = true;
          cancellation.abort(error);
        }
        clearInterval(heartbeatTimer);
      }).finally(() => {
        heartbeatInFlight = false;
      });
    }, heartbeatIntervalMs);

    try {
      result = await dispatchSchedulerOccurrence({
        schedulerStore: options.schedulerStore,
        executionStore: options.executionStore,
        occurrence,
        workerId,
        resolveWorkflow: options.resolveWorkflow,
        resolveHandlers: options.resolveHandlers,
        now,
        signal: cancellation.signal,
      });
    } catch (error) {
      // Before the durable dispatch boundary, leave the claim leased for safe
      // expiry/reclaim. Never invent a terminal result or replay an uncertain run.
      dispatchError = error instanceof Error ? error.message : "Unknown scheduler dispatch error.";
    } finally {
      // Stop future renewals and wait for any renewal already in flight before
      // returning a terminal dispatch result.
      clearInterval(heartbeatTimer);
      if (heartbeatPromise) await heartbeatPromise;
    }

    return {
      occurrenceId: occurrence.occurrenceId,
      ...(result === undefined ? {} : { result }),
      ...(dispatchError === undefined ? {} : { dispatchError }),
      ...(heartbeatError === undefined ? {} : { heartbeatError }),
      ...(leaseRenewalRejected ? { leaseRenewalRejected: true } : {}),
    };
  }));

  return {
    workerId,
    claimed: occurrences.length,
    completedDispatches: items.filter((item) => item.result !== undefined).length,
    dispatchErrors: items.filter((item) => item.dispatchError !== undefined).length,
    items,
  };
}
