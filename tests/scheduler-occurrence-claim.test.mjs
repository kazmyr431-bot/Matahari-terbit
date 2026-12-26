import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planIntervalOccurrence } from "../src/scheduler/interval-planner.ts";
import { SqliteSchedulerStore } from "../src/storage/sqlite-scheduler-store.ts";

async function databasePath(t) {
  const directory = await mkdtemp(join(tmpdir(), "toloou-occurrence-"));
  t.after(async () => rm(directory, { recursive: true, force: true }));
  return join(directory, "scheduler.sqlite");
}

function schedule(overrides = {}) {
  return {
    schemaVersion: 1, scheduleId: "schedule-A", projectId: "project-A",
    workflowId: "workflow-A", workflowVersionId: "version-7",
    kind: "interval", intervalMs: 60_000, timezone: "Asia/Baghdad",
    input: { task: "prepare-report" }, enabled: true,
    nextRunAt: "2026-12-26T08:00:00.000Z",
    createdAt: "2026-12-26T07:00:00.000Z",
    updatedAt: "2026-12-26T07:00:00.000Z", revision: 1,
    ...overrides,
  };
}

async function enableAutomatic(store) {
  const control = await store.getControl();
  return store.saveControl({
    ...control, enabled: true, mode: "automatic",
    updatedAt: "2026-12-26T07:59:00.000Z",
  }, control.revision);
}

test("pure interval planner returns a stable occurrence and advances from its scheduled instant", () => {
  const planned = planIntervalOccurrence(schedule(), "2026-12-26T08:02:00.000Z");
  assert.equal(planned.occurrenceId, "schedule-A|2026-12-26T08:00:00.000Z");
  assert.equal(planned.scheduledAt, "2026-12-26T08:00:00.000Z");
  assert.equal(planned.nextRunAt, "2026-12-26T08:01:00.000Z");
  assert.equal(planned.workflowVersionId, "version-7");
  assert.equal(planned.idempotencyKey, "project-A|workflow-A|version-7|schedule-A|2026-12-26T08:00:00.000Z");
  assert.equal(planIntervalOccurrence(schedule({ enabled: false }), "2026-12-26T08:02:00.000Z"), undefined);
  assert.equal(planIntervalOccurrence(schedule({ nextRunAt: "2026-12-26T08:03:00.000Z" }), "2026-12-26T08:02:00.000Z"), undefined);
});

test("manual or globally disabled scheduler never claims due work", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteSchedulerStore(path);
  t.after(() => store.close());
  await store.createSchedule(schedule());
  assert.deepEqual(await store.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-1", leaseMs: 30_000,
  }), []);
  await enableAutomatic(store);
  const control = await store.getControl();
  await store.saveControl({
    ...control, enabled: false, updatedAt: "2026-12-26T08:02:01.000Z",
  }, control.revision);
  assert.deepEqual(await store.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-1", leaseMs: 30_000,
  }), []);
});

test("claims a due occurrence atomically and advances the durable schedule cursor", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteSchedulerStore(path);
  t.after(() => store.close());
  await store.createSchedule(schedule());
  await enableAutomatic(store);
  const claimed = await store.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-1", leaseMs: 30_000,
  });
  assert.equal(claimed.length, 1);
  assert.equal(claimed[0].attempt, 1);
  assert.equal(claimed[0].workerId, "worker-1");
  assert.equal(claimed[0].workflowVersionId, "version-7");
  assert.deepEqual(claimed[0].input, { task: "prepare-report" });
  const updated = await store.getSchedule("schedule-A");
  assert.equal(updated.nextRunAt, "2026-12-26T08:01:00.000Z");
  assert.equal(updated.revision, 2);
  assert.deepEqual(await store.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-1", leaseMs: 30_000,
  }), []);
});

test("independent SQLite connections cannot claim the same occurrence twice", async (t) => {
  const path = await databasePath(t);
  const first = new SqliteSchedulerStore(path);
  const second = new SqliteSchedulerStore(path);
  t.after(() => { first.close(); second.close(); });
  await first.createSchedule(schedule());
  await enableAutomatic(first);
  const options = { now: "2026-12-26T08:00:00.000Z", leaseMs: 30_000 };
  const [a, b] = await Promise.all([
    first.claimDueOccurrences({ ...options, workerId: "worker-A" }),
    second.claimDueOccurrences({ ...options, workerId: "worker-B" }),
  ]);
  assert.equal(a.length + b.length, 1);
  assert.equal(new Set([...a, ...b].map((item) => item.occurrenceId)).size, 1);
});

