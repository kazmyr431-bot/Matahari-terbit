import type { JsonValue, WorkflowDefinition } from "../domain/workflow.ts";
import {
  executeWorkflow,
  type EngineExecutionResult,
  type EngineStepResult,
  type NodeHandler,
} from "./workflow-engine.ts";
import {
  type ExecutionStore,
  type StoredExecution,
  type StoredExecutionStep,
} from "../storage/execution-store.ts";

export interface ExecuteDurableWorkflowOptions {
  store: ExecutionStore;
  executionId: string;
  projectId: string;
  definition: WorkflowDefinition;
  input: JsonValue;
  idempotencyKey?: string;
  handlers?: ReadonlyMap<string, NodeHandler>;
  now?: () => Date;
  /** Cooperative cancellation; active handlers receive this signal. */
  signal?: AbortSignal;
}

export interface DurableWorkflowRun {
  created: boolean;
  execution: StoredExecution;
  result?: EngineExecutionResult;
}

/** Persists execution lifecycle and safely resumes only from terminal node checkpoints. */
export class DurableCheckpointPersistenceError extends Error {
  readonly cause: unknown;

  constructor(cause: unknown) {
    super("A durable execution checkpoint could not be persisted; execution state was left for reconciliation.");
    this.name = "DurableCheckpointPersistenceError";
    this.cause = cause;
  }
}

export class DurableExecutionRecoveryRequiredError extends Error {
  readonly execution: StoredExecution;

  constructor(execution: StoredExecution) {
    super('Execution "' + execution.executionId + '" is ' + execution.status
      + '; reconcile it before retrying to avoid duplicate side effects.');
    this.name = "DurableExecutionRecoveryRequiredError";
    this.execution = execution;
  }
}

function toStoredSteps(result: EngineExecutionResult): StoredExecutionStep[] {
  return result.steps.map((step) => ({
    nodeId: step.nodeId,
    status: step.status,
    attempt: step.attempt,
    ...(step.input !== undefined ? { input: step.input } : {}),
    ...(step.output !== undefined ? { output: step.output } : {}),
    ...(step.error !== undefined ? { error: step.error } : {}),
    startedAt: step.startedAt,
    finishedAt: step.finishedAt,
  }));
}

function toEngineResult(execution: StoredExecution): EngineExecutionResult | undefined {
  if (execution.status !== "succeeded" && execution.status !== "failed" && execution.status !== "cancelled") return undefined;
  return {
    executionId: execution.executionId,
    workflowId: execution.workflowId,
    workflowVersionId: execution.workflowVersionId,
    status: execution.status,
    ...(execution.output !== undefined ? { output: execution.output } : {}),
    ...(execution.error !== undefined ? { error: execution.error } : {}),
    steps: execution.steps.map((step) => ({
      nodeId: step.nodeId,
      status: step.status as EngineExecutionResult["steps"][number]["status"],
      attempt: step.attempt,
      ...(step.input !== undefined ? { input: step.input } : {}),
      ...(step.output !== undefined ? { output: step.output } : {}),
      ...(step.error !== undefined ? { error: step.error } : {}),
      startedAt: step.startedAt ?? execution.createdAt,
      finishedAt: step.finishedAt ?? execution.updatedAt,
    })),
    startedAt: execution.startedAt ?? execution.createdAt,
    finishedAt: execution.finishedAt ?? execution.updatedAt,
  };
}

