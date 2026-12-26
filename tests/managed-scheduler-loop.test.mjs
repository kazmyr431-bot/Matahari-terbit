import test from "node:test";
import assert from "node:assert/strict";
import {
  startManagedSchedulerLoop,
  type ManagedSchedulerLoopOptions,
} from "../src/scheduler/managed-scheduler-loop.ts";

function options(overrides: Partial<ManagedSchedulerLoopOptions> = {}): ManagedSchedulerLoopOptions {
  return {
    schedulerStore: {} as ManagedSchedulerLoopOptions["schedulerStore"],
    executionStore: {} as ManagedSchedulerLoopOptions["executionStore"],
    workerId: "loop-test",
    concurrency: 1,
    leaseMs: 1_000,
    resolveWorkflow: async () => undefined,
    intervalMs: 10,
    runTick: async () => ({
      workerId: "loop-test", claimed: 0, completedDispatches: 0, dispatchErrors: 0, items: [],
    }),
    ...overrides,
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 1_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for scheduler loop condition.");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

test("managed loop never overlaps ticks and stops future scheduling", async () => {
  let active = 0;
  let maximum = 0;
  let calls = 0;
  const loop = startManagedSchedulerLoop(options({
    runTick: async () => {
      calls += 1;
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise((resolve) => setTimeout(resolve, 25));
      active -= 1;
      return { workerId: "loop-test", claimed: 0, completedDispatches: 0, dispatchErrors: 0, items: [] };
    },
  }));

  await waitFor(() => calls >= 2);
  await loop.stop();
  const stoppedAt = calls;
  await new Promise((resolve) => setTimeout(resolve, 35));

  assert.equal(maximum, 1);
  assert.equal(calls, stoppedAt);
  assert.equal(loop.getState(), "stopped");
});

test("stop waits for an in-flight tick before reporting stopped", async () => {
  let release: (() => void) | undefined;
  let started: (() => void) | undefined;
  const tickStarted = new Promise<void>((resolve) => { started = resolve; });
  const loop = startManagedSchedulerLoop(options({
    runTick: async () => {
      started?.();
      await new Promise<void>((resolve) => { release = resolve; });
      return { workerId: "loop-test", claimed: 0, completedDispatches: 0, dispatchErrors: 0, items: [] };
    },
  }));

  await tickStarted;
  const stopping = loop.stop();
  assert.equal(loop.getState(), "stopping");
  release?.();
  await stopping;
  assert.equal(loop.getState(), "stopped");
});

test("a transient tick error is reported and a later tick still runs", async () => {
  let calls = 0;
  const errors: unknown[] = [];
  const loop = startManagedSchedulerLoop(options({
    runTick: async () => {
      calls += 1;
      if (calls === 1) throw new Error("temporary store failure");
      return { workerId: "loop-test", claimed: 0, completedDispatches: 0, dispatchErrors: 0, items: [] };
    },
    onError: (error) => { errors.push(error); },
  }));

  await waitFor(() => calls >= 2);
  await loop.stop();
  assert.equal(errors.length, 1);
  assert.equal((errors[0] as Error).message, "temporary store failure");
  assert.equal(loop.getState(), "stopped");
});
