import type { JsonValue } from "../domain/workflow.ts";

export type StoredExecutionStatus =
  | "queued" | "running" | "waiting" | "succeeded" | "failed" | "cancelled";

export interface StoredExecutionStep {
  nodeId: string;
  status: "pending" | "running" | "waiting" | "succeeded" | "failed" | "cancelled" | "skipped";
  attempt: number;
  input?: JsonValue;
  output?: JsonValue;
  error?: { code: string; message: string };
  startedAt?: string;
  finishedAt?: string;
}

export interface StoredExecution {
  schemaVersion: 1;
  executionId: string;
  projectId: string;
  workflowId: string;
  workflowVersionId: string;
  status: StoredExecutionStatus;
  input: JsonValue;
  output?: JsonValue;
  error?: { code: string; message: string };
  idempotencyKey?: string;
  steps: StoredExecutionStep[];
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  /** Monotonically increasing revision used for optimistic concurrency. */
  revision: number;
}

export interface CreateExecutionResult {
  created: boolean;
  execution: StoredExecution;
}

export class ExecutionConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExecutionConflictError";
  }
}

/**
 * Persistence boundary for durable execution adapters.
 *
 * Implementations MUST make create + idempotency uniqueness atomic across
 * processes, and MUST persist save before resolving. The in-memory adapter
 * below is only for tests/development and does not satisfy durability.
 */
export interface ExecutionStore {
  create(execution: StoredExecution): Promise<CreateExecutionResult>;
  get(executionId: string): Promise<StoredExecution | undefined>;
  findByIdempotencyKey(projectId: string, workflowId: string, idempotencyKey: string): Promise<StoredExecution | undefined>;
  save(execution: StoredExecution, expectedRevision: number): Promise<StoredExecution>;
  listRecoverable(limit?: number): Promise<StoredExecution[]>;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function idempotencyScope(execution: StoredExecution): string | undefined {
  if (!execution.idempotencyKey) return undefined;
  return JSON.stringify([execution.projectId, execution.workflowId, execution.idempotencyKey]);
}

/**
 * Process-local reference adapter. Never use this adapter for production
 * recovery, multi-worker execution, or claims of durable idempotency.
 */
export class InMemoryExecutionStore implements ExecutionStore {
  private readonly executions = new Map<string, StoredExecution>();
  private readonly idempotency = new Map<string, string>();

  async create(execution: StoredExecution): Promise<CreateExecutionResult> {
    if (this.executions.has(execution.executionId)) {
      throw new ExecutionConflictError(`Execution "${execution.executionId}" already exists.`);
    }
    const scope = idempotencyScope(execution);
    if (scope) {
      const existingId = this.idempotency.get(scope);
      if (existingId) {
        return { created: false, execution: clone(this.executions.get(existingId)!) };
      }
    }
    const stored = clone({ ...execution, revision: 1 });
    this.executions.set(stored.executionId, stored);
    if (scope) this.idempotency.set(scope, stored.executionId);
    return { created: true, execution: clone(stored) };
  }

  async get(executionId: string): Promise<StoredExecution | undefined> {
    const execution = this.executions.get(executionId);
    return execution ? clone(execution) : undefined;
  }

  async findByIdempotencyKey(projectId: string, workflowId: string, idempotencyKey: string): Promise<StoredExecution | undefined> {
    const match = [...this.executions.values()].find((execution) => execution.projectId === projectId
      && execution.workflowId === workflowId && execution.idempotencyKey === idempotencyKey);
    return match ? clone(match) : undefined;
  }

  async save(execution: StoredExecution, expectedRevision: number): Promise<StoredExecution> {
    const current = this.executions.get(execution.executionId);
    if (!current) throw new ExecutionConflictError("Execution does not exist.");
    if (current.revision !== expectedRevision) {
      throw new ExecutionConflictError("Execution revision changed; reload before saving.");
    }
    const next = clone({ ...execution, revision: current.revision + 1 });
    const previousScope = idempotencyScope(current);
    const nextScope = idempotencyScope(next);
    if (previousScope !== nextScope && nextScope && this.idempotency.has(nextScope)) {
      throw new ExecutionConflictError("Idempotency key is already assigned to another execution.");
    }
    if (previousScope && previousScope !== nextScope) this.idempotency.delete(previousScope);
    this.executions.set(next.executionId, next);
    if (nextScope) this.idempotency.set(nextScope, next.executionId);
    return clone(next);
  }

  async listRecoverable(limit = 100): Promise<StoredExecution[]> {
    const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 1000) : 100;
    return [...this.executions.values()]
      .filter((execution) => execution.status === "queued"
        || execution.status === "running" || execution.status === "waiting")
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
      .slice(0, safeLimit)
      .map(clone);
  }
}
