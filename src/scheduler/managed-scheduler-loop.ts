import { randomUUID } from "node:crypto";
import { SchedulerStoreConflictError } from "./scheduler-store.ts";
import type { WorkerRegistryStore } from "../storage/worker-registry-store.ts";
import {
  runSchedulerWorkerPoolTick,
  type SchedulerWorkerPoolTickOptions,
  type SchedulerWorkerPoolTickResult,
} from "./scheduler-worker-pool.ts";

export type SchedulerLoopState = "running" | "stopping" | "stopped";

export interface ManagedSchedulerLoopOptions extends SchedulerWorkerPoolTickOptions {
  /** Delay after one tick settles before the next tick starts. */
  intervalMs: number;
  /** Optional durable process-presence registry, independent of occurrence leases. */
  workerRegistry?: WorkerRegistryStore;
  /** Unique process incarnation ID; generated when a registry is configured and omitted. */
  workerInstanceId?: string;
  workerLeaseMs?: number;
  workerHeartbeatIntervalMs?: number;
  /** Clock shared by occurrence and worker heartbeat operations. */
  now?: () => Date;
  /** Injectable tick runner for deterministic tests and instrumentation. */
  runTick?: (
    options: SchedulerWorkerPoolTickOptions,
  ) => Promise<SchedulerWorkerPoolTickResult>;
  /** Receives tick and heartbeat failures. A failing error callback never terminates the loop. */
  onError?: (error: unknown) => void | Promise<void>;
}

export interface ManagedSchedulerLoop {
  getState(): SchedulerLoopState;
  getWorkerInstanceId(): string | undefined;
  /** Stops future ticks, records graceful shutdown and waits for the current tick. */
  stop(): Promise<void>;
}

function readNow(clock: () => Date): string {
  const value = clock();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new TypeError("now must return a valid Date.");
  }
  return value.toISOString();
}

/**
 * Single-process scheduler lifecycle with optional durable worker presence.
 * Presence expiry is a suspicion signal only; it never proves process death.
 */
export function startManagedSchedulerLoop(
  options: ManagedSchedulerLoopOptions,
): ManagedSchedulerLoop {
  if (!options || !Number.isInteger(options.intervalMs)
    || options.intervalMs < 10 || options.intervalMs > 86_400_000) {
    throw new RangeError("intervalMs must be an integer between 10 and 86400000.");
  }

  const runTick = options.runTick ?? runSchedulerWorkerPoolTick;
  const clock = options.now ?? (() => new Date());
  const registry = options.workerRegistry;
  const instanceId = registry
    ? (options.workerInstanceId ?? process.env.INVOCATION_ID ?? randomUUID())
    : options.workerInstanceId;
  const workerLeaseMs = options.workerLeaseMs ?? 15_000;
  const workerHeartbeatIntervalMs = options.workerHeartbeatIntervalMs ?? Math.floor(workerLeaseMs / 3);
  if (registry) {
    if (typeof instanceId !== "string" || !instanceId.trim() || instanceId.length > 128) {
      throw new TypeError("workerInstanceId must be a non-empty identifier of at most 128 characters.");
    }
    if (!Number.isInteger(workerLeaseMs) || workerLeaseMs < 1_000 || workerLeaseMs > 86_400_000) {
      throw new RangeError("workerLeaseMs must be an integer between 1000 and 86400000.");
    }
    if (!Number.isInteger(workerHeartbeatIntervalMs) || workerHeartbeatIntervalMs < 1
      || workerHeartbeatIntervalMs > Math.floor(workerLeaseMs / 2)) {
      throw new RangeError("workerHeartbeatIntervalMs must be an integer between 1 and half of workerLeaseMs.");
    }
  }

  let state: SchedulerLoopState = "running";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let inFlight: Promise<void> | undefined;
  let heartbeatInFlight: Promise<void> | undefined;
  let stopPromise: Promise<void> | undefined;
  let initialization: Promise<void>;
  let registered = false;

  const reportError = async (error: unknown): Promise<void> => {
    try {
      await options.onError?.(error);
    } catch {
      // Observability callbacks must not be able to kill scheduler lifecycle.
    }
  };

  const runCycle = async (): Promise<void> => {
    if (state !== "running") return;
    const operation = (async () => {
      try {
        await runTick(options);
      } catch (error) {
        await reportError(error);
      }
    })();
    inFlight = operation;
    await operation;
    inFlight = undefined;
    if (state === "running") {
      timer = setTimeout(() => {
        timer = undefined;
        void runCycle();
      }, options.intervalMs);
    } else {
      state = "stopped";
    }
  };

  const sendHeartbeat = (): void => {
    if (!registry || !instanceId || state !== "running" || heartbeatInFlight) return;
    heartbeatInFlight = registry.heartbeatWorker({
      workerId: options.workerId,
      instanceId,
      now: readNow(clock),
      leaseMs: workerLeaseMs,
    }).then(() => undefined).catch(async (error: unknown) => {
      await reportError(error);
      if (error instanceof SchedulerStoreConflictError) {
        // Lost/expired presence lease: stop claiming new work; never revive this incarnation.
        void loop.stop();
      }
    }).finally(() => {
      heartbeatInFlight = undefined;
    });
  };

  initialization = (async () => {
    if (registry && instanceId) {
      await registry.registerWorker({
        workerId: options.workerId,
        instanceId,
        now: readNow(clock),
        leaseMs: workerLeaseMs,
      });
      registered = true;
      if (state === "running") {
        heartbeatTimer = setInterval(sendHeartbeat, workerHeartbeatIntervalMs);
      }
    }
    if (state === "running") await runCycle();
  })().catch(async (error: unknown) => {
    await reportError(error);
    state = "stopped";
    if (heartbeatTimer !== undefined) clearInterval(heartbeatTimer);
    if (timer !== undefined) clearTimeout(timer);
  });

  const loop: ManagedSchedulerLoop = {
    getState: () => state,
    getWorkerInstanceId: () => instanceId,
    stop: (): Promise<void> => {
      if (stopPromise) return stopPromise;
      if (state === "stopped" && !registered) return Promise.resolve();
      state = "stopping";
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (heartbeatTimer !== undefined) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = undefined;
      }
      stopPromise = (async () => {
        await initialization;
        if (registry && registered && instanceId) {
          try {
            await registry.transitionWorker({
              workerId: options.workerId, instanceId, now: readNow(clock), state: "stopping",
            });
          } catch (error) {
            await reportError(error);
          }
        }
        if (inFlight) await inFlight;
        if (heartbeatInFlight) await heartbeatInFlight;
        if (registry && registered && instanceId) {
          try {
            await registry.transitionWorker({
              workerId: options.workerId, instanceId, now: readNow(clock), state: "stopped",
            });
          } catch (error) {
            await reportError(error);
          }
        }
        state = "stopped";
      })();
      return stopPromise;
    },
  };

  return loop;
}
