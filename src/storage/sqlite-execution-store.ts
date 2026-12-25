import Database from "better-sqlite3";
import type { JsonValue } from "../domain/workflow.ts";
import {
  ExecutionConflictError,
  type CreateExecutionResult,
  type ExecutionStore,
  type StoredExecution,
  type StoredExecutionStatus,
} from "./execution-store.ts";

const SCHEMA_VERSION = 1;
const RECOVERABLE_STATUSES: StoredExecutionStatus[] = ["queued", "running", "waiting"];
const ALL_STATUSES = new Set<StoredExecutionStatus>([
  "queued", "running", "waiting", "succeeded", "failed", "cancelled",
]);

type ExecutionRow = {
  execution_id: string;
  project_id: string;
  workflow_id: string;
  status: StoredExecutionStatus;
  idempotency_key: string | null;
  snapshot_json: string;
  revision: number;
  created_at: string;
  updated_at: string;
};

export class ExecutionStoreCorruptionError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ExecutionStoreCorruptionError";
  }
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function serializeExecution(execution: StoredExecution): string {
  if (!execution || typeof execution !== "object") {
    throw new TypeError("Execution must be an object.");
  }
  if (execution.schemaVersion !== 1
    || typeof execution.executionId !== "string" || !execution.executionId.trim()
    || typeof execution.projectId !== "string" || !execution.projectId.trim()
    || typeof execution.workflowId !== "string" || !execution.workflowId.trim()
    || typeof execution.workflowVersionId !== "string" || !execution.workflowVersionId.trim()
    || !ALL_STATUSES.has(execution.status)
    || !Array.isArray(execution.steps)
    || !Number.isInteger(execution.revision) || execution.revision < 0
    || typeof execution.createdAt !== "string"
    || typeof execution.updatedAt !== "string") {
    throw new TypeError("Execution snapshot does not match storage schema version 1.");
  }

  const snapshot = cloneJson(execution);
  const json = JSON.stringify(snapshot);
  if (typeof json !== "string") throw new TypeError("Execution snapshot is not JSON serializable.");
  return json;
}

function deserializeExecution(row: Pick<ExecutionRow, "snapshot_json">): StoredExecution {
  try {
    const value: unknown = JSON.parse(row.snapshot_json);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new TypeError("Stored snapshot is not an object.");
    }
    const snapshot = value as StoredExecution;
    // Reuse the write-side schema checks before exposing persisted data.
    serializeExecution(snapshot);
    return cloneJson(snapshot);
  } catch (error) {
    throw new ExecutionStoreCorruptionError(
      "An execution snapshot is unreadable or does not match the supported schema.",
      { cause: error },
    );
  }
}

function isSqliteConstraint(error: unknown): boolean {
  return typeof error === "object" && error !== null
    && "code" in error && typeof error.code === "string"
    && error.code.startsWith("SQLITE_CONSTRAINT");
}

/**
 * File-backed SQLite adapter for a Node.js backend.
 *
 * This module is intentionally not imported by the browser application.
 * SQLite writes are synchronous and short; never hold a transaction while
 * awaiting network, model, or tool work.
 */
export class SqliteExecutionStore implements ExecutionStore {
  private readonly db: InstanceType<typeof Database>;
  private closed = false;

