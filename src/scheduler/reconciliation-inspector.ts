import type { ExecutionStore, StoredExecution } from "../storage/execution-store.ts";
import type { SchedulerOccurrence, SchedulerStore } from "./scheduler-store.ts";

export type SchedulerReconciliationStatus =
  | "matched_terminal"
  | "matched_in_progress"
  | "execution_not_found"
  | "execution_mismatch";

export interface SchedulerReconciliationItem {
  occurrence: SchedulerOccurrence;
  status: SchedulerReconciliationStatus;
  execution?: StoredExecution;
  recommendedAction:
    | "settle_from_durable_execution"
    | "wait_or_manual_review"
    | "manual_review_before_any_retry";
}

export interface InspectSchedulerReconciliationOptions {
  schedulerStore: SchedulerStore;
  executionStore: ExecutionStore;
  limit?: number;
}

/**
 * Read-only reconciliation inspection. It never resumes a workflow, retries a
 * handler, or changes scheduler state; it only correlates durable records.
 */
export async function inspectSchedulerReconciliation(
  options: InspectSchedulerReconciliationOptions,
): Promise<SchedulerReconciliationItem[]> {
  const occurrences = await options.schedulerStore.listReconciliationRequired(options.limit);
  const results: SchedulerReconciliationItem[] = [];

  for (const occurrence of occurrences) {
    const execution = occurrence.executionId
      ? await options.executionStore.get(occurrence.executionId)
      : await options.executionStore.findByIdempotencyKey(
        occurrence.projectId, occurrence.workflowId, occurrence.idempotencyKey,
      );

    if (!execution) {
      results.push({
        occurrence,
        status: "execution_not_found",
        recommendedAction: "manual_review_before_any_retry",
      });
      continue;
    }

    const matches = execution.projectId === occurrence.projectId
      && execution.workflowId === occurrence.workflowId
      && execution.workflowVersionId === occurrence.workflowVersionId
      && execution.idempotencyKey === occurrence.idempotencyKey
      && JSON.stringify(execution.input) === JSON.stringify(occurrence.input);

    if (!matches) {
      results.push({
        occurrence,
        status: "execution_mismatch",
        execution,
        recommendedAction: "manual_review_before_any_retry",
      });
      continue;
    }

    const terminal = execution.status === "succeeded"
      || execution.status === "failed" || execution.status === "cancelled";
    results.push({
      occurrence,
      status: terminal ? "matched_terminal" : "matched_in_progress",
      execution,
      recommendedAction: terminal ? "settle_from_durable_execution" : "wait_or_manual_review",
    });
  }

  return results;
}
