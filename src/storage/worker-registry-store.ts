import Database from "better-sqlite3";
import { SchedulerStoreConflictError } from "../scheduler/scheduler-store.ts";

export type WorkerInstanceState = "active" | "stopping" | "stopped";
export type WorkerHealth = "healthy" | "suspected_unavailable" | "stopping" | "stopped";

export interface WorkerInstance {
  workerId: string;
  instanceId: string;
  state: WorkerInstanceState;
  health: WorkerHealth;
  startedAt: string;
  lastHeartbeatAt: string;
  leaseExpiresAt: string;
  revision: number;
}

export interface RegisterWorkerOptions {
  workerId: string;
  instanceId: string;
  now: string;
  leaseMs: number;
}

export interface HeartbeatWorkerOptions {
  workerId: string;
  instanceId: string;
  now: string;
  leaseMs: number;
}

export interface TransitionWorkerOptions {
  workerId: string;
  instanceId: string;
  now: string;
  state: "stopping" | "stopped";
}

export interface ListWorkersOptions {
  now: string;
  limit?: number;
}

export interface WorkerRegistryStore {
  registerWorker(options: RegisterWorkerOptions): Promise<WorkerInstance>;
  heartbeatWorker(options: HeartbeatWorkerOptions): Promise<WorkerInstance>;
  transitionWorker(options: TransitionWorkerOptions): Promise<WorkerInstance>;
  listWorkers(options: ListWorkersOptions): Promise<WorkerInstance[]>;
}

function validateId(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length < 1 || value.trim().length > 128
    || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new TypeError(`${label} must be a non-empty identifier of at most 128 characters.`);
  }
}

function validateNow(value: unknown): asserts value is string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))
    || new Date(Date.parse(value)).toISOString() !== value) {
    throw new TypeError("now must be a canonical ISO-8601 UTC timestamp.");
  }
}

function validateLease(leaseMs: unknown): asserts leaseMs is number {
  if (!Number.isInteger(leaseMs) || (leaseMs as number) < 1_000 || (leaseMs as number) > 86_400_000) {
    throw new RangeError("leaseMs must be an integer between 1000 and 86400000.");
  }
}

function validateIdentity(workerId: unknown, instanceId: unknown): asserts workerId is string {
  validateId(workerId, "workerId");
  validateId(instanceId, "instanceId");
}

function mapRow(row: Record<string, unknown>, now: string): WorkerInstance {
  const state = row.state as WorkerInstanceState;
  const leaseExpiresAt = String(row.lease_expires_at);
  const health: WorkerHealth = state === "stopped" ? "stopped"
    : state === "stopping" ? "stopping"
      : leaseExpiresAt > now ? "healthy" : "suspected_unavailable";
  return {
    workerId: String(row.worker_id),
    instanceId: String(row.instance_id),
    state,
    health,
    startedAt: String(row.started_at),
    lastHeartbeatAt: String(row.last_heartbeat_at),
    leaseExpiresAt,
    revision: Number(row.revision),
  };
}

/**
 * Durable process-incarnation registry. An expired heartbeat is only a
 * suspected-unavailable signal, never proof that the process is dead.
 */
export class SqliteWorkerRegistryStore implements WorkerRegistryStore {
  private readonly db: InstanceType<typeof Database>;
  private closed = false;

