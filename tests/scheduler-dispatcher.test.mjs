import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dispatchSchedulerOccurrence } from "../src/scheduler/durable-scheduler-dispatcher.ts";
import { SqliteExecutionStore } from "../src/storage/sqlite-execution-store.ts";
import { SqliteSchedulerStore } from "../src/storage/sqlite-scheduler-store.ts";

const definition = {
  id: "version-7",
  workflowId: "workflow-A",
  version: 7,
  createdAt: "2026-12-26T07:00:00.000Z",
  createdBy: { kind: "human", id: "owner" },
  nodes: [
    { id: "start", kind: "trigger", type: "manual", typeVersion: 1, name: "Start", parameters: {} },
    { id: "work", kind: "action", type: "append", typeVersion: 1, name: "Work", parameters: {} },
  ],
  edges: [{ id: "edge-1", sourceNodeId: "start", targetNodeId: "work" }],
  triggers: [],
};

async function paths(t) {
  const directory = await mkdtemp(join(tmpdir(), "toloou-scheduler-dispatch-"));
  t.after(async () => rm(directory, { recursive: true, force: true }));
  return { scheduler: join(directory, "scheduler.sqlite"), execution: join(directory, "execution.sqlite") };
}

async function setup(t) {
  const files = await paths(t);
  const schedulerStore = new SqliteSchedulerStore(files.scheduler);
  const executionStore = new SqliteExecutionStore(files.execution);
  t.after(() => { schedulerStore.close(); executionStore.close(); });
  await schedulerStore.createSchedule({
    schemaVersion: 1, scheduleId: "schedule-A", projectId: "project-A",
    workflowId: "workflow-A", workflowVersionId: "version-7",
    kind: "interval", intervalMs: 60_000, timezone: "Asia/Baghdad",
    input: { task: "build" }, enabled: true,
    nextRunAt: "2026-12-26T08:00:00.000Z",
    createdAt: "2026-12-26T07:00:00.000Z",
    updatedAt: "2026-12-26T07:00:00.000Z", revision: 1,
  });
  const control = await schedulerStore.getControl();
  await schedulerStore.saveControl({
    ...control, enabled: true, mode: "automatic",
    updatedAt: "2026-12-26T07:59:00.000Z",
  }, control.revision);
  const [occurrence] = await schedulerStore.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-A", leaseMs: 30_000,
  });
  return { schedulerStore, executionStore, occurrence };
}

test("dispatches a pinned occurrence and durably records its execution reference", async (t) => {
  const { schedulerStore, executionStore, occurrence } = await setup(t);
  let calls = 0;
  const result = await dispatchSchedulerOccurrence({
    schedulerStore, executionStore, occurrence, workerId: "worker-A",
    now: () => new Date("2026-12-26T08:00:01.000Z"),
    resolveWorkflow: async () => definition,
    resolveHandlers: async () => new Map([["append", ({ input }) => {
      calls += 1;
      return { ...input, completed: true };
    }]]),
  });
  assert.equal(result.occurrence.state, "succeeded");
  assert.equal(result.occurrence.executionId, "scheduler-occurrence:" + occurrence.occurrenceId);
  assert.equal(result.execution.status, "succeeded");
  assert.deepEqual(result.execution.output, { task: "build", completed: true });
  assert.equal(calls, 1);
});

test("quarantines an uncertain runner-create failure without retrying it", async (t) => {
  const { schedulerStore, occurrence } = await setup(t);
  let creates = 0;
  const unavailableExecutionStore = {
    async create() { creates += 1; throw new Error("storage outcome unavailable"); },
    async get() { return undefined; },
  };
  const result = await dispatchSchedulerOccurrence({
    schedulerStore,
    executionStore: unavailableExecutionStore,
    occurrence,
    workerId: "worker-A",
    now: () => new Date("2026-12-26T08:00:01.000Z"),
    resolveWorkflow: async () => definition,
  });
  assert.equal(result.occurrence.state, "reconciliation_required");
  assert.equal(result.occurrence.executionId, undefined);
  assert.equal(creates, 1);
});
