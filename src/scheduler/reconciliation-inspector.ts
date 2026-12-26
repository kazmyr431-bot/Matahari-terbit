import type { ExecutionStore, StoredExecution } from "../storage/execution-store.ts";
import { createOperationalAuditEvent, evaluateOperationalPolicy } from "../operations/operational-contracts.ts";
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

export class SchedulerSettlementAuthorizationError extends Error {
  constructor(message: string) { super(message); this.name = "SchedulerSettlementAuthorizationError"; }
}

export async function settleVerifiedSchedulerReconciliation(options: {
  schedulerStore: SchedulerStore; executionStore: ExecutionStore; occurrenceId: string;
  ownerId: string; grantedScopes: string[]; eventId: string; correlationId: string; settledAt: string;
}): Promise<{ occurrence: SchedulerOccurrence; auditEvent: import("../operations/operational-contracts.ts").OperationalAuditEvent }> {
  if (!options.ownerId.trim() || !options.eventId.trim() || !options.correlationId.trim()
    || !options.occurrenceId.trim() || !options.settledAt.endsWith("Z")
    || Number.isNaN(Date.parse(options.settledAt))) throw new TypeError("Owner, occurrence, event, correlation and settlement time are required.");
  const inspected = await inspectSchedulerReconciliation({ schedulerStore: options.schedulerStore, executionStore: options.executionStore, limit: 10_000 });
  const item = inspected.find((candidate) => candidate.occurrence.occurrenceId === options.occurrenceId);
  if (!item || item.status !== "matched_terminal" || !item.execution) {
    throw new SchedulerSettlementAuthorizationError("Occurrence has no verified matching terminal execution.");
  }
  const actor = { kind: "owner" as const, id: options.ownerId };
  const policyRequest = {
    schemaVersion: 1 as const, requestId: options.correlationId, actor, action: "local_operation" as const,
    resource: `scheduler/occurrence/${options.occurrenceId}`, requiredScope: "scheduler:reconcile:settle",
    grantedScopes: options.grantedScopes, privacyTier: "local_only" as const, now: options.settledAt,
  };
  const decision = evaluateOperationalPolicy(policyRequest);
  if (decision.decision !== "allow") throw new SchedulerSettlementAuthorizationError(`Settlement denied: ${decision.reason}.`);
  const execution = item.execution;
  const auditEvent = createOperationalAuditEvent({
    schemaVersion: 1, eventId: options.eventId, eventType: "scheduler.reconciliation.settled",
    occurredAt: options.settledAt, actor, subjectType: "service", subjectId: options.occurrenceId,
    correlationId: options.correlationId, policyVersion: decision.policyVersion,
    data: {
      occurrenceId: options.occurrenceId, executionId: execution.executionId, executionStatus: execution.status,
      workflowId: execution.workflowId, workflowVersionId: execution.workflowVersionId,
      idempotencyKey: execution.idempotencyKey ?? "", policyRequestId: options.correlationId,
    },
  });
  return options.schedulerStore.settleReconciledOccurrence({
    occurrenceId: options.occurrenceId, execution, settledAt: options.settledAt, policyRequest, auditEvent,
  });
}