test("expired lease is reclaimed with the same idempotency key and an incremented attempt", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteSchedulerStore(path);
  t.after(() => store.close());
  await store.createSchedule(schedule());
  await enableAutomatic(store);
  const first = await store.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-A", leaseMs: 5_000,
  });
  const reclaimed = await store.claimDueOccurrences({
    now: "2026-12-26T08:00:05.000Z", workerId: "worker-B", leaseMs: 5_000,
  });
  assert.equal(reclaimed.length, 1);
  assert.equal(reclaimed[0].occurrenceId, first[0].occurrenceId);
  assert.equal(reclaimed[0].idempotencyKey, first[0].idempotencyKey);
  assert.equal(reclaimed[0].attempt, 2);
  assert.equal(reclaimed[0].workerId, "worker-B");
});


test("dispatch boundary is owned by the claiming worker and terminal settlement is durable", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteSchedulerStore(path);
  t.after(() => store.close());
  await store.createSchedule(schedule());
  await enableAutomatic(store);
  const [occurrence] = await store.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-A", leaseMs: 30_000,
  });
  await assert.rejects(() => store.beginOccurrenceDispatch({
    occurrenceId: occurrence.occurrenceId, workerId: "worker-B",
    now: "2026-12-26T08:00:01.000Z",
  }), /not claimable/);
  const dispatching = await store.beginOccurrenceDispatch({
    occurrenceId: occurrence.occurrenceId, workerId: "worker-A",
    now: "2026-12-26T08:00:01.000Z",
  });
  assert.equal(dispatching.state, "dispatching");
  assert.equal(dispatching.dispatchStartedAt, "2026-12-26T08:00:01.000Z");
  const settled = await store.settleOccurrence({
    occurrenceId: occurrence.occurrenceId, workerId: "worker-A",
    settledAt: "2026-12-26T08:00:02.000Z", outcome: "succeeded",
  });
  assert.equal(settled.state, "succeeded");
  assert.equal(settled.settledAt, "2026-12-26T08:00:02.000Z");
  await assert.rejects(() => store.settleOccurrence({
    occurrenceId: occurrence.occurrenceId, workerId: "worker-A",
    settledAt: "2026-12-26T08:00:03.000Z", outcome: "succeeded",
  }), /Only the dispatching worker/);
});

test("expired dispatching work is quarantined for reconciliation and never auto-reclaimed", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteSchedulerStore(path);
  t.after(() => store.close());
  await store.createSchedule(schedule());
  await enableAutomatic(store);
  const [occurrence] = await store.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-A", leaseMs: 5_000,
  });
  await store.beginOccurrenceDispatch({
    occurrenceId: occurrence.occurrenceId, workerId: "worker-A",
    now: "2026-12-26T08:00:01.000Z",
  });
  const nextClaims = await store.claimDueOccurrences({
    now: "2026-12-26T08:00:06.000Z", workerId: "worker-B", leaseMs: 5_000,
  });
  assert.deepEqual(nextClaims, []);
  const pending = await store.listReconciliationRequired();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].state, "reconciliation_required");
  assert.equal(pending[0].occurrenceId, occurrence.occurrenceId);
  assert.equal(pending[0].idempotencyKey, occurrence.idempotencyKey);
  assert.equal(pending[0].workerId, "worker-A");
  assert.equal(pending[0].reconciliationRequiredAt, "2026-12-26T08:00:06.000Z");
});

test("an unresolved occurrence blocks overlapping work for the same schedule", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteSchedulerStore(path);
  t.after(() => store.close());
  await store.createSchedule(schedule());
  await enableAutomatic(store);
  const [first] = await store.claimDueOccurrences({
    now: "2026-12-26T08:00:00.000Z", workerId: "worker-A", leaseMs: 120_000,
  });
  await store.beginOccurrenceDispatch({
    occurrenceId: first.occurrenceId, workerId: "worker-A",
    now: "2026-12-26T08:00:01.000Z",
  });
  assert.deepEqual(await store.claimDueOccurrences({
    now: "2026-12-26T08:01:00.000Z", workerId: "worker-B", leaseMs: 30_000,
  }), []);
  await store.settleOccurrence({
    occurrenceId: first.occurrenceId, workerId: "worker-A",
    settledAt: "2026-12-26T08:01:01.000Z", outcome: "succeeded",
  });
  const [second] = await store.claimDueOccurrences({
    now: "2026-12-26T08:01:02.000Z", workerId: "worker-B", leaseMs: 30_000,
  });
  assert.equal(second.scheduledAt, "2026-12-26T08:01:00.000Z");
});
