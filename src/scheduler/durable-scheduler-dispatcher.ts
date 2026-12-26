import type { JsonValue, WorkflowDefinition } from "../domain/workflow.ts";
import type { NodeHandler } from "../engine/workflow-engine.ts";
import { executeDurableWorkflow } from "../engine/durable-workflow-runner.ts";
import type { ExecutionStore, StoredExecution } from "../storage/execution-store.ts";
import type { SchedulerOccurrence, SchedulerStore } from "./scheduler-store.ts";

export interface DispatchSchedulerOccurrenceOptions {
  schedulerStore: SchedulerStore;
  executionStore: ExecutionStore;
  occurrence: SchedulerOccurrence;
  workerId: string;
  resolveWorkflow: (occurrence: SchedulerOccurrence) => Promise<WorkflowDefinition | undefined>;
  resolveHandlers?: (occurrence: SchedulerOccurrence) => Promise<ReadonlyMap<string, NodeHandler> | undefined>;
  now?: () => Date;
  /** Cooperative cancellation when the worker can no longer renew its lease. */
  signal?: AbortSignal;
}

export interface SchedulerDispatchResult {
  occurrence: SchedulerOccurrence;
  execution?: StoredExecution;
}

/**
 * Crosses the durable dispatch boundary once, then hands the pinned workflow
 * version to the durable runner. Ambiguous outcomes are quarantined, never replayed.
 */
export async function dispatchSchedulerOccurrence(
  options: DispatchSchedulerOccurrenceOptions,
): Promise<SchedulerDispatchResult> {
  const now = options.now ?? (() => new Date());
  const timestamp = () => now().toISOString();
  const dispatching = await options.schedulerStore.beginOccurrenceDispatch({
    occurrenceId: options.occurrence.occurrenceId,
    workerId: options.workerId,
    now: timestamp(),
  });

  const definition = await options.resolveWorkflow(dispatching);
  if (!definition || definition.workflowId !== dispatching.workflowId
    || definition.id !== dispatching.workflowVersionId) {
    const occurrence = await options.schedulerStore.settleOccurrence({
      occurrenceId: dispatching.occurrenceId,
      workerId: options.workerId,
      settledAt: timestamp(),
      outcome: "failed",
    });
    return { occurrence };
  }

  const executionId = "scheduler-occurrence:" + dispatching.occurrenceId;
  try {
    const handlers = await options.resolveHandlers?.(dispatching);
    const run = await executeDurableWorkflow({
      store: options.executionStore,
      executionId,
      projectId: dispatching.projectId,
      definition,
      input: dispatching.input as JsonValue,
      idempotencyKey: dispatching.idempotencyKey,
      handlers,
      now,
      signal: options.signal,
    });
    const referenced = await options.schedulerStore.recordOccurrenceExecution({
      occurrenceId: dispatching.occurrenceId,
      workerId: options.workerId,
      executionId: run.execution.executionId,
    });
    const outcome = run.execution.status === "succeeded"
      ? "succeeded"
      : run.execution.status === "failed" || run.execution.status === "cancelled"
        ? "failed"
        : "reconciliation_required";
    const occurrence = await options.schedulerStore.settleOccurrence({
      occurrenceId: referenced.occurrenceId,
      workerId: options.workerId,
      settledAt: timestamp(),
      outcome,
    });
    return { occurrence, execution: run.execution };
  } catch (error) {
    // A runner error may happen after an execution row or external side effect
    // has been created. Inspect durable state; never start a second execution.
    const persisted = await options.executionStore.get(executionId);
    if (persisted) {
      await options.schedulerStore.recordOccurrenceExecution({
        occurrenceId: dispatching.occurrenceId,
        workerId: options.workerId,
        executionId: persisted.executionId,
      });
      const outcome = persisted.status === "succeeded"
        ? "succeeded"
        : persisted.status === "failed" || persisted.status === "cancelled"
          ? "failed"
          : "reconciliation_required";
      const occurrence = await options.schedulerStore.settleOccurrence({
        occurrenceId: dispatching.occurrenceId,
        workerId: options.workerId,
        settledAt: timestamp(),
        outcome,
      });
      return { occurrence, execution: persisted };
    }

    const occurrence = await options.schedulerStore.settleOccurrence({
      occurrenceId: dispatching.occurrenceId,
      workerId: options.workerId,
      settledAt: timestamp(),
      outcome: "reconciliation_required",
    });
    return { occurrence };
  }
}
