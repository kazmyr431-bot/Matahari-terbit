import {
  runSchedulerWorkerPoolTick,
  type SchedulerWorkerPoolTickOptions,
  type SchedulerWorkerPoolTickResult,
} from "./scheduler-worker-pool.ts";

export type SchedulerLoopState = "running" | "stopping" | "stopped";

export interface ManagedSchedulerLoopOptions extends SchedulerWorkerPoolTickOptions {
  /** Delay after one tick settles before the next tick starts. */
  intervalMs: number;
  /** Injectable tick runner for deterministic tests and instrumentation. */
  runTick?: (
    options: SchedulerWorkerPoolTickOptions,
  ) => Promise<SchedulerWorkerPoolTickResult>;
  /** Receives tick failures. A failing error callback never terminates the loop. */
  onError?: (error: unknown) => void | Promise<void>;
}

export interface ManagedSchedulerLoop {
  getState(): SchedulerLoopState;
  /** Stops future ticks and waits for the current tick to settle. */
  stop(): Promise<void>;
}

/**
 * Starts a single-process scheduler loop. Ticks never overlap; cadence is
 * measured after each tick settles. Stop is graceful, not a forced cancellation
 * of handlers or external side effects.
 */
export function startManagedSchedulerLoop(
  options: ManagedSchedulerLoopOptions,
): ManagedSchedulerLoop {
  if (!options || !Number.isInteger(options.intervalMs)
    || options.intervalMs < 10 || options.intervalMs > 86_400_000) {
    throw new RangeError("intervalMs must be an integer between 10 and 86400000.");
  }

  const runTick = options.runTick ?? runSchedulerWorkerPoolTick;
  let state: SchedulerLoopState = "running";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<void> | undefined;
  let stopPromise: Promise<void> | undefined;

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

  void runCycle();

  return {
    getState: () => state,
    stop: (): Promise<void> => {
      if (stopPromise) return stopPromise;
      if (state === "stopped") return Promise.resolve();

      state = "stopping";
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }

      stopPromise = (async () => {
        if (inFlight) await inFlight;
        state = "stopped";
      })();
      return stopPromise;
    },
  };
}