/** Creates or safely resumes an execution, then persists its running and terminal states. */
export async function executeDurableWorkflow(
  options: ExecuteDurableWorkflowOptions,
): Promise<DurableWorkflowRun> {
  const now = options.now ?? (() => new Date());
  const createdAt = now().toISOString();
  const created = await options.store.create({
    schemaVersion: 1,
    executionId: options.executionId,
    projectId: options.projectId,
    workflowId: options.definition.workflowId,
    workflowVersionId: options.definition.id,
    status: "queued",
    input: options.input,
    ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
    steps: [],
    createdAt,
    updatedAt: createdAt,
    revision: 0,
  });

  let execution = created.execution;
  let resumeFrom: EngineStepResult[] = [];
  if (!created.created) {
    if (execution.status === "succeeded" || execution.status === "failed" || execution.status === "cancelled") {
      const result = toEngineResult(execution);
      return { created: false, execution, ...(result ? { result } : {}) };
    }
    if (execution.status !== "queued" && execution.status !== "running") {
      throw new DurableExecutionRecoveryRequiredError(execution);
    }
    if (execution.projectId !== options.projectId
      || execution.workflowId !== options.definition.workflowId
      || execution.workflowVersionId !== options.definition.id
      || JSON.stringify(execution.input) !== JSON.stringify(options.input)) {
      throw new DurableExecutionRecoveryRequiredError(execution);
    }
    const knownNodes = new Set(options.definition.nodes.map((node) => node.id));
    const seenNodes = new Set<string>();
    for (const step of execution.steps) {
      if (!knownNodes.has(step.nodeId) || seenNodes.has(step.nodeId)
        || (step.status !== "succeeded" && step.status !== "skipped")) {
        throw new DurableExecutionRecoveryRequiredError(execution);
      }
      seenNodes.add(step.nodeId);
      resumeFrom.push({
        nodeId: step.nodeId,
        status: step.status,
        attempt: step.attempt,
        ...(step.input !== undefined ? { input: step.input } : {}),
        ...(step.output !== undefined ? { output: step.output } : {}),
        ...(step.error !== undefined ? { error: step.error } : {}),
        startedAt: step.startedAt ?? execution.createdAt,
        finishedAt: step.finishedAt ?? execution.updatedAt,
      });
    }
  }

  const runningAt = now().toISOString();
  execution = await options.store.save({
    ...execution,
    status: "running",
    startedAt: execution.startedAt ?? runningAt,
    updatedAt: runningAt,
  }, execution.revision);

  let result: EngineExecutionResult;
  try {
    result = await executeWorkflow({
      executionId: options.executionId,
      definition: options.definition,
      input: options.input,
      handlers: options.handlers,
      now,
      resumeFrom,
      signal: options.signal,
      onStepStarted: async (step) => {
        const checkpointAt = now().toISOString();
        const nextSteps = execution.steps.filter((item) => item.nodeId !== step.nodeId);
        nextSteps.push({ nodeId: step.nodeId, status: "running", attempt: step.attempt,
          ...(step.input !== undefined ? { input: step.input } : {}), startedAt: step.startedAt });
        try {
          execution = await options.store.save({ ...execution, steps: nextSteps, updatedAt: checkpointAt }, execution.revision);
        } catch (error) {
          throw new DurableCheckpointPersistenceError(error);
        }
      },
      onStepCompleted: async (step) => {
        const checkpointAt = now().toISOString();
        const nextSteps = execution.steps.filter((item) => item.nodeId !== step.nodeId);
        nextSteps.push({ nodeId: step.nodeId, status: step.status, attempt: step.attempt,
          ...(step.input !== undefined ? { input: step.input } : {}),
          ...(step.output !== undefined ? { output: step.output } : {}),
          ...(step.error !== undefined ? { error: step.error } : {}),
          startedAt: step.startedAt, finishedAt: step.finishedAt });
        try {
          execution = await options.store.save({ ...execution, steps: nextSteps, updatedAt: checkpointAt }, execution.revision);
        } catch (error) {
          throw new DurableCheckpointPersistenceError(error);
        }
      },
    });
  } catch (error) {
    // A checkpoint write can fail after a handler has already produced an
    // external side effect. Do not convert that ambiguous outcome to failed:
    // preserve the last durable snapshot for explicit reconciliation.
    if (error instanceof DurableCheckpointPersistenceError) throw error;
    const finishedAt = now().toISOString();
    const failure = {
      code: error instanceof Error && error.name === "WorkflowPlanError"
        ? "workflow_plan_error" : "workflow_execution_error",
      message: error instanceof Error ? error.message : "Workflow execution failed.",
    };
    await options.store.save({
      ...execution,
      status: "failed",
      error: failure,
      finishedAt,
      updatedAt: finishedAt,
    }, execution.revision);
    throw error;
  }

  const finishedAt = now().toISOString();
  execution = await options.store.save({
    ...execution,
    status: result.status,
    ...(result.output !== undefined ? { output: result.output } : {}),
    ...(result.error !== undefined ? { error: result.error } : {}),
    steps: toStoredSteps(result),
    finishedAt,
    updatedAt: finishedAt,
  }, execution.revision);

  return { created: created.created, execution, result };
}
