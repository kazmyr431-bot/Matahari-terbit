import test from "node:test";
import assert from "node:assert/strict";
import { inspectExpiredSchedulerLeases } from "../src/scheduler/expired-lease-supervisor.ts";

const now = "2026-12-26T08:10:00.000Z";
const expired = (overrides = {}) => ({
  occurrenceId: "occurrence-1",
  state: "claimed",
  workerId: "worker-A",
  leaseExpiresAt: "2026-12-26T08:09:00.000Z",
  ...overrides,
});

function storeWith(rows) {
  let calls = 0;
  return {
    store: {
      async listExpiredOccurrences(options) {
        calls += 1;
        assert.deepEqual(options, { now, limit: 100 });
        return structuredClone(rows);
      },
    },
    getCalls: () => calls,
  };
}

test("builds a read-only expired-lease report grouped by worker", async () => {
  const fixture = storeWith([
    expired({ occurrenceId: "claim-A", workerId: "worker-A", leaseExpiresAt: "2026-12-26T08:08:00.000Z" }),
    expired({ occurrenceId: "dispatch-B", state: "dispatching", workerId: "worker-B" }),
    expired({ occurrenceId: "claim-A2", workerId: "worker-A", leaseExpiresAt: "2026-12-26T08:07:00.000Z" }),
  ]);
  const report = await inspectExpiredSchedulerLeases({ schedulerStore: fixture.store, now });

  assert.equal(fixture.getCalls(), 1);
  assert.equal(report.observedAt, now);
  assert.equal(report.scanned, 3);
  assert.equal(report.claimRecoveryCandidates, 2);
  assert.equal(report.dispatchReconciliationCandidates, 1);
  assert.deepEqual(report.items.map((item) => item.disposition), [
    "claim_recovery_candidate",
    "dispatch_reconciliation_candidate",
    "claim_recovery_candidate",
  ]);
  assert.deepEqual(report.workers, [
    {
      workerId: "worker-A",
      occurrenceCount: 2,
      claimRecoveryCandidates: 2,
      dispatchReconciliationCandidates: 0,
      oldestLeaseExpiresAt: "2026-12-26T08:07:00.000Z",
    },
    {
      workerId: "worker-B",
      occurrenceCount: 1,
      claimRecoveryCandidates: 0,
      dispatchReconciliationCandidates: 1,
      oldestLeaseExpiresAt: "2026-12-26T08:09:00.000Z",
    },
  ]);
});

test("returns a stable empty report when no lease has expired", async () => {
  const fixture = storeWith([]);
  const report = await inspectExpiredSchedulerLeases({ schedulerStore: fixture.store, now });
  assert.deepEqual(report, {
    observedAt: now,
    limit: 100,
    scanned: 0,
    claimRecoveryCandidates: 0,
    dispatchReconciliationCandidates: 0,
    items: [],
    workers: [],
  });
});

test("passes a caller-supplied bounded inventory limit to the store", async () => {
  let received;
  const schedulerStore = {
    async listExpiredOccurrences(options) {
      received = options;
      return [];
    },
  };
  const report = await inspectExpiredSchedulerLeases({ schedulerStore, now, limit: 7 });
  assert.deepEqual(received, { now, limit: 7 });
  assert.equal(report.limit, 7);
});

test("rejects invalid timestamps, limits and store contracts before inspection", async () => {
  const schedulerStore = { async listExpiredOccurrences() { throw new Error("must not run"); } };
  await assert.rejects(inspectExpiredSchedulerLeases({ schedulerStore, now: "not-a-date" }), TypeError);
  await assert.rejects(inspectExpiredSchedulerLeases({ schedulerStore, now, limit: 0 }), RangeError);
  await assert.rejects(inspectExpiredSchedulerLeases({ schedulerStore, now, limit: 10_001 }), RangeError);
  await assert.rejects(inspectExpiredSchedulerLeases({ schedulerStore: {}, now }), TypeError);
});
