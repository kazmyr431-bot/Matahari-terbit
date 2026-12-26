import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runSchedulerWorkerPoolTick } from "../src/scheduler/scheduler-worker-pool.ts";
import { SqliteExecutionStore } from "../src/storage/sqlite-execution-store.ts";
import { SqliteSchedulerStore } from "../src/storage/sqlite-scheduler-store.ts";
import { SchedulerStoreConflictError } from "../src/scheduler/scheduler-store.ts";

const instant = "2026-12-26T08:00:00.000Z";
const definition = {
  id: "version-7", workflowId: "workflow-A", version: 7,
  createdAt: "2026-12-26T07:00:00.000Z", createdBy: { kind: "human", id: "owner" },
  nodes: [
    { id: "start", kind: "trigger", type: "manual", typeVersion: 1, name: "Start", parameters: {} },
    { id: "work", kind: "action", type: "bounded-work", typeVersion: 1, name: "Work", parameters: {} },
  ],
  edges: [{ id: "edge-1", sourceNodeId: "start", targetNodeId: "work" }], triggers: [],
};

async function setup(t, count = 3) {
  const dir = await mkdtemp(join(tmpdir(), "toloou-worker-pool-"));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  const schedulerStore = new SqliteSchedulerStore(join(dir, "scheduler.sqlite"));
  const executionStore = new SqliteExecutionStore(join(dir, "execution.sqlite"));
  t.after(() => { schedulerStore.close(); executionStore.close(); });
  for (let index = 0; index < count; index += 1) {
    await schedulerStore.createSchedule({
      schemaVersion: 1, scheduleId: `schedule-${index}`, projectId: "project-A",
      workflowId: "workflow-A", workflowVersionId: "version-7",
      kind: "interval", intervalMs: 60_000, timezone: "Asia/Baghdad",
      input: { index }, enabled: true, nextRunAt: instant,
      createdAt: "2026-12-26T07:00:00.000Z", updatedAt: "2026-12-26T07:00:00.000Z", revision: 1,
    });
  }
  const control = await schedulerStore.getControl();
  await schedulerStore.saveControl({ ...control, enabled: true, mode: "automatic", updatedAt: "2026-12-26T07:59:00.000Z" }, control.revision);
  return { schedulerStore, executionStore };
}

test("one worker-pool tick dispatches no more than its configured concurrency", async (t) => {
  const { schedulerStore, executionStore } = await setup(t);
  let active = 0;
  let maximum = 0;
  const result = await runSchedulerWorkerPoolTick({
    schedulerStore, executionStore, workerId: "pool-A", concurrency: 2, leaseMs: 30_000,
    now: () => new Date(instant),
    resolveWorkflow: async () => definition,
    resolveHandlers: async () => new Map([["bounded-work", async ({ input }) => {
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
      return input;
    }]]),
  });
  assert.equal(result.claimed, 2);
  assert.equal(result.completedDispatches, 2);
  assert.equal(result.dispatchErrors, 0);
  assert.equal(maximum, 2);
  assert.equal((await schedulerStore.listReconciliationRequired()).length, 0);
  const schedules = await schedulerStore.listSchedules();
  assert.equal(schedules.filter((schedule) => schedule.nextRunAt === "2026-12-26T08:01:00.000Z").length, 2);
});

test("disabled/manual scheduler returns an empty batch without dispatching", async (t) => {
  const { schedulerStore, executionStore } = await setup(t);
  const control = await schedulerStore.getControl();
  await schedulerStore.saveControl({ ...control, enabled: false, updatedAt: "2026-12-26T08:00:01.000Z" }, control.revision);
  let resolved = 0;
  const result = await runSchedulerWorkerPoolTick({
    schedulerStore, executionStore, workerId: "pool-A", concurrency: 4, leaseMs: 30_000,
    now: () => new Date(instant),
    resolveWorkflow: async () => { resolved += 1; return definition; },
  });
  assert.equal(result.claimed, 0);
  assert.equal(result.completedDispatches, 0);
  assert.equal(resolved, 0);
});

