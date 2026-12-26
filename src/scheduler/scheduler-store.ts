import type { JsonValue } from "../domain/workflow.ts";
import type { StoredExecution } from "../storage/execution-store.ts";
import type { OperationalAuditEvent, PolicyActionRequest } from "../operations/operational-contracts.ts";

export type SchedulerMode = "manual" | "automatic";

export interface ScheduledWorkflow {
  schemaVersion: 1;
  scheduleId: string;
  projectId: string;
  workflowId: string;
  workflowVersionId: string;
  kind: "interval";
  intervalMs: number;
  timezone: string;
  input: JsonValue;
  enabled: boolean;
  nextRunAt: string;
  lastRunAt?: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
}

export interface SchedulerControlState {
  enabled: boolean;
  mode: SchedulerMode;
  /** Durable global cap shared by every worker using this scheduler store. */
  maxActiveOccurrences: number;
  updatedAt: string;
  revision: number;
}

export type SchedulerOccurrenceState =
  | "claimed" | "dispatching" | "succeeded" | "failed" | "reconciliation_required";

export interface SchedulerOccurrence {
  occurrenceId: string;
  state: SchedulerOccurrenceState;
  executionId?: string;
  dispatchStartedAt?: string;
  settledAt?: string;
  reconciliationRequiredAt?: string;
  scheduleId: string;
  projectId: string;
  workflowId: string;
  workflowVersionId: string;
  scheduledAt: string;
  idempotencyKey: string;
  input: JsonValue;
  workerId: string;
  claimedAt: string;
  leaseExpiresAt: string;
  attempt: number;
}

export interface ClaimDueOccurrencesOptions {
  now: string;
  workerId: string;
  limit?: number;
  leaseMs: number;
}

export interface BeginOccurrenceDispatchOptions {
  occurrenceId: string;
  workerId: string;
  now: string;
}

export interface RenewOccurrenceLeaseOptions {
  occurrenceId: string;
  workerId: string;
  now: string;
  leaseMs: number;
}

export interface ListExpiredOccurrencesOptions {
  now: string;
  limit?: number;
}

export interface RecordOccurrenceExecutionOptions {
  occurrenceId: string;
  workerId: string;
  executionId: string;
}

export interface SettleOccurrenceOptions {
  occurrenceId: string;
  workerId: string;
  settledAt: string;
  outcome: "succeeded" | "failed" | "reconciliation_required";
}

export class SchedulerStoreConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SchedulerStoreConflictError";
  }
}

export class SchedulerStoreCorruptionError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "SchedulerStoreCorruptionError";
  }
}

/** Durable scheduler boundary; claiming never dispatches or executes a workflow. */
export interface SchedulerStore {
  createSchedule(schedule: ScheduledWorkflow): Promise<ScheduledWorkflow>;
  getSchedule(scheduleId: string): Promise<ScheduledWorkflow | undefined>;
  listSchedules(options?: { enabledOnly?: boolean; limit?: number }): Promise<ScheduledWorkflow[]>;
  saveSchedule(schedule: ScheduledWorkflow, expectedRevision: number): Promise<ScheduledWorkflow>;
  deleteSchedule(scheduleId: string, expectedRevision: number): Promise<void>;
  getControl(): Promise<SchedulerControlState>;
  saveControl(state: SchedulerControlState, expectedRevision: number): Promise<SchedulerControlState>;
  claimDueOccurrences(options: ClaimDueOccurrencesOptions): Promise<SchedulerOccurrence[]>;
  beginOccurrenceDispatch(options: BeginOccurrenceDispatchOptions): Promise<SchedulerOccurrence>;
  renewOccurrenceLease(options: RenewOccurrenceLeaseOptions): Promise<SchedulerOccurrence>;
  /** Read-only inventory of expired active leases; it never reclaims or settles work. */
  listExpiredOccurrences(options: ListExpiredOccurrencesOptions): Promise<SchedulerOccurrence[]>;
  recordOccurrenceExecution(options: RecordOccurrenceExecutionOptions): Promise<SchedulerOccurrence>;
  settleOccurrence(options: SettleOccurrenceOptions): Promise<SchedulerOccurrence>;
  settleReconciledOccurrence(options: { occurrenceId: string; execution: StoredExecution; settledAt: string; policyRequest: PolicyActionRequest; auditEvent: OperationalAuditEvent }): Promise<{ occurrence: SchedulerOccurrence; auditEvent: OperationalAuditEvent }>;
  getReconciliationAuditEvent(eventId: string): Promise<OperationalAuditEvent | undefined>;
  listReconciliationRequired(limit?: number): Promise<SchedulerOccurrence[]>;
}
