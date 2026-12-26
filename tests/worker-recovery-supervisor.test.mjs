import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteWorkerRegistryStore } from "../src/storage/worker-registry-store.ts";
import { runWorkerRecoverySupervisorTick } from "../src/scheduler/worker-recovery-supervisor.ts";

const now = "2026-12-26T12:00:10.000Z";
const earlier = "2026-12-26T12:00:00.000Z";
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "toloou-recovery-supervisor-"));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  const registry = new SqliteWorkerRegistryStore(join(dir, "workers.sqlite"));
  t.after(() => registry.close());
  return registry;
}
const occurrence = (state, workerId = "worker-A") => ({
  occurrenceId: `occ-${state}`,
  state,
  scheduleId: "schedule-1",
  projectId: "project-1",
  workflowId: "workflow-1",
  workflowVersionId: "version-1",
  scheduledAt: earlier,
  idempotencyKey: `key-${state}`,
  input: null,
  workerId,
  claimedAt: earlier,
  leaseExpiresAt: earlier,
  attempt: 1,
});
const schedulerStore = (...items) => ({
  listExpiredOccurrences: async () => items,
});
const registerExpired = async (registry, workerId = "worker-A", instanceId = "instance-old") => {
  await registry.registerWorker({ workerId, instanceId, now: earlier, leaseMs: 1_000 });
};

test("scheduled rest or owner stop policy prevents all recovery inspection and restart", async (t) => {
  const registry = await setup(t);
  await registerExpired(registry);
  let inspected = 0;
  let restarted = 0;
  const result = await runWorkerRecoverySupervisorTick({
    workerRegistry: registry, schedulerStore: schedulerStore(), now,
    isRecoveryAllowed: () => false,
    processController: {
      inspect: async () => { inspected += 1; return "not_running"; },
      restart: async () => { restarted += 1; return { status: "failed", reason: "unexpected" }; },
    },
  });
  assert.equal(result.recoveryAllowed, false);
  assert.equal(result.inspectedWorkers, 0);
  assert.equal(inspected, 0);
  assert.equal(restarted, 0);
});

test("expired heartbeat with a still-running process is not restarted", async (t) => {
  const registry = await setup(t);
  await registerExpired(registry);
  let restarted = 0;
  const result = await runWorkerRecoverySupervisorTick({
    workerRegistry: registry, schedulerStore: schedulerStore(), now,
    isRecoveryAllowed: () => true,
    processController: {
      inspect: async () => "running",
      restart: async () => { restarted += 1; return { status: "failed", reason: "must not run" }; },
    },
  });
  assert.equal(result.items[0].disposition, "process_still_running");
  assert.equal(restarted, 0);
});

test("unknown process state fails closed and does not restart", async (t) => {
  const registry = await setup(t);
  await registerExpired(registry);
  const result = await runWorkerRecoverySupervisorTick({
    workerRegistry: registry, schedulerStore: schedulerStore(), now,
    isRecoveryAllowed: () => true,
    processController: {
      inspect: async () => "unknown",
      restart: async () => { throw new Error("must not run"); },
    },
  });
  assert.equal(result.items[0].disposition, "process_state_unknown");
});

test("confirmed-dead process is restarted idempotently and old incarnation is retired", async (t) => {
  const registry = await setup(t);
  await registerExpired(registry);
  let receivedKey = "";
  const result = await runWorkerRecoverySupervisorTick({
    workerRegistry: registry, schedulerStore: schedulerStore(), now,
    isRecoveryAllowed: () => true,
    processController: {
      inspect: async ({ workerId, instanceId }) => {
        assert.equal(workerId, "worker-A");
        assert.equal(instanceId, "instance-old");
        return "not_running";
      },
      restart: async ({ recoveryKey }) => {
        receivedKey = recoveryKey;
        await registry.registerWorker({ workerId: "worker-A", instanceId: "instance-new", now, leaseMs: 5_000 });
        return { status: "started", instanceId: "instance-new", startedAt: now, leaseMs: 5_000 };
      },
    },
  });
  assert.equal(result.restartedWorkers, 1);
  assert.equal(result.items[0].disposition, "restarted");
  assert.equal(result.items[0].newInstanceId, "instance-new");
  assert.equal(receivedKey, "worker-recovery:worker-A:instance-old");
  const old = (await registry.listWorkers({ now })).find((item) => item.instanceId === "instance-old");
  assert.equal(old?.state, "stopped");
  assert.equal(old?.health, "stopped");
});


test("old incarnation is retained until the replacement registers a healthy lease", async (t) => {
  const registry = await setup(t);
  await registerExpired(registry);
  const controller = {
    inspect: async () => "not_running",
    restart: async () => ({ status: "started", instanceId: "instance-new", startedAt: now, leaseMs: 5_000 }),
  };
  const first = await runWorkerRecoverySupervisorTick({
    workerRegistry: registry, schedulerStore: schedulerStore(), now,
    isRecoveryAllowed: () => true, processController: controller,
  });
  assert.equal(first.items[0].disposition, "replacement_starting");
  assert.equal((await registry.listWorkers({ now })).find((item) => item.instanceId === "instance-old")?.state, "active");

  await registry.registerWorker({ workerId: "worker-A", instanceId: "instance-new", now, leaseMs: 5_000 });
  const second = await runWorkerRecoverySupervisorTick({
    workerRegistry: registry, schedulerStore: schedulerStore(), now,
    isRecoveryAllowed: () => true, processController: controller,
  });
  assert.equal(second.items.find((item) => item.previousInstanceId === "instance-old")?.disposition, "replacement_already_healthy");
  assert.equal((await registry.listWorkers({ now })).find((item) => item.instanceId === "instance-old")?.state, "stopped");
});

