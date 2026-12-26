import type { ScheduledWorkflow } from "./scheduler-store.ts";

export interface PlannedIntervalOccurrence {
  occurrenceId: string;
  scheduleId: string;
  projectId: string;
  workflowId: string;
  workflowVersionId: string;
  scheduledAt: string;
  nextRunAt: string;
  idempotencyKey: string;
  input: ScheduledWorkflow["input"];
}

/** Plans exactly one due interval from its stored UTC cursor; no wall clock is read. */
export function planIntervalOccurrence(
  schedule: ScheduledWorkflow,
  now: string,
): PlannedIntervalOccurrence | undefined {
  const nowMs = Date.parse(now);
  const scheduledMs = Date.parse(schedule.nextRunAt);
  if (!Number.isFinite(nowMs) || !Number.isFinite(scheduledMs)) {
    throw new TypeError("Scheduler timestamps must be valid ISO dates.");
  }
  if (!schedule.enabled || scheduledMs > nowMs) return undefined;

  const scheduledAt = new Date(scheduledMs).toISOString();
  const nextRunAt = new Date(scheduledMs + schedule.intervalMs).toISOString();
  const occurrenceId = `${schedule.scheduleId}|${scheduledAt}`;
  return {
    occurrenceId,
    scheduleId: schedule.scheduleId,
    projectId: schedule.projectId,
    workflowId: schedule.workflowId,
    workflowVersionId: schedule.workflowVersionId,
    scheduledAt,
    nextRunAt,
    idempotencyKey: `${schedule.projectId}|${schedule.workflowId}|${schedule.workflowVersionId}|${occurrenceId}`,
    input: structuredClone(schedule.input),
  };
}
