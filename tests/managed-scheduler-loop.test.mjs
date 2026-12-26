import test from "node:test";
import assert from "node:assert/strict";
import { startManagedSchedulerLoop } from "../src/scheduler/managed-scheduler-loop.ts";

function options(overrides = {}) {
  return {
    schedulerStore: {},
    executionStore: {},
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

async function waitFor(predicate, timeoutMs = 1_000) {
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
  let release;
  let started;
  const tickStarted = new Promise((resolve) => { started = resolve; });
  const loop = startManagedSchedulerLoop(options({
    runTick: async () => {
      started?.();
      await new Promise((resolve) => { release = resolve; });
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
  const errors = [];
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
  assert.equal(errors[0].message, "temporary store failure");
  assert.equal(loop.getState(), "stopped");
});

test("managed loop registers a process incarnation, heartbeats while idle and records graceful stop", async () => {
  const calls = [];
  const workerRegistry = {
    async registerWorker(input) { calls.push(["register", input]); },
    async heartbeatWorker(input) { calls.push(["heartbeat", input]); },
    async transitionWorker(input) { calls.push(["transition", input]); },
    async listWorkers() { return []; },
  };
  let ticks = 0;
  const loop = startManagedSchedulerLoop(options({
    workerRegistry,
    workerInstanceId: "process-incarnation-1",
    workerLeaseMs: 1_000,
    workerHeartbeatIntervalMs: 10,
    now: () => new Date("2026-12-26T10:00:00.000Z"),
    intervalMs: 100,
    runTick: async () => {
      ticks += 1;
      return { workerId: "loop-test", claimed: 0, completedDispatches: 0, dispatchErrors: 0, items: [] };
    },
  }));
  await waitFor(() => calls.some(([kind]) => kind === "heartbeat"));
  assert.equal(calls[0][0], "register");
  assert.equal(calls[0][1].instanceId, "process-incarnation-1");
  await loop.stop();
  assert.ok(calls.some(([kind, input]) => kind === "transition" && input.state === "stopping"));
  assert.ok(calls.some(([kind, input]) => kind === "transition" && input.state === "stopped"));
  assert.equal(loop.getState(), "stopped");
  assert.ok(ticks >= 1);
});

test("managed loop uses the systemd invocation ID as its durable process incarnation", async () => {
  const previous = process.env.INVOCATION_ID;
  process.env.INVOCATION_ID = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const calls = [];
  const workerRegistry = {
    async registerWorker(input) { calls.push(["register", input]); },
    async heartbeatWorker(input) { calls.push(["heartbeat", input]); },
    async transitionWorker(input) { calls.push(["transition", input]); },
    async listWorkers() { return []; },
  };
  try {
    const loop = startManagedSchedulerLoop(options({
      workerRegistry,
      workerLeaseMs: 1_000,
      workerHeartbeatIntervalMs: 100,
      intervalMs: 100,
    }));
    await waitFor(() => calls.some(([kind]) => kind === "register"));
    assert.equal(loop.getWorkerInstanceId(), "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    assert.equal(calls[0][1].instanceId, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    await loop.stop();
  } finally {
    if (previous === undefined) delete process.env.INVOCATION_ID;
    else process.env.INVOCATION_ID = previous;
  }
});