test("healthy replacement prevents duplicate restart of an older expired incarnation", async (t) => {
  const registry = await setup(t);
  await registerExpired(registry);
  await registry.registerWorker({ workerId: "worker-A", instanceId: "instance-new", now, leaseMs: 5_000 });
  let inspected = 0;
  const result = await runWorkerRecoverySupervisorTick({
    workerRegistry: registry, schedulerStore: schedulerStore(), now,
    isRecoveryAllowed: () => true,
    processController: {
      inspect: async () => { inspected += 1; return "not_running"; },
      restart: async () => { throw new Error("must not run"); },
    },
  });
  assert.equal(result.items.find((item) => item.previousInstanceId === "instance-old")?.disposition, "replacement_already_healthy");
  assert.equal(inspected, 0);
});

test("dispatching occurrences remain reconciliation-only and are never replayed during worker restart", async (t) => {
  const registry = await setup(t);
  await registerExpired(registry);
  const result = await runWorkerRecoverySupervisorTick({
    workerRegistry: registry, schedulerStore: schedulerStore(occurrence("dispatching")),
    now, isRecoveryAllowed: () => true,
    processController: {
      inspect: async () => "not_running",
      restart: async () => {
        await registry.registerWorker({ workerId: "worker-A", instanceId: "instance-new", now, leaseMs: 5_000 });
        return { status: "started", instanceId: "instance-new", startedAt: now, leaseMs: 5_000 };
      },
    },
  });
  assert.equal(result.restartedWorkers, 1);
  assert.equal(result.dispatchReconciliationCandidates, 1);
  assert.equal(result.items[0].ambiguousDispatchCount, 1);
});

test("expired claimed and dispatching work is classified separately", async (t) => {
  const registry = await setup(t);
  await registerExpired(registry);
  const result = await runWorkerRecoverySupervisorTick({
    workerRegistry: registry,
    schedulerStore: schedulerStore(occurrence("claimed"), occurrence("dispatching", "worker-B")),
    now, isRecoveryAllowed: () => true,
    processController: {
      inspect: async () => "unknown",
      restart: async () => { throw new Error("must not run"); },
    },
  });
  assert.equal(result.expiredClaimRecoveryCandidates, 1);
  assert.equal(result.dispatchReconciliationCandidates, 1);
});

test("invalid restart incarnation is rejected without retiring the previous worker", async (t) => {
  const registry = await setup(t);
  await registerExpired(registry);
  const result = await runWorkerRecoverySupervisorTick({
    workerRegistry: registry, schedulerStore: schedulerStore(), now,
    isRecoveryAllowed: () => true,
    processController: {
      inspect: async () => "not_running",
      restart: async () => ({ status: "started", instanceId: "instance-old", startedAt: now, leaseMs: 5_000 }),
    },
  });
  assert.equal(result.items[0].disposition, "restart_error");
  assert.equal((await registry.listWorkers({ now }))[0].state, "active");
});

test("validates policy gate, timestamp and bounded inventory", async (t) => {
  const registry = await setup(t);
  const base = {
    workerRegistry: registry, schedulerStore: schedulerStore(), now,
    isRecoveryAllowed: () => true,
    processController: { inspect: async () => "unknown", restart: async () => ({ status: "failed", reason: "unused" }) },
  };
  await assert.rejects(runWorkerRecoverySupervisorTick({ ...base, now: "yesterday" }), TypeError);
  await assert.rejects(runWorkerRecoverySupervisorTick({ ...base, limit: 0 }), RangeError);
  await assert.rejects(runWorkerRecoverySupervisorTick({ ...base, isRecoveryAllowed: () => "yes" }), TypeError);
});


test("durable restart policy quarantines after the configured failed-attempt budget", async (t) => {
  const registry = await setup(t);
  await registerExpired(registry);
  const policy = { baseDelayMs: 1_000, maxDelayMs: 1_000, maxAttempts: 1, windowMs: 10_000, stableAfterMs: 2_000, jitterRatio: 0 };
  let restarts = 0;
  const controller = {
    inspect: async () => "not_running",
    restart: async () => { restarts += 1; return { status: "failed", reason: "start failed" }; },
  };
  const first = await runWorkerRecoverySupervisorTick({
    workerRegistry: registry, schedulerStore: schedulerStore(), now,
    isRecoveryAllowed: () => true, processController: controller,
    restartPolicy: policy, restartJitterSample: () => 0.5,
  });
  assert.equal(first.items[0].disposition, "restart_failed");
  assert.equal(first.items[0].restartAttempt, 1);

  const second = await runWorkerRecoverySupervisorTick({
    workerRegistry: registry, schedulerStore: schedulerStore(), now,
    isRecoveryAllowed: () => true, processController: controller,
    restartPolicy: policy, restartJitterSample: () => 0.5,
  });
  assert.equal(second.items[0].disposition, "restart_quarantined");
  assert.equal(restarts, 1);
  assert.equal((await registry.getRestartPolicy("worker-A"))?.quarantinedAt, now);
});
