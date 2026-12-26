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


export type WorkerRestartFailureCode = "controller_failed" | "controller_error" | "invalid_result" | "readiness_failed";
export interface WorkerRestartPolicyConfig {
  baseDelayMs: number; maxDelayMs: number; maxAttempts: number;
  windowMs: number; stableAfterMs: number; jitterRatio: number;
}
export const DEFAULT_WORKER_RESTART_POLICY: WorkerRestartPolicyConfig = Object.freeze({
  baseDelayMs: 5_000, maxDelayMs: 15 * 60_000, maxAttempts: 5,
  windowMs: 60 * 60_000, stableAfterMs: 10 * 60_000, jitterRatio: 0.2,
});
export interface WorkerRestartPolicyState {
  workerId: string; windowStartedAt: string; attemptsInWindow: number;
  nextAllowedAt: string; quarantinedAt?: string; lastAttemptAt?: string;
  lastFailureCode?: WorkerRestartFailureCode; revision: number;
}
export type WorkerRestartAttemptDecision =
  | { allowed: true; attempt: number; delayMs: number; nextAllowedAt: string; attemptsRemaining: number }
  | { allowed: false; reason: "backoff" | "quarantined"; nextAllowedAt: string; attemptsInWindow: number };

export interface WorkerRegistryStore {
  registerWorker(options: RegisterWorkerOptions): Promise<WorkerInstance>;
  heartbeatWorker(options: HeartbeatWorkerOptions): Promise<WorkerInstance>;
  transitionWorker(options: TransitionWorkerOptions): Promise<WorkerInstance>;
  listWorkers(options: ListWorkersOptions): Promise<WorkerInstance[]>;
  claimRestartAttempt(options: { workerId: string; now: string; config: WorkerRestartPolicyConfig; jitterSample: number }): Promise<WorkerRestartAttemptDecision>;
  recordRestartFailure(options: { workerId: string; now: string; failureCode: WorkerRestartFailureCode; maxAttempts: number }): Promise<void>;
  getRestartPolicy(workerId: string): Promise<WorkerRestartPolicyState | undefined>;
  resetRestartPolicyAfterStable(options: { workerId: string; now: string; startedAt: string; stableAfterMs: number }): Promise<boolean>;
  clearRestartQuarantine(options: { workerId: string; now: string; authorize: () => boolean | Promise<boolean> }): Promise<boolean>;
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
      if (version.schema_version === 1) {
        this.db.transaction(() => {
          this.db.exec("CREATE TABLE worker_restart_policies (worker_id TEXT PRIMARY KEY, window_started_at TEXT NOT NULL, attempts_in_window INTEGER NOT NULL CHECK (attempts_in_window >= 0), next_allowed_at TEXT NOT NULL, quarantined_at TEXT, last_attempt_at TEXT, last_failure_code TEXT CHECK (last_failure_code IS NULL OR last_failure_code IN ('controller_failed','controller_error','invalid_result','readiness_failed')), revision INTEGER NOT NULL CHECK (revision >= 1)) STRICT");
          this.db.prepare("UPDATE worker_registry_meta SET schema_version = 2 WHERE singleton_id = 1 AND schema_version = 1").run();
        })();
      } else if (version.schema_version !== 2) {
        throw new Error("Unsupported worker registry schema version " + version.schema_version + ".");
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


  async claimRestartAttempt(options: { workerId: string; now: string; config: WorkerRestartPolicyConfig; jitterSample: number }): Promise<WorkerRestartAttemptDecision> {
    this.assertOpen(); validateId(options?.workerId, "workerId"); validateNow(options.now);
    const c = options.config;
    if (!c || !Number.isInteger(c.baseDelayMs) || c.baseDelayMs < 100
      || !Number.isInteger(c.maxDelayMs) || c.maxDelayMs < c.baseDelayMs || c.maxDelayMs > 604_800_000
      || !Number.isInteger(c.maxAttempts) || c.maxAttempts < 1 || c.maxAttempts > 100
      || !Number.isInteger(c.windowMs) || c.windowMs < 1_000 || c.windowMs > 2_592_000_000
      || !Number.isInteger(c.stableAfterMs) || c.stableAfterMs < 1_000 || c.stableAfterMs > 2_592_000_000
      || typeof c.jitterRatio !== "number" || !Number.isFinite(c.jitterRatio) || c.jitterRatio < 0 || c.jitterRatio > 0.5) {
      throw new RangeError("Invalid worker restart policy configuration.");
    }
    if (typeof options.jitterSample !== "number" || !Number.isFinite(options.jitterSample)
      || options.jitterSample < 0 || options.jitterSample > 1) throw new RangeError("jitterSample must be between 0 and 1.");
    const workerId = options.workerId.trim();
    return this.db.transaction(() => {
      let row = this.db.prepare("SELECT * FROM worker_restart_policies WHERE worker_id = ?").get(workerId) as Record<string, unknown> | undefined;
      if (!row) {
        this.db.prepare("INSERT INTO worker_restart_policies (worker_id, window_started_at, attempts_in_window, next_allowed_at, revision) VALUES (?, ?, 0, ?, 1)").run(workerId, options.now, options.now);
        row = this.db.prepare("SELECT * FROM worker_restart_policies WHERE worker_id = ?").get(workerId) as Record<string, unknown>;
      }
      let windowStartedAt = String(row.window_started_at);
      let attempts = Number(row.attempts_in_window);
      let nextAllowedAt = String(row.next_allowed_at);
      const quarantinedAt = row.quarantined_at == null ? undefined : String(row.quarantined_at);
      if (quarantinedAt) return { allowed: false as const, reason: "quarantined" as const, nextAllowedAt, attemptsInWindow: attempts };
      if (Date.parse(options.now) - Date.parse(windowStartedAt) >= c.windowMs) {
        windowStartedAt = options.now; attempts = 0; nextAllowedAt = options.now;
      }
      if (Date.parse(options.now) < Date.parse(nextAllowedAt)) {
        if (windowStartedAt !== String(row.window_started_at)) {
          this.db.prepare("UPDATE worker_restart_policies SET window_started_at = ?, attempts_in_window = 0, next_allowed_at = ?, last_failure_code = NULL, revision = revision + 1 WHERE worker_id = ? AND revision = ?")
            .run(windowStartedAt, nextAllowedAt, workerId, Number(row.revision));
        }
        return { allowed: false as const, reason: "backoff" as const, nextAllowedAt, attemptsInWindow: attempts };
      }
      if (attempts >= c.maxAttempts) {
        this.db.prepare("UPDATE worker_restart_policies SET quarantined_at = ?, revision = revision + 1 WHERE worker_id = ? AND revision = ?")
          .run(options.now, workerId, Number(row.revision));
        return { allowed: false as const, reason: "quarantined" as const, nextAllowedAt, attemptsInWindow: attempts };
      }
      const attempt = attempts + 1;
      const exponential = Math.min(c.maxDelayMs, c.baseDelayMs * Math.pow(2, Math.min(attempt - 1, 52)));
      const jitter = 1 + ((options.jitterSample * 2) - 1) * c.jitterRatio;
      const delayMs = Math.max(1, Math.min(c.maxDelayMs, Math.round(exponential * jitter)));
      nextAllowedAt = new Date(Date.parse(options.now) + delayMs).toISOString();
      this.db.prepare("UPDATE worker_restart_policies SET window_started_at = ?, attempts_in_window = ?, next_allowed_at = ?, last_attempt_at = ?, last_failure_code = NULL, revision = revision + 1 WHERE worker_id = ? AND revision = ?")
        .run(windowStartedAt, attempt, nextAllowedAt, options.now, workerId, Number(row.revision));
      return { allowed: true as const, attempt, delayMs, nextAllowedAt, attemptsRemaining: c.maxAttempts - attempt };
    })();
  }

  async recordRestartFailure(options: { workerId: string; now: string; failureCode: WorkerRestartFailureCode; maxAttempts: number }): Promise<void> {
    this.assertOpen(); validateId(options?.workerId, "workerId"); validateNow(options.now);
    const allowed = ["controller_failed", "controller_error", "invalid_result", "readiness_failed"];
    if (!allowed.includes(options.failureCode) || !Number.isInteger(options.maxAttempts) || options.maxAttempts < 1 || options.maxAttempts > 100) {
      throw new TypeError("Invalid restart failure metadata.");
    }
    const result = this.db.prepare("UPDATE worker_restart_policies SET last_failure_code = ?, quarantined_at = CASE WHEN attempts_in_window >= ? THEN ? ELSE quarantined_at END, revision = revision + 1 WHERE worker_id = ?")
      .run(options.failureCode, options.maxAttempts, options.now, options.workerId.trim());
    if (result.changes !== 1) throw new SchedulerStoreConflictError("Restart policy state does not exist.");
  }

  async getRestartPolicy(workerId: string): Promise<WorkerRestartPolicyState | undefined> {
    this.assertOpen(); validateId(workerId, "workerId");
    const row = this.db.prepare("SELECT * FROM worker_restart_policies WHERE worker_id = ?").get(workerId.trim()) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      workerId: String(row.worker_id), windowStartedAt: String(row.window_started_at),
      attemptsInWindow: Number(row.attempts_in_window), nextAllowedAt: String(row.next_allowed_at),
      ...(row.quarantined_at == null ? {} : { quarantinedAt: String(row.quarantined_at) }),
      ...(row.last_attempt_at == null ? {} : { lastAttemptAt: String(row.last_attempt_at) }),
      ...(row.last_failure_code == null ? {} : { lastFailureCode: row.last_failure_code as WorkerRestartFailureCode }),
      revision: Number(row.revision),
    };
  }

