import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SchedulerStoreConflictError } from "../src/scheduler/scheduler-store.ts";
import { SqliteSchedulerStore } from "../src/storage/sqlite-scheduler-store.ts";

async function databasePath(t) {
  const directory = await mkdtemp(join(tmpdir(), "toloou-scheduler-store-"));
  t.after(async () => rm(directory, { recursive: true, force: true }));
  return join(directory, "scheduler.sqlite");
}

function schedule(overrides = {}) {
  return {
    schemaVersion: 1,
    scheduleId: "schedule-1",
    projectId: "project-1",
    workflowId: "workflow-1",
    workflowVersionId: "version-1",
    kind: "interval",
    intervalMs: 60_000,
    timezone: "Asia/Baghdad",
    input: { source: "timer" },
    enabled: true,
    nextRunAt: "2026-12-26T08:00:00.000Z",
    createdAt: "2026-12-25T08:00:00.000Z",
    updatedAt: "2026-12-25T08:00:00.000Z",
    revision: 0,
    ...overrides,
  };
}

test("starts disabled in manual mode and persists owner control across restart", async (t) => {
  const path = await databasePath(t);
  const first = new SqliteSchedulerStore(path, { now: () => new Date("2026-12-25T08:00:00.000Z") });
  const initial = await first.getControl();
  assert.equal(initial.enabled, false);
  assert.equal(initial.mode, "manual");
  assert.equal(initial.maxActiveOccurrences, 32);
  assert.equal(initial.revision, 1);
  const saved = await first.saveControl({
    enabled: true, mode: "automatic", maxActiveOccurrences: 12,
    updatedAt: "2026-12-25T08:05:00.000Z", revision: initial.revision,
  }, initial.revision);
  assert.equal(saved.revision, 2);
  first.close();
  const reopened = new SqliteSchedulerStore(path);
  t.after(() => reopened.close());
  assert.deepEqual(await reopened.getControl(), saved);
});

test("migrates legacy scheduler control snapshots to the safe global concurrency default", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteSchedulerStore(path);
  const control = await store.getControl();
  const { maxActiveOccurrences: _legacyField, ...legacy } = control;
  store.db.prepare("UPDATE scheduler_control SET state_json = ? WHERE singleton_id = 1")
    .run(JSON.stringify(legacy));
  store.close();
  const reopened = new SqliteSchedulerStore(path);
  t.after(() => reopened.close());
  assert.equal((await reopened.getControl()).maxActiveOccurrences, 32);
});

test("persists scheduled workflow definitions and lists enabled schedules by due time", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteSchedulerStore(path);
  t.after(() => store.close());
  const first = await store.createSchedule(schedule());
  const second = await store.createSchedule(schedule({
    scheduleId: "schedule-2", enabled: false, nextRunAt: "2026-12-25T09:00:00.000Z",
  }));
  assert.equal(first.revision, 1);
  assert.equal(second.revision, 1);
  assert.deepEqual((await store.listSchedules()).map((item) => item.scheduleId), ["schedule-2", "schedule-1"]);
  assert.deepEqual((await store.listSchedules({ enabledOnly: true })).map((item) => item.scheduleId), ["schedule-1"]);
  assert.deepEqual(await store.getSchedule("schedule-1"), first);
});

test("uses optimistic revisions across independent SQLite connections", async (t) => {
  const path = await databasePath(t);
  const first = new SqliteSchedulerStore(path);
  const second = new SqliteSchedulerStore(path);
  t.after(() => { first.close(); second.close(); });
  const created = await first.createSchedule(schedule());
  const changed = await first.saveSchedule({
    ...created, enabled: false, updatedAt: "2026-12-25T08:10:00.000Z",
  }, created.revision);
  assert.equal(changed.revision, 2);
  await assert.rejects(second.saveSchedule({ ...created, enabled: true }, created.revision), SchedulerStoreConflictError);
});

test("deletes a schedule only when the expected revision matches", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteSchedulerStore(path);
  t.after(() => store.close());
  const created = await store.createSchedule(schedule());
  await assert.rejects(store.deleteSchedule(created.scheduleId, 99), SchedulerStoreConflictError);
  await store.deleteSchedule(created.scheduleId, created.revision);
  assert.equal(await store.getSchedule(created.scheduleId), undefined);
});

test("rejects invalid intervals, timezones and memory-only database paths", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteSchedulerStore(path);
  t.after(() => store.close());
  await assert.rejects(store.createSchedule(schedule({ intervalMs: 500 })), TypeError);
  await assert.rejects(store.createSchedule(schedule({ timezone: "Mars/Olympus" })), TypeError);
  assert.throws(() => new SqliteSchedulerStore(":memory:"), TypeError);
});

