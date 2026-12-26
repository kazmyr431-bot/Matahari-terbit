import type { SchedulerOccurrence, SchedulerStore } from "./scheduler-store.ts";
import {
  assessExpiredOccurrence,
  type ExpiredOccurrenceAssessment,
} from "./expired-occurrence-assessment.ts";

export interface InspectExpiredSchedulerLeasesOptions {
  schedulerStore: Pick<SchedulerStore, "listExpiredOccurrences">;
  now: string;
  limit?: number;
}

export interface ExpiredLeaseWorkerSummary {
  workerId: string;
  occurrenceCount: number;
  claimRecoveryCandidates: number;
  dispatchReconciliationCandidates: number;
  oldestLeaseExpiresAt: string;
}

export interface ExpiredSchedulerLeaseInspection {
  observedAt: string;
  limit: number;
  scanned: number;
  claimRecoveryCandidates: number;
  dispatchReconciliationCandidates: number;
  items: ExpiredOccurrenceAssessment[];
  workers: ExpiredLeaseWorkerSummary[];
}

function assertCanonicalUtc(value: string, label: string): void {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))
    || new Date(Date.parse(value)).toISOString() !== value) {
    throw new TypeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
  }
}

/**
 * Read-only supervisor inspection for expired scheduler leases.
 *
 * This correlates the durable expired-lease inventory with the existing pure
 * assessment function and groups findings by worker. It does not prove that a
 * worker process is dead and never reclaims, quarantines, settles or replays an
 * occurrence. Any later state transition must use the store's atomic API.
 */
export async function inspectExpiredSchedulerLeases(
  options: InspectExpiredSchedulerLeasesOptions,
): Promise<ExpiredSchedulerLeaseInspection> {
  if (!options || !options.schedulerStore
    || typeof options.schedulerStore.listExpiredOccurrences !== "function") {
    throw new TypeError("schedulerStore.listExpiredOccurrences is required.");
  }
  assertCanonicalUtc(options.now, "now");
  const limit = options.limit ?? 100;
  if (!Number.isInteger(limit) || limit < 1 || limit > 10_000) {
    throw new RangeError("limit must be an integer between 1 and 10000.");
  }

  const occurrences: SchedulerOccurrence[] = await options.schedulerStore.listExpiredOccurrences({
    now: options.now,
    limit,
  });
  const items = occurrences.map((occurrence) => assessExpiredOccurrence(occurrence, options.now));
  const byWorker = new Map<string, ExpiredLeaseWorkerSummary>();

  for (const item of items) {
    const summary = byWorker.get(item.workerId) ?? {
      workerId: item.workerId,
      occurrenceCount: 0,
      claimRecoveryCandidates: 0,
      dispatchReconciliationCandidates: 0,
      oldestLeaseExpiresAt: item.leaseExpiresAt,
    };
    summary.occurrenceCount += 1;
    if (item.disposition === "claim_recovery_candidate") summary.claimRecoveryCandidates += 1;
    else summary.dispatchReconciliationCandidates += 1;
    if (item.leaseExpiresAt < summary.oldestLeaseExpiresAt) {
      summary.oldestLeaseExpiresAt = item.leaseExpiresAt;
    }
    byWorker.set(item.workerId, summary);
  }

  return {
    observedAt: options.now,
    limit,
    scanned: items.length,
    claimRecoveryCandidates: items.filter((item) => item.disposition === "claim_recovery_candidate").length,
    dispatchReconciliationCandidates: items.filter((item) => item.disposition === "dispatch_reconciliation_candidate").length,
    items,
    workers: [...byWorker.values()].sort((left, right) => left.workerId.localeCompare(right.workerId)),
  };
}