  async resetRestartPolicyAfterStable(options: { workerId: string; now: string; startedAt: string; stableAfterMs: number }): Promise<boolean> {
    this.assertOpen(); validateId(options?.workerId, "workerId"); validateNow(options.now); validateNow(options.startedAt);
    if (!Number.isInteger(options.stableAfterMs) || options.stableAfterMs < 1_000 || options.stableAfterMs > 2_592_000_000) {
      throw new RangeError("stableAfterMs must be between 1000 and 2592000000.");
    }
    if (Date.parse(options.now) - Date.parse(options.startedAt) < options.stableAfterMs) return false;
    const result = this.db.prepare("UPDATE worker_restart_policies SET window_started_at = ?, attempts_in_window = 0, next_allowed_at = ?, quarantined_at = NULL, last_attempt_at = NULL, last_failure_code = NULL, revision = revision + 1 WHERE worker_id = ? AND (attempts_in_window <> 0 OR quarantined_at IS NOT NULL OR last_attempt_at IS NOT NULL OR last_failure_code IS NOT NULL)")
      .run(options.now, options.now, options.workerId.trim());
    return result.changes === 1;
  }

  async clearRestartQuarantine(options: { workerId: string; now: string; authorize: () => boolean | Promise<boolean> }): Promise<boolean> {
    this.assertOpen(); validateId(options?.workerId, "workerId"); validateNow(options.now);
    if (typeof options.authorize !== "function" || !(await options.authorize())) throw new Error("Owner authorization is required to clear restart quarantine.");
    const result = this.db.prepare("UPDATE worker_restart_policies SET window_started_at = ?, attempts_in_window = 0, next_allowed_at = ?, quarantined_at = NULL, last_attempt_at = NULL, last_failure_code = NULL, revision = revision + 1 WHERE worker_id = ? AND quarantined_at IS NOT NULL")
      .run(options.now, options.now, options.workerId.trim());
    return result.changes === 1;
  }

  close(): void {
    if (this.closed) return;
    this.db.close();
    this.closed = true;
  }
}
