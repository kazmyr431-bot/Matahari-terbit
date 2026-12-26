import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { settleVerifiedSchedulerReconciliation, SchedulerSettlementAuthorizationError } from "../src/scheduler/reconciliation-inspector.ts";
import { SqliteExecutionStore } from "../src/storage/sqlite-execution-store.ts";
import { SqliteSchedulerStore } from "../src/storage/sqlite-scheduler-store.ts";

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "toloou-settlement-"));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  const schedulerStore = new SqliteSchedulerStore(join(dir, "scheduler.sqlite"));
  const executionStore = new SqliteExecutionStore(join(dir, "execution.sqlite"));
  t.after(() => { schedulerStore.close(); executionStore.close(); });
  const control = await schedulerStore.getControl();
  await schedulerStore.saveControl({ ...control, enabled: true, mode: "automatic", updatedAt: "2026-12-26T08:00:00.000Z" }, control.revision);
  await schedulerStore.createSchedule({
    schemaVersion: 1, scheduleId: "schedule-A", projectId: "project-A", workflowId: "workflow-A",
    workflowVersionId: "version-7", kind: "interval", intervalMs: 60000, timezone: "Asia/Baghdad",
    input: { task: "build" }, enabled: true, nextRunAt: "2026-12-26T08:00:00.000Z",
    createdAt: "2026-12-26T07:00:00.000Z", updatedAt: "2026-12-26T07:00:00.000Z", revision: 1,
  });
  const [claimed] = await schedulerStore.claimDueOccurrences({ now: "2026-12-26T08:00:00.000Z", workerId: "worker-A", leaseMs: 60000 });
  await schedulerStore.beginOccurrenceDispatch({ occurrenceId: claimed.occurrenceId, workerId: "worker-A", now: "2026-12-26T08:00:01.000Z" });
  await schedulerStore.settleOccurrence({ occurrenceId: claimed.occurrenceId, workerId: "worker-A", settledAt: "2026-12-26T08:00:02.000Z", outcome: "reconciliation_required" });
  const [occurrence] = await schedulerStore.listReconciliationRequired();
  const created = await executionStore.create({
    schemaVersion: 1, executionId: "execution-A", projectId: occurrence.projectId, workflowId: occurrence.workflowId,
    workflowVersionId: occurrence.workflowVersionId, status: "succeeded", input: occurrence.input,
    idempotencyKey: occurrence.idempotencyKey, steps: [], createdAt: occurrence.scheduledAt,
    updatedAt: "2026-12-26T08:00:03.000Z", finishedAt: "2026-12-26T08:00:03.000Z", revision: 0,
  });
  return { schedulerStore, executionStore, occurrence, execution: created.execution };
}
const opts = (s, extra = {}) => ({
  schedulerStore: s.schedulerStore, executionStore: s.executionStore, occurrenceId: s.occurrence.occurrenceId,
  ownerId: "owner-1", grantedScopes: ["scheduler:reconcile:settle"], eventId: "audit-1",
  correlationId: "request-1", settledAt: "2026-12-26T08:01:00.000Z", ...extra,
});
test("owner settles only a verified terminal match and atomically persists audit", async (t) => {
  const s = await setup(t);
  const result = await settleVerifiedSchedulerReconciliation(opts(s));
  assert.equal(result.occurrence.state, "succeeded");
  assert.equal(result.occurrence.executionId, "execution-A");
  assert.equal(result.auditEvent.eventType, "scheduler.reconciliation.settled");
  assert.deepEqual(await s.schedulerStore.getReconciliationAuditEvent("audit-1"), result.auditEvent);
  assert.equal((await s.schedulerStore.listReconciliationRequired()).length, 0);
});
test("missing owner scope denies settlement without changing occurrence or writing audit", async (t) => {
  const s = await setup(t);
  await assert.rejects(settleVerifiedSchedulerReconciliation(opts(s, { grantedScopes: [] })), SchedulerSettlementAuthorizationError);
  assert.equal((await s.schedulerStore.listReconciliationRequired()).length, 1);
  assert.equal(await s.schedulerStore.getReconciliationAuditEvent("audit-1"), undefined);
});
test("concurrent settlement attempts cannot settle or audit the same occurrence twice", async (t) => {
  const s = await setup(t);
  const results = await Promise.allSettled([
    settleVerifiedSchedulerReconciliation(opts(s, { eventId: "audit-a", correlationId: "request-a" })),
    settleVerifiedSchedulerReconciliation(opts(s, { eventId: "audit-b", correlationId: "request-b" })),
  ]);
  assert.equal(results.filter(x => x.status === "fulfilled").length, 1);
  assert.equal(results.filter(x => x.status === "rejected").length, 1);
  const a = await s.schedulerStore.getReconciliationAuditEvent("audit-a");
  const b = await s.schedulerStore.getReconciliationAuditEvent("audit-b");
  assert.equal(Number(Boolean(a)) + Number(Boolean(b)), 1);
  assert.equal((await s.schedulerStore.listReconciliationRequired()).length, 0);
});
