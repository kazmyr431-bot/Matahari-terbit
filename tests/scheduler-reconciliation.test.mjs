import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectSchedulerReconciliation } from "../src/scheduler/reconciliation-inspector.ts";
import { SqliteExecutionStore } from "../src/storage/sqlite-execution-store.ts";
import { SqliteSchedulerStore } from "../src/storage/sqlite-scheduler-store.ts";

async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), "toloou-reconciliation-"));
  t.after(async () => rm(directory, { recursive: true, force: true }));
  const schedulerStore = new SqliteSchedulerStore(join(directory, "scheduler.sqlite"));
  const executionStore = new SqliteExecutionStore(join(directory, "execution.sqlite"));
  t.after(() => { schedulerStore.close(); executionStore.close(); });
  const control = await schedulerStore.getControl();
  await schedulerStore.saveControl({ ...control, enabled: true, mode: "automatic",
    updatedAt: "2026-12-26T08:00:00.000Z" }, control.revision);
  const occurrence = {
    occurrenceId: "occurrence-A", state: "dispatching", scheduleId: "schedule-A",
    projectId: "project-A", workflowId: "workflow-A", workflowVersionId: "version-7",
    scheduledAt: "2026-12-26T08:00:00.000Z", idempotencyKey: "idem-A",
    input: { task: "build" }, workerId: "worker-A", claimedAt: "2026-12-26T08:00:00.000Z",
    leaseExpiresAt: "2026-12-26T08:01:00.000Z", dispatchStartedAt: "2026-12-26T08:00:01.000Z", attempt: 1,
  };
  // Create a real dispatching occurrence through the public store boundary.
  await schedulerStore.createSchedule({
    schemaVersion: 1, scheduleId: "schedule-A", projectId: "project-A",
    workflowId: "workflow-A", workflowVersionId: "version-7", kind: "interval",
    intervalMs: 60000, timezone: "Asia/Baghdad", input: { task: "build" }, enabled: true,
    nextRunAt: "2026-12-26T09:00:00.000Z", createdAt: "2026-12-26T07:00:00.000Z",
    updatedAt: "2026-12-26T07:00:00.000Z", revision: 1,
  });
  const [claimed] = await schedulerStore.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-A", leaseMs: 60000,
  });
  const dispatching = await schedulerStore.beginOccurrenceDispatch({
    occurrenceId: claimed.occurrenceId, workerId: "worker-A", now: "2026-12-26T08:00:01.000Z",
  });
  await schedulerStore.settleOccurrence({
    occurrenceId: dispatching.occurrenceId, workerId: "worker-A",
    settledAt: "2026-12-26T08:00:02.000Z", outcome: "reconciliation_required",
  });
  return { schedulerStore, executionStore, occurrence: { ...occurrence, occurrenceId: claimed.occurrenceId } };
}

test("finds a terminal execution by scoped idempotency key when the occurrence reference was not saved", async (t) => {
  const { schedulerStore, executionStore, occurrence } = await setup(t);
  await executionStore.create({
    schemaVersion: 1, executionId: "execution-A", projectId: occurrence.projectId,
    workflowId: occurrence.workflowId, workflowVersionId: occurrence.workflowVersionId,
    status: "succeeded", input: occurrence.input, idempotencyKey: occurrence.idempotencyKey,
    steps: [], createdAt: occurrence.scheduledAt, updatedAt: occurrence.scheduledAt, revision: 0,
  });
  const result = await inspectSchedulerReconciliation({ schedulerStore, executionStore });
  assert.equal(result.length, 1);
  assert.equal(result[0].status, "matched_terminal");
  assert.equal(result[0].execution.executionId, "execution-A");
  assert.equal(result[0].recommendedAction, "settle_from_durable_execution");
  assert.equal((await schedulerStore.listReconciliationRequired()).length, 1,
    "inspection must not mutate scheduler state");
});

test("reports missing executions without suggesting automatic replay", async (t) => {
  const { schedulerStore, executionStore } = await setup(t);
  const result = await inspectSchedulerReconciliation({ schedulerStore, executionStore });
  assert.equal(result[0].status, "execution_not_found");
  assert.equal(result[0].recommendedAction, "manual_review_before_any_retry");
});