test("detects stale scheduler-control writes", async (t) => {
  const path = await databasePath(t);
  const first = new SqliteSchedulerStore(path);
  const second = new SqliteSchedulerStore(path);
  t.after(() => { first.close(); second.close(); });
  const state = await first.getControl();
  await first.saveControl({ ...state, enabled: true, updatedAt: "2026-12-25T08:15:00.000Z" }, state.revision);
  await assert.rejects(second.saveControl({
    ...state, enabled: false, updatedAt: "2026-12-25T08:16:00.000Z",
  }, state.revision), SchedulerStoreConflictError);
});



test("enforces one durable global concurrency cap across independent worker connections", async (t) => {
  const path = await databasePath(t);
  const first = new SqliteSchedulerStore(path);
  const second = new SqliteSchedulerStore(path);
  t.after(() => { first.close(); second.close(); });
  await first.createSchedule(schedule());
  await first.createSchedule(schedule({ scheduleId: "schedule-2" }));
  await first.createSchedule(schedule({ scheduleId: "schedule-3" }));
  const control = await first.getControl();
  await first.saveControl({ ...control, enabled: true, mode: "automatic",
    maxActiveOccurrences: 2, updatedAt: "2026-12-26T07:59:00.000Z" }, control.revision);
  const firstClaims = await first.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-A", limit: 2, leaseMs: 30_000,
  });
  const secondClaims = await second.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-B", limit: 2, leaseMs: 30_000,
  });
  assert.equal(firstClaims.length, 2);
  assert.equal(secondClaims.length, 0);
});

test("reclaims expired claims within the global cap without opening extra capacity", async (t) => {
  const path = await databasePath(t);
  const first = new SqliteSchedulerStore(path);
  const second = new SqliteSchedulerStore(path);
  t.after(() => { first.close(); second.close(); });
  await first.createSchedule(schedule());
  await first.createSchedule(schedule({ scheduleId: "schedule-2" }));
  await first.createSchedule(schedule({ scheduleId: "schedule-3" }));
  const control = await first.getControl();
  await first.saveControl({ ...control, enabled: true, mode: "automatic",
    maxActiveOccurrences: 2, updatedAt: "2026-12-26T07:59:00.000Z" }, control.revision);
  const initial = await first.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-A", limit: 2, leaseMs: 1_000,
  });
  const recovered = await second.claimDueOccurrences({
    now: "2026-12-26T08:00:01.000Z", workerId: "worker-B", limit: 1, leaseMs: 30_000,
  });
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].occurrenceId, initial[0].occurrenceId);
  assert.equal(recovered[0].attempt, 2);
  const secondRecovery = await first.claimDueOccurrences({
    now: "2026-12-26T08:00:01.000Z", workerId: "worker-C", limit: 2, leaseMs: 30_000,
  });
  assert.equal(secondRecovery.length, 1);
  assert.equal(secondRecovery[0].occurrenceId, initial[1].occurrenceId);
  assert.equal((await first.claimDueOccurrences({
    now: "2026-12-26T08:00:01.000Z", workerId: "worker-D", limit: 2, leaseMs: 30_000,
  })).length, 0);
  await second.beginOccurrenceDispatch({
    occurrenceId: recovered[0].occurrenceId, workerId: "worker-B", now: "2026-12-26T08:00:02.000Z",
  });
  await second.settleOccurrence({
    occurrenceId: recovered[0].occurrenceId, workerId: "worker-B",
    settledAt: "2026-12-26T08:00:03.000Z", outcome: "succeeded",
  });
  assert.equal((await second.claimDueOccurrences({
    now: "2026-12-26T08:00:03.000Z", workerId: "worker-C", limit: 2, leaseMs: 30_000,
  })).length, 1);
});

test("keeps reconciliation-required ambiguous dispatches inside the global capacity budget", async (t) => {
  const path = await databasePath(t);
  const first = new SqliteSchedulerStore(path);
  const second = new SqliteSchedulerStore(path);
  t.after(() => { first.close(); second.close(); });
  await first.createSchedule(schedule());
  await first.createSchedule(schedule({ scheduleId: "schedule-2" }));
  const control = await first.getControl();
  await first.saveControl({ ...control, enabled: true, mode: "automatic",
    maxActiveOccurrences: 1, updatedAt: "2026-12-26T07:59:00.000Z" }, control.revision);
  const [claimed] = await first.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-A", limit: 1, leaseMs: 1_000,
  });
  await first.beginOccurrenceDispatch({
    occurrenceId: claimed.occurrenceId, workerId: "worker-A", now: "2026-12-26T08:00:00.500Z",
  });
  assert.equal((await second.claimDueOccurrences({
    now: "2026-12-26T08:00:01.000Z", workerId: "worker-B", limit: 1, leaseMs: 30_000,
  })).length, 0);
  assert.equal((await second.listReconciliationRequired()).length, 1);
});

