import test from "node:test";
import assert from "node:assert/strict";
import { assessExpiredOccurrence } from "../src/scheduler/expired-occurrence-assessment.ts";

const now = "2026-12-26T08:00:10.000Z";
const expiredAt = "2026-12-26T08:00:10.000Z";

function occurrence(overrides = {}) {
  return {
    occurrenceId: "schedule-1|2026-12-26T08:00:00.000Z",
    state: "claimed",
    workerId: "worker-A",
    leaseExpiresAt: expiredAt,
    ...overrides,
  };
}

test("classifies an expired claimed lease as a candidate for atomic claim recovery", () => {
  const item = occurrence();
  const before = structuredClone(item);
  assert.deepEqual(assessExpiredOccurrence(item, now), {
    occurrenceId: item.occurrenceId,
    workerId: "worker-A",
    leaseExpiresAt: expiredAt,
    previousState: "claimed",
    disposition: "claim_recovery_candidate",
  });
  assert.deepEqual(item, before);
});

test("classifies an expired dispatching lease for reconciliation, never blind replay", () => {
  const item = occurrence({ state: "dispatching" });
  assert.equal(
    assessExpiredOccurrence(item, now).disposition,
    "dispatch_reconciliation_candidate",
  );
});

test("rejects future leases, terminal states, and non-canonical timestamps", () => {
  assert.throws(() => assessExpiredOccurrence(
    occurrence({ leaseExpiresAt: "2026-12-26T08:00:10.001Z" }), now,
  ), RangeError);
  assert.throws(() => assessExpiredOccurrence(
    occurrence({ state: "succeeded" }), now,
  ), TypeError);
  assert.throws(() => assessExpiredOccurrence(occurrence(), "not-a-date"), TypeError);
  assert.throws(() => assessExpiredOccurrence(
    occurrence({ leaseExpiresAt: "2026-12-26T08:00:10Z" }), now,
  ), TypeError);
});
