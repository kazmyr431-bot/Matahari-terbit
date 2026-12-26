import type { SchedulerOccurrence } from "./scheduler-store.ts";

export type ExpiredOccurrenceDisposition =
  | "claim_recovery_candidate"
  | "dispatch_reconciliation_candidate";

export interface ExpiredOccurrenceAssessment {
  occurrenceId: string;
  workerId: string;
  leaseExpiresAt: string;
  previousState: "claimed" | "dispatching";
  disposition: ExpiredOccurrenceDisposition;
}

/**
 * Classifies an already-observed expired occurrence without changing durable state.
 *
 * A claimed occurrence may be considered for reclaim only through the store's
 * atomic claim operation. A dispatching occurrence has an ambiguous external
 * outcome and must be reconciled; it must never be blindly replayed.
 */
export function assessExpiredOccurrence(
  occurrence: Pick<SchedulerOccurrence, "occurrenceId" | "state" | "workerId" | "leaseExpiresAt">,
  now: string,
): ExpiredOccurrenceAssessment {
  if (!occurrence || typeof occurrence.occurrenceId !== "string" || !occurrence.occurrenceId.trim()
    || typeof occurrence.workerId !== "string" || !occurrence.workerId.trim()) {
    throw new TypeError("A valid occurrenceId and workerId are required.");
  }

  const isCanonicalUtc = (value: string): boolean => {
    if (typeof value !== "string") return false;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
  };

  if (!isCanonicalUtc(now) || !isCanonicalUtc(occurrence.leaseExpiresAt)) {
    throw new TypeError("now and leaseExpiresAt must be canonical ISO UTC timestamps.");
  }
  if (occurrence.state !== "claimed" && occurrence.state !== "dispatching") {
    throw new TypeError("Only active claimed or dispatching occurrences can be assessed.");
  }
  if (occurrence.leaseExpiresAt > now) {
    throw new RangeError("Occurrence lease has not expired.");
  }

  return {
    occurrenceId: occurrence.occurrenceId,
    workerId: occurrence.workerId,
    leaseExpiresAt: occurrence.leaseExpiresAt,
    previousState: occurrence.state,
    disposition: occurrence.state === "claimed"
      ? "claim_recovery_candidate"
      : "dispatch_reconciliation_candidate",
  };
}