  constructor(databasePath: string, options: { busyTimeoutMs?: number } = {}) {
    if (typeof databasePath !== "string" || !databasePath.trim() || databasePath === ":memory:") {
      throw new TypeError("A non-empty file path is required for durable worker registry storage.");
    }
    const busyTimeoutMs = options.busyTimeoutMs ?? 5_000;
    if (!Number.isInteger(busyTimeoutMs) || busyTimeoutMs < 0 || busyTimeoutMs > 60_000) {
      throw new RangeError("busyTimeoutMs must be an integer between 0 and 60000.");
    }
    this.db = new Database(databasePath, { timeout: busyTimeoutMs });
    try {
      this.db.pragma("journal_mode = WAL");
      this.db.pragma("synchronous = FULL");
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS worker_registry_meta (
          singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
          schema_version INTEGER NOT NULL
        ) STRICT;
        INSERT OR IGNORE INTO worker_registry_meta (singleton_id, schema_version) VALUES (1, 1);
        CREATE TABLE IF NOT EXISTS worker_instances (
          worker_id TEXT NOT NULL,
          instance_id TEXT NOT NULL,
          state TEXT NOT NULL CHECK (state IN ('active', 'stopping', 'stopped')),
          started_at TEXT NOT NULL,
          last_heartbeat_at TEXT NOT NULL,
          lease_expires_at TEXT NOT NULL,
          revision INTEGER NOT NULL CHECK (revision >= 1),
          PRIMARY KEY (worker_id, instance_id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS worker_instances_lease
          ON worker_instances (state, lease_expires_at, worker_id, instance_id);
      `);
      const version = this.db.prepare(
        "SELECT schema_version FROM worker_registry_meta WHERE singleton_id = 1",
      ).get() as { schema_version: number };
      if (version.schema_version !== 1) {
        throw new Error(`Unsupported worker registry schema version ${version.schema_version}.`);
      }
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("Worker registry store is closed.");
  }

  private getRow(workerId: string, instanceId: string, now: string): WorkerInstance {
    const row = this.db.prepare(
      "SELECT * FROM worker_instances WHERE worker_id = ? AND instance_id = ?",
    ).get(workerId, instanceId) as Record<string, unknown> | undefined;
    if (!row) throw new SchedulerStoreConflictError("Worker instance does not exist.");
    return mapRow(row, now);
  }

  async registerWorker(options: RegisterWorkerOptions): Promise<WorkerInstance> {
    this.assertOpen();
    validateIdentity(options?.workerId, options?.instanceId);
    validateNow(options.now);
    validateLease(options.leaseMs);
    const expires = new Date(Date.parse(options.now) + options.leaseMs).toISOString();
    try {
      this.db.prepare(`
        INSERT INTO worker_instances
          (worker_id, instance_id, state, started_at, last_heartbeat_at, lease_expires_at, revision)
        VALUES (?, ?, 'active', ?, ?, ?, 1)
      `).run(options.workerId.trim(), options.instanceId.trim(), options.now, options.now, expires);
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error
        && typeof error.code === "string" && error.code.startsWith("SQLITE_CONSTRAINT")) {
        throw new SchedulerStoreConflictError("Worker instance identity has already been registered.");
      }
      throw error;
    }
    return this.getRow(options.workerId.trim(), options.instanceId.trim(), options.now);
  }

  async heartbeatWorker(options: HeartbeatWorkerOptions): Promise<WorkerInstance> {
    this.assertOpen();
    validateIdentity(options?.workerId, options?.instanceId);
    validateNow(options.now);
    validateLease(options.leaseMs);
    const expires = new Date(Date.parse(options.now) + options.leaseMs).toISOString();
    const result = this.db.prepare(`
      UPDATE worker_instances
      SET last_heartbeat_at = ?, lease_expires_at = ?, revision = revision + 1
      WHERE worker_id = ? AND instance_id = ? AND state = 'active' AND lease_expires_at > ?
    `).run(options.now, expires, options.workerId.trim(), options.instanceId.trim(), options.now);
    if (result.changes !== 1) {
      throw new SchedulerStoreConflictError("Worker heartbeat was rejected; the instance is absent, inactive or its lease expired.");
    }
    return this.getRow(options.workerId.trim(), options.instanceId.trim(), options.now);
  }

  async transitionWorker(options: TransitionWorkerOptions): Promise<WorkerInstance> {
    this.assertOpen();
    validateIdentity(options?.workerId, options?.instanceId);
    validateNow(options.now);
    const workerId = options.workerId.trim();
    const instanceId = options.instanceId.trim();
    if (options.state !== "stopping" && options.state !== "stopped") {
      throw new TypeError("Worker state can only transition to stopping or stopped.");
    }
    const current = this.getRow(workerId, instanceId, options.now);
    if (current.state === options.state || current.state === "stopped") return current;
    if (current.state === "stopping" && options.state !== "stopped") {
      throw new SchedulerStoreConflictError("A stopping worker cannot return to active.");
    }
    const result = this.db.prepare(`
      UPDATE worker_instances
      SET state = ?, lease_expires_at = ?, revision = revision + 1
      WHERE worker_id = ? AND instance_id = ? AND state = ? AND revision = ?
    `).run(options.state, options.now, workerId, instanceId, current.state, current.revision);
    if (result.changes !== 1) {
      throw new SchedulerStoreConflictError("Worker state changed concurrently.");
    }
    return this.getRow(workerId, instanceId, options.now);
  }

  async listWorkers(options: ListWorkersOptions): Promise<WorkerInstance[]> {
    this.assertOpen();
    validateNow(options?.now);
    const limit = options.limit ?? 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > 10_000) {
      throw new RangeError("limit must be an integer between 1 and 10000.");
    }
    const rows = this.db.prepare(`
      SELECT * FROM worker_instances
      ORDER BY worker_id ASC, instance_id ASC
      LIMIT ?
    `).all(limit) as Record<string, unknown>[];
    return rows.map((row) => mapRow(row, options.now));
  }

  close(): void {
    if (this.closed) return;
    this.db.close();
    this.closed = true;
  }
}