test("a pre-dispatch conflict is reported and remains a leased claim, not a false terminal result", async (t) => {
  const { schedulerStore, executionStore } = await setup(t, 1);
  schedulerStore.beginOccurrenceDispatch = async () => { throw new Error("dispatch boundary unavailable"); };
  const result = await runSchedulerWorkerPoolTick({
    schedulerStore, executionStore, workerId: "pool-A", concurrency: 1, leaseMs: 30_000,
    now: () => new Date(instant),
    resolveWorkflow: async () => definition,
  });
  assert.equal(result.claimed, 1);
  assert.equal(result.dispatchErrors, 1);
  assert.equal(result.items[0].dispatchError, "dispatch boundary unavailable");
  const [claimed] = await schedulerStore.claimDueOccurrences({
    now: "2026-12-26T08:00:01.000Z", workerId: "pool-B", leaseMs: 30_000,
  });
  assert.equal(claimed, undefined);
});


test("renews an active occurrence lease while its worker dispatch is in flight", async (t) => {
  const { schedulerStore, executionStore } = await setup(t, 1);
  let clock = Date.parse(instant);
  let renewals = 0;
  const originalRenew = schedulerStore.renewOccurrenceLease.bind(schedulerStore);
  schedulerStore.renewOccurrenceLease = async (options) => {
    renewals += 1;
    clock += 400;
    return originalRenew({ ...options, now: new Date(clock).toISOString() });
  };

  const result = await runSchedulerWorkerPoolTick({
    schedulerStore, executionStore, workerId: "pool-heartbeat", concurrency: 1,
    leaseMs: 1_000, heartbeatIntervalMs: 10,
    now: () => new Date(clock),
    resolveWorkflow: async () => definition,
    resolveHandlers: async () => new Map([["bounded-work", async ({ input }) => {
      await new Promise((resolve) => setTimeout(resolve, 70));
      return input;
    }]]),
  });

  assert.equal(result.completedDispatches, 1);
  assert.equal(result.items[0].heartbeatError, undefined);
  assert.ok(renewals >= 1);
  const [storedRow] = schedulerStore.db.prepare(
    "SELECT snapshot_json FROM scheduler_occurrences WHERE schedule_id = ?",
  ).all("schedule-0");
  const storedOccurrence = JSON.parse(storedRow.snapshot_json);
  assert.equal(storedOccurrence.state, "succeeded");
  assert.ok(Date.parse(storedOccurrence.leaseExpiresAt) > Date.parse(instant) + 1_000);
});

test("a heartbeat failure is reported without replaying or fabricating a dispatch result", async (t) => {
  const { schedulerStore, executionStore } = await setup(t, 1);
  schedulerStore.renewOccurrenceLease = async () => { throw new Error("heartbeat storage unavailable"); };
  const result = await runSchedulerWorkerPoolTick({
    schedulerStore, executionStore, workerId: "pool-heartbeat-failure", concurrency: 1,
    leaseMs: 1_000, heartbeatIntervalMs: 10,
    now: () => new Date(instant),
    resolveWorkflow: async () => definition,
    resolveHandlers: async () => new Map([["bounded-work", async ({ input }) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return input;
    }]]),
  });

  assert.equal(result.claimed, 1);
  assert.equal(result.completedDispatches, 1);
  assert.equal(result.dispatchErrors, 0);
  assert.equal(result.items[0].heartbeatError, "heartbeat storage unavailable");
  assert.equal(result.items[0].leaseRenewalRejected, undefined);
});


test("a rejected lease renewal cooperatively cancels the active workflow handler", async (t) => {
  const { schedulerStore, executionStore } = await setup(t, 1);
  schedulerStore.renewOccurrenceLease = async () => {
    throw new SchedulerStoreConflictError("The occurrence lease is no longer renewable.");
  };
  let handlerStarted = false;
  const result = await runSchedulerWorkerPoolTick({
    schedulerStore, executionStore, workerId: "pool-lease-rejected", concurrency: 1,
    leaseMs: 1_000, heartbeatIntervalMs: 10,
    now: () => new Date(instant),
    resolveWorkflow: async () => definition,
    resolveHandlers: async () => new Map([["bounded-work", async ({ input, signal }) => {
      handlerStarted = true;
      await new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(signal.reason);
          return;
        }
        const timer = setTimeout(resolve, 1_000);
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(signal.reason);
        }, { once: true });
      });
      return input;
    }]]),
  });

  assert.equal(handlerStarted, true);
  assert.equal(result.claimed, 1);
  assert.equal(result.items[0].leaseRenewalRejected, true);
  assert.equal(result.items[0].heartbeatError, "The occurrence lease is no longer renewable.");
  assert.equal(result.dispatchErrors, 0);
  assert.equal(result.items[0].result?.execution?.status, "cancelled");
});