test("rejects an invalid global concurrency cap", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteSchedulerStore(path);
  t.after(() => store.close());
  const control = await store.getControl();
  await assert.rejects(store.saveControl({ ...control, maxActiveOccurrences: 0 }, control.revision), TypeError);
  await assert.rejects(store.saveControl({ ...control, maxActiveOccurrences: 1_025 }, control.revision), TypeError);
});

test("renews an active occurrence lease only for its current owner", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteSchedulerStore(path);
  t.after(() => store.close());
  await store.createSchedule(schedule());
  const control = await store.getControl();
  await store.saveControl({ ...control, enabled: true, mode: "automatic" }, control.revision);
  const [claimed] = await store.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-A", leaseMs: 10_000,
  });
  assert.equal(claimed.leaseExpiresAt, "2026-12-26T08:00:10.000Z");
  await assert.rejects(store.renewOccurrenceLease({
    occurrenceId: claimed.occurrenceId, workerId: "worker-B",
    now: "2026-12-26T08:00:05.000Z", leaseMs: 10_000,
  }), SchedulerStoreConflictError);
  const renewedClaim = await store.renewOccurrenceLease({
    occurrenceId: claimed.occurrenceId, workerId: "worker-A",
    now: "2026-12-26T08:00:05.000Z", leaseMs: 10_000,
  });
  assert.equal(renewedClaim.leaseExpiresAt, "2026-12-26T08:00:15.000Z");

  const dispatching = await store.beginOccurrenceDispatch({
    occurrenceId: claimed.occurrenceId, workerId: "worker-A",
    now: "2026-12-26T08:00:06.000Z",
  });
  const renewedDispatch = await store.renewOccurrenceLease({
    occurrenceId: dispatching.occurrenceId, workerId: "worker-A",
    now: "2026-12-26T08:00:10.000Z", leaseMs: 10_000,
  });
  assert.equal(renewedDispatch.state, "dispatching");
  assert.equal(renewedDispatch.leaseExpiresAt, "2026-12-26T08:00:20.000Z");
});

test("does not renew expired or terminal occurrence leases", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteSchedulerStore(path);
  t.after(() => store.close());
  await store.createSchedule(schedule());
  const control = await store.getControl();
  await store.saveControl({ ...control, enabled: true, mode: "automatic" }, control.revision);
  const [claimed] = await store.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-A", leaseMs: 1_000,
  });
  await assert.rejects(store.renewOccurrenceLease({
    occurrenceId: claimed.occurrenceId, workerId: "worker-A",
    now: "2026-12-26T08:00:01.000Z", leaseMs: 10_000,
  }), SchedulerStoreConflictError);
});


test("lists expired claimed and dispatching leases read-only in lease order", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteSchedulerStore(path);
  t.after(() => store.close());
  await store.createSchedule(schedule());
  await store.createSchedule(schedule({ scheduleId: "schedule-2" }));
  const control = await store.getControl();
  await store.saveControl({ ...control, enabled: true, mode: "automatic" }, control.revision);
  const claimed = await store.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-A", limit: 2, leaseMs: 10_000,
  });
  assert.equal(claimed.length, 2);
  await store.beginOccurrenceDispatch({
    occurrenceId: claimed[1].occurrenceId, workerId: "worker-A",
    now: "2026-12-26T08:00:01.000Z",
  });

  assert.deepEqual(await store.listExpiredOccurrences({
    now: "2026-12-26T08:00:09.999Z",
  }), []);
  const expired = await store.listExpiredOccurrences({
    now: "2026-12-26T08:00:10.000Z",
  });
  assert.deepEqual(expired.map((item) => item.state), ["claimed", "dispatching"]);
  assert.deepEqual(expired.map((item) => item.workerId), ["worker-A", "worker-A"]);
  assert.deepEqual(expired.map((item) => item.occurrenceId), claimed.map((item) => item.occurrenceId));

  // Inspection is repeatable and must not reclaim or quarantine either row.
  const repeated = await store.listExpiredOccurrences({
    now: "2026-12-26T08:00:10.000Z",
  });
  assert.deepEqual(repeated, expired);
  const persistedStates = store.db.prepare(
    "SELECT state FROM scheduler_occurrences ORDER BY occurrence_id ASC",
  ).all().map((row) => row.state);
  assert.deepEqual(persistedStates, ["claimed", "dispatching"]);
  assert.deepEqual((await store.listExpiredOccurrences({
    now: "2026-12-26T08:00:10.000Z",
  })).map((item) => item.state), ["claimed", "dispatching"]);
});

test("validates expired lease inspection timestamps and limits", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteSchedulerStore(path);
  t.after(() => store.close());
  await assert.rejects(store.listExpiredOccurrences({ now: "not-a-date" }), TypeError);
  await assert.rejects(store.listExpiredOccurrences({
    now: "2026-12-26T08:00:00.000Z", limit: 0,
  }), RangeError);
});
