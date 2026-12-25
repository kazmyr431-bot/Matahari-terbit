import type { JsonValue } from "../domain/workflow.ts";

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
  updatedAt: string;
  revision: number;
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

/** Durable configuration boundary; it does not dispatch or execute workflows. */
export interface SchedulerStore {
  createSchedule(schedule: ScheduledWorkflow): Promise<ScheduledWorkflow>;
  getSchedule(scheduleId: string): Promise<ScheduledWorkflow | undefined>;
  listSchedules(options?: { enabledOnly?: boolean; limit?: number }): Promise<ScheduledWorkflow[]>;
  saveSchedule(schedule: ScheduledWorkflow, expectedRevision: number): Promise<ScheduledWorkflow>;
  deleteSchedule(scheduleId: string, expectedRevision: number): Promise<void>;
  getControl(): Promise<SchedulerControlState>;
  saveControl(state: SchedulerControlState, expectedRevision: number): Promise<SchedulerControlState>;
}