  constructor(databasePath: string, options: { busyTimeoutMs?: number } = {}) {
    if (typeof databasePath !== "string" || !databasePath.trim() || databasePath === ":memory:") {
      throw new TypeError("A non-empty file path is required for durable execution storage.");
    }
    const busyTimeoutMs = options.busyTimeoutMs ?? 5_000;
    if (!Number.isInteger(busyTimeoutMs) || busyTimeoutMs < 0 || busyTimeoutMs > 60_000) {
      throw new RangeError("busyTimeoutMs must be an integer between 0 and 60000.");
    }

    this.db = new Database(databasePath, { timeout: busyTimeoutMs });
    try {
      this.db.pragma("journal_mode = WAL");
      this.db.pragma("synchronous = FULL");
      this.db.pragma("foreign_keys = ON");
      this.migrate();
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private migrate(): void {
    const current = Number((this.db.pragma("user_version", { simple: true }) as number | bigint));
    if (current > SCHEMA_VERSION) {
      throw new Error(
        `Database schema version ${current} is newer than supported version ${SCHEMA_VERSION}.`,
      );
    }
    if (current === SCHEMA_VERSION) return;

    const migrateV1 = this.db.transaction(() => {
      this.db.exec(`
        CREATE TABLE executions (
          execution_id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          workflow_id TEXT NOT NULL,
          status TEXT NOT NULL CHECK (
            status IN ('queued', 'running', 'waiting', 'succeeded', 'failed', 'cancelled')
          ),
          idempotency_key TEXT,
          snapshot_json TEXT NOT NULL,
          revision INTEGER NOT NULL CHECK (revision >= 1),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        ) STRICT;

        CREATE UNIQUE INDEX executions_idempotency_unique
          ON executions (project_id, workflow_id, idempotency_key)
          WHERE idempotency_key IS NOT NULL;

        CREATE INDEX executions_recovery_order
          ON executions (status, updated_at, execution_id);
      `);
      this.db.pragma(`user_version = ${SCHEMA_VERSION}`);
    });
    migrateV1.exclusive();
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("Execution store is closed.");
  }

  async create(execution: StoredExecution): Promise<CreateExecutionResult> {
    this.assertOpen();
    const initial = cloneJson({ ...execution, revision: 1 });
    const snapshotJson = serializeExecution(initial);
    const idempotencyKey = initial.idempotencyKey || null;

    try {
      const create = this.db.transaction(() => {
        const duplicateId = this.db.prepare(
          "SELECT execution_id FROM executions WHERE execution_id = ?",
        ).get(initial.executionId);
        if (duplicateId) {
          throw new ExecutionConflictError(`Execution "${initial.executionId}" already exists.`);
        }

        if (idempotencyKey !== null) {
          const existing = this.db.prepare(`
            SELECT snapshot_json FROM executions
            WHERE project_id = ? AND workflow_id = ? AND idempotency_key = ?
          `).get(initial.projectId, initial.workflowId, idempotencyKey) as
            | Pick<ExecutionRow, "snapshot_json"> | undefined;
          if (existing) return { created: false, execution: deserializeExecution(existing) };
        }

        this.db.prepare(`
          INSERT INTO executions (
            execution_id, project_id, workflow_id, status, idempotency_key,
            snapshot_json, revision, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          initial.executionId,
          initial.projectId,
          initial.workflowId,
          initial.status,
          idempotencyKey,
          snapshotJson,
          initial.revision,
          initial.createdAt,
          initial.updatedAt,
        );
        return { created: true, execution: cloneJson(initial) };
      });
      return create.immediate();
    } catch (error) {
      if (isSqliteConstraint(error)) {
        throw new ExecutionConflictError(
          `Execution "${initial.executionId}" or its scoped idempotency key already exists.`,
        );
      }
      throw error;
    }
  }

  async get(executionId: string): Promise<StoredExecution | undefined> {
    this.assertOpen();
    const row = this.db.prepare(
      "SELECT snapshot_json FROM executions WHERE execution_id = ?",
    ).get(executionId) as Pick<ExecutionRow, "snapshot_json"> | undefined;
    return row ? deserializeExecution(row) : undefined;
  }

  async findByIdempotencyKey(projectId: string, workflowId: string, idempotencyKey: string): Promise<StoredExecution | undefined> {
    this.assertOpen();
    if (!projectId.trim() || !workflowId.trim() || !idempotencyKey.trim()) {
      throw new TypeError("projectId, workflowId and idempotencyKey are required.");
    }
    const row = this.db.prepare(`
      SELECT snapshot_json FROM executions
      WHERE project_id = ? AND workflow_id = ? AND idempotency_key = ?
    `).get(projectId, workflowId, idempotencyKey) as Pick<ExecutionRow, "snapshot_json"> | undefined;
    return row ? deserializeExecution(row) : undefined;
  }

  async save(execution: StoredExecution, expectedRevision: number): Promise<StoredExecution> {
    this.assertOpen();
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
      throw new RangeError("expectedRevision must be a positive integer.");
    }
    const next = cloneJson({ ...execution, revision: expectedRevision + 1 });
    const snapshotJson = serializeExecution(next);
    const idempotencyKey = next.idempotencyKey || null;

    try {
      const save = this.db.transaction(() => {
        const current = this.db.prepare(
          "SELECT revision FROM executions WHERE execution_id = ?",
        ).get(next.executionId) as { revision: number } | undefined;
        if (!current) throw new ExecutionConflictError("Execution does not exist.");
        if (current.revision !== expectedRevision) {
          throw new ExecutionConflictError("Execution revision changed; reload before saving.");
        }

        const result = this.db.prepare(`
          UPDATE executions
          SET project_id = ?, workflow_id = ?, status = ?, idempotency_key = ?,
              snapshot_json = ?, revision = ?, created_at = ?, updated_at = ?
          WHERE execution_id = ? AND revision = ?
        `).run(
          next.projectId,
          next.workflowId,
          next.status,
          idempotencyKey,
          snapshotJson,
          next.revision,
          next.createdAt,
          next.updatedAt,
          next.executionId,
          expectedRevision,
        );
        if (Number(result.changes) !== 1) {
          throw new ExecutionConflictError("Execution revision changed; reload before saving.");
        }
        return cloneJson(next);
      });
      return save.immediate();
    } catch (error) {
      if (error instanceof ExecutionConflictError) throw error;
      if (isSqliteConstraint(error)) {
        throw new ExecutionConflictError("Idempotency key is already assigned to another execution.");
      }
      throw error;
    }
  }

  async listRecoverable(limit = 100): Promise<StoredExecution[]> {
    this.assertOpen();
    const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 1_000) : 100;
    const placeholders = RECOVERABLE_STATUSES.map(() => "?").join(", ");
    const rows = this.db.prepare(`
      SELECT snapshot_json FROM executions
      WHERE status IN (${placeholders})
      ORDER BY updated_at ASC, execution_id ASC
      LIMIT ?
    `).all(...RECOVERABLE_STATUSES, safeLimit) as Pick<ExecutionRow, "snapshot_json">[];
    return rows.map(deserializeExecution);
  }

  close(): void {
    if (this.closed) return;
    this.db.close();
    this.closed = true;
  }
}
