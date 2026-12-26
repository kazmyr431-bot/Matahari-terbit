import Database from "better-sqlite3";
import {
  SchedulerStoreConflictError,
  SchedulerStoreCorruptionError,
  type BeginOccurrenceDispatchOptions,
  type ClaimDueOccurrencesOptions,
  type ScheduledWorkflow,
  type SchedulerControlState,
  type RenewOccurrenceLeaseOptions,
  type ListExpiredOccurrencesOptions,
  type SchedulerOccurrence,
  type SettleOccurrenceOptions,
  type SchedulerStore,
} from "../scheduler/scheduler-store.ts";
import { planIntervalOccurrence } from "../scheduler/interval-planner.ts";
import type { StoredExecution } from "./execution-store.ts";
import { createOperationalAuditEvent, evaluateOperationalPolicy, type OperationalAuditEvent, type PolicyActionRequest } from "../operations/operational-contracts.ts";

const SCHEMA_VERSION = 5;
const DEFAULT_CONTROL = { enabled: false, mode: "manual" as const, maxActiveOccurrences: 32 };

type ScheduleRow = { snapshot_json: string };
type ControlRow = { state_json: string; revision: number; updated_at: string };
type OccurrenceRow = { snapshot_json: string; state: string; execution_id: string | null };

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !value.endsWith("Z")) return false;
  const timestamp = Date.parse(value);
  return !Number.isNaN(timestamp) && new Date(timestamp).toISOString() === value;
}
function validateTimezone(timezone: unknown): timezone is string {
  if (typeof timezone !== "string" || !timezone.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(0);
    return true;
  } catch {
    return false;
  }
}

function validateSchedule(value: unknown): asserts value is ScheduledWorkflow {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Schedule must be an object.");
  }
  const schedule = value as ScheduledWorkflow;
  if (schedule.schemaVersion !== 1
    || typeof schedule.scheduleId !== "string" || !schedule.scheduleId.trim()
    || typeof schedule.projectId !== "string" || !schedule.projectId.trim()
    || typeof schedule.workflowId !== "string" || !schedule.workflowId.trim()
    || typeof schedule.workflowVersionId !== "string" || !schedule.workflowVersionId.trim()
    || schedule.kind !== "interval"
    || !Number.isSafeInteger(schedule.intervalMs) || schedule.intervalMs < 1_000
    || schedule.intervalMs > 31_536_000_000
    || !validateTimezone(schedule.timezone)
    || typeof schedule.enabled !== "boolean"
    || !isIsoDate(schedule.nextRunAt)
    || !isIsoDate(schedule.createdAt)
    || !isIsoDate(schedule.updatedAt)
    || (schedule.lastRunAt !== undefined && !isIsoDate(schedule.lastRunAt))
    || !Number.isInteger(schedule.revision) || schedule.revision < 1) {
    throw new TypeError("Schedule does not match the supported scheduler schema.");
  }
  const serialized = JSON.stringify(schedule.input);
  if (serialized === undefined) throw new TypeError("Schedule input must be JSON serializable.");
}

function serializeSchedule(schedule: ScheduledWorkflow): string {
  validateSchedule(schedule);
  const json = JSON.stringify(cloneJson(schedule));
  if (typeof json !== "string") throw new TypeError("Schedule could not be serialized.");
  return json;
}

function deserializeSchedule(row: ScheduleRow): ScheduledWorkflow {
  try {
    const parsed: unknown = JSON.parse(row.snapshot_json);
    validateSchedule(parsed);
    return cloneJson(parsed);
  } catch (error) {
    throw new SchedulerStoreCorruptionError("A stored schedule is unreadable or invalid.", { cause: error });
  }
}

function validateControl(value: unknown): asserts value is SchedulerControlState {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Scheduler control state must be an object.");
  }
  const state = value as SchedulerControlState;
  if (typeof state.enabled !== "boolean"
    || (state.mode !== "manual" && state.mode !== "automatic")
    || !Number.isInteger(state.maxActiveOccurrences) || state.maxActiveOccurrences < 1
    || state.maxActiveOccurrences > 1_024
    || !isIsoDate(state.updatedAt)
    || !Number.isInteger(state.revision) || state.revision < 1) {
    throw new TypeError("Scheduler control state does not match the supported schema.");
  }
}

function serializeControl(state: SchedulerControlState): string {
  validateControl(state);
  return JSON.stringify(cloneJson(state));
}

function deserializeControl(row: ControlRow): SchedulerControlState {
  try {
    const parsed: unknown = JSON.parse(row.state_json);
    // Older durable snapshots predate the global cap; preserve them with the safe default.
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)
      && !("maxActiveOccurrences" in parsed)) {
      (parsed as Record<string, unknown>).maxActiveOccurrences = DEFAULT_CONTROL.maxActiveOccurrences;
    }
    validateControl(parsed);
    const state = parsed as SchedulerControlState;
    if (state.revision !== row.revision || state.updatedAt !== row.updated_at) {
      throw new TypeError("Scheduler control row and snapshot metadata differ.");
    }
    return cloneJson(state);
  } catch (error) {
    throw new SchedulerStoreCorruptionError("Scheduler control state is unreadable or invalid.", { cause: error });
  }
}

function deserializeOccurrence(row: OccurrenceRow): SchedulerOccurrence {
  try {
    const value: unknown = JSON.parse(row.snapshot_json);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Invalid occurrence.");
    const item = value as SchedulerOccurrence;
    const allowedStates = ["claimed", "dispatching", "succeeded", "failed", "reconciliation_required"];
    if ((item.executionId !== undefined && (typeof item.executionId !== "string" || !item.executionId.trim()))
      || (row.execution_id !== null && item.executionId !== row.execution_id)
      || (row.execution_id === null && item.executionId !== undefined)
      || typeof item.occurrenceId !== "string" || typeof item.scheduleId !== "string"
      || typeof item.projectId !== "string" || typeof item.workflowId !== "string"
      || typeof item.workflowVersionId !== "string" || !isIsoDate(item.scheduledAt)
      || typeof item.idempotencyKey !== "string" || typeof item.workerId !== "string"
      || !isIsoDate(item.claimedAt) || !isIsoDate(item.leaseExpiresAt)
      || !allowedStates.includes(row.state)
      || (item.dispatchStartedAt !== undefined && !isIsoDate(item.dispatchStartedAt))
      || (item.settledAt !== undefined && !isIsoDate(item.settledAt))
      || (item.reconciliationRequiredAt !== undefined && !isIsoDate(item.reconciliationRequiredAt))
      || !Number.isInteger(item.attempt) || item.attempt < 1
      || JSON.stringify(item.input) === undefined) throw new TypeError("Invalid occurrence snapshot.");
    return cloneJson({ ...item, state: row.state as SchedulerOccurrence["state"] });
  } catch (error) {
    throw new SchedulerStoreCorruptionError("A stored scheduler occurrence is unreadable or invalid.", { cause: error });
  }
}

function isConstraint(error: unknown): boolean {
  return typeof error === "object" && error !== null
    && "code" in error && typeof error.code === "string"
    && error.code.startsWith("SQLITE_CONSTRAINT");
}

/** File-backed SQLite scheduler configuration store for a Node.js runtime. */
export class SqliteSchedulerStore implements SchedulerStore {
  private readonly db: InstanceType<typeof Database>;
  private closed = false;

  constructor(databasePath: string, options: { busyTimeoutMs?: number; now?: () => Date } = {}) {
    if (typeof databasePath !== "string" || !databasePath.trim() || databasePath === ":memory:") {
      throw new TypeError("A non-empty file path is required for durable scheduler storage.");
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
      const now = (options.now ?? (() => new Date()))().toISOString();
      const initial: SchedulerControlState = { ...DEFAULT_CONTROL, updatedAt: now, revision: 1 };
      this.db.prepare(`
        INSERT OR IGNORE INTO scheduler_control (singleton_id, state_json, revision, updated_at)
        VALUES (1, ?, 1, ?)
      `).run(serializeControl(initial), now);
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private migrate(): void {
    let current = Number(this.db.pragma("user_version", { simple: true }) as number | bigint);
    if (current > SCHEMA_VERSION) {
      throw new Error(`Database schema version ${current} is newer than supported version ${SCHEMA_VERSION}.`);
    }
    if (current === 0) {
      const migrateV1 = this.db.transaction(() => {
        this.db.exec(`
          CREATE TABLE scheduled_workflows (
            schedule_id TEXT PRIMARY KEY,
            enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
            next_run_at TEXT NOT NULL,
            snapshot_json TEXT NOT NULL,
            revision INTEGER NOT NULL CHECK (revision >= 1),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          ) STRICT;
          CREATE INDEX scheduled_workflows_due
            ON scheduled_workflows (enabled, next_run_at, schedule_id);
          CREATE TABLE scheduler_control (
            singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
            state_json TEXT NOT NULL,
            revision INTEGER NOT NULL CHECK (revision >= 1),
            updated_at TEXT NOT NULL
          ) STRICT;
        `);
        this.db.pragma("user_version = 1");
      });
      migrateV1.exclusive();
      current = 1;
    }
    if (current === 1) {
      const migrateV2 = this.db.transaction(() => {
        this.db.exec(`
          CREATE TABLE scheduler_occurrences (
            occurrence_id TEXT PRIMARY KEY,
            lease_expires_at TEXT NOT NULL,
            snapshot_json TEXT NOT NULL
          ) STRICT;
          CREATE INDEX scheduler_occurrences_expired
            ON scheduler_occurrences (lease_expires_at, occurrence_id);
        `);
        this.db.pragma("user_version = 2");
      });
      migrateV2.exclusive();
      current = 2;
    }
    if (current === 2) {
      const migrateV3 = this.db.transaction(() => {
        this.db.exec(`
          ALTER TABLE scheduler_occurrences
            ADD COLUMN state TEXT NOT NULL DEFAULT 'claimed'
            CHECK (state IN ('claimed', 'dispatching', 'succeeded', 'failed', 'reconciliation_required'));
          ALTER TABLE scheduler_occurrences ADD COLUMN schedule_id TEXT NOT NULL DEFAULT '';
          UPDATE scheduler_occurrences
            SET schedule_id = json_extract(snapshot_json, '$.scheduleId');
          CREATE INDEX scheduler_occurrences_state_lease
            ON scheduler_occurrences (state, lease_expires_at, occurrence_id);
          CREATE INDEX scheduler_occurrences_schedule_state
            ON scheduler_occurrences (schedule_id, state);
        `);
        this.db.pragma("user_version = 3");
      });
      migrateV3.exclusive();
      current = 3;
    }
    if (current === 3) {
      const migrateV4 = this.db.transaction(() => {
        this.db.exec("ALTER TABLE scheduler_occurrences ADD COLUMN execution_id TEXT");
        this.db.pragma("user_version = 4");
      });
      migrateV4.exclusive();
      current = 4;
    }
    if (current === 4) {
      const migrateV5 = this.db.transaction(() => {
        this.db.exec("CREATE TABLE scheduler_reconciliation_audit (event_id TEXT PRIMARY KEY, occurrence_id TEXT NOT NULL UNIQUE, event_json TEXT NOT NULL) STRICT;");
        this.db.pragma("user_version = 5");
      });
      migrateV5.exclusive();
    }
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("Scheduler store is closed.");
  }

  async createSchedule(schedule: ScheduledWorkflow): Promise<ScheduledWorkflow> {
    this.assertOpen();
    const initial = cloneJson({ ...schedule, revision: 1 });
    const snapshot = serializeSchedule(initial);
    try {
      this.db.prepare(`
        INSERT INTO scheduled_workflows
          (schedule_id, enabled, next_run_at, snapshot_json, revision, created_at, updated_at)
        VALUES (?, ?, ?, ?, 1, ?, ?)
      `).run(initial.scheduleId, initial.enabled ? 1 : 0, initial.nextRunAt,
        snapshot, initial.createdAt, initial.updatedAt);
      return cloneJson(initial);
    } catch (error) {
      if (isConstraint(error)) throw new SchedulerStoreConflictError("Schedule ID already exists.");
      throw error;
    }
  }

  async getSchedule(scheduleId: string): Promise<ScheduledWorkflow | undefined> {
    this.assertOpen();
    const row = this.db.prepare(
      "SELECT snapshot_json FROM scheduled_workflows WHERE schedule_id = ?",
    ).get(scheduleId) as ScheduleRow | undefined;
    return row ? deserializeSchedule(row) : undefined;
  }

  async listSchedules(options: { enabledOnly?: boolean; limit?: number } = {}): Promise<ScheduledWorkflow[]> {
    this.assertOpen();
    const limit = options.limit ?? 1_000;
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError("limit must be a positive integer.");
    const safeLimit = Math.min(limit, 10_000);
    const rows = options.enabledOnly
      ? this.db.prepare(`
          SELECT snapshot_json FROM scheduled_workflows WHERE enabled = 1
          ORDER BY next_run_at ASC, schedule_id ASC LIMIT ?
        `).all(safeLimit) as ScheduleRow[]
      : this.db.prepare(`
          SELECT snapshot_json FROM scheduled_workflows
          ORDER BY next_run_at ASC, schedule_id ASC LIMIT ?
        `).all(safeLimit) as ScheduleRow[];
    return rows.map(deserializeSchedule);
  }

  async saveSchedule(schedule: ScheduledWorkflow, expectedRevision: number): Promise<ScheduledWorkflow> {
    this.assertOpen();
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
      throw new RangeError("expectedRevision must be a positive integer.");
    }
    const next = cloneJson({ ...schedule, revision: expectedRevision + 1 });
    const snapshot = serializeSchedule(next);
    const result = this.db.prepare(`
      UPDATE scheduled_workflows
      SET enabled = ?, next_run_at = ?, snapshot_json = ?, revision = ?, updated_at = ?
      WHERE schedule_id = ? AND revision = ?
    `).run(next.enabled ? 1 : 0, next.nextRunAt, snapshot, next.revision,
      next.updatedAt, next.scheduleId, expectedRevision);
    if (Number(result.changes) !== 1) {
      throw new SchedulerStoreConflictError("Schedule revision changed or schedule does not exist.");
    }
    return cloneJson(next);
  }

  async deleteSchedule(scheduleId: string, expectedRevision: number): Promise<void> {
    this.assertOpen();
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
      throw new RangeError("expectedRevision must be a positive integer.");
    }
    const result = this.db.prepare(
      "DELETE FROM scheduled_workflows WHERE schedule_id = ? AND revision = ?",
    ).run(scheduleId, expectedRevision);
    if (Number(result.changes) !== 1) {
      throw new SchedulerStoreConflictError("Schedule revision changed or schedule does not exist.");
    }
  }

  async getControl(): Promise<SchedulerControlState> {
    this.assertOpen();
    const row = this.db.prepare(
      "SELECT state_json, revision, updated_at FROM scheduler_control WHERE singleton_id = 1",
    ).get() as ControlRow | undefined;
    if (!row) throw new SchedulerStoreCorruptionError("Scheduler control row is missing.");
    return deserializeControl(row);
  }

  async saveControl(state: SchedulerControlState, expectedRevision: number): Promise<SchedulerControlState> {
    this.assertOpen();
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
      throw new RangeError("expectedRevision must be a positive integer.");
    }
    const next = cloneJson({ ...state, revision: expectedRevision + 1 });
    const snapshot = serializeControl(next);
    const result = this.db.prepare(`
      UPDATE scheduler_control
      SET state_json = ?, revision = ?, updated_at = ?
      WHERE singleton_id = 1 AND revision = ?
    `).run(snapshot, next.revision, next.updatedAt, expectedRevision);
    if (Number(result.changes) !== 1) {
      throw new SchedulerStoreConflictError("Scheduler control revision changed.");
    }
    return cloneJson(next);
  }

  async claimDueOccurrences(options: ClaimDueOccurrencesOptions): Promise<SchedulerOccurrence[]> {
    this.assertOpen();
    if (!options || !isIsoDate(options.now)) throw new TypeError("now must be a canonical ISO-8601 UTC timestamp.");
    if (typeof options.workerId !== "string" || !options.workerId.trim()) throw new TypeError("workerId is required.");
    const limit = options.limit ?? 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1_000) throw new RangeError("limit must be between 1 and 1000.");
    if (!Number.isInteger(options.leaseMs) || options.leaseMs < 1_000 || options.leaseMs > 86_400_000) {
      throw new RangeError("leaseMs must be between 1000 and 86400000.");
    }
    const nowMs = Date.parse(options.now);
    const leaseExpiresAt = new Date(nowMs + options.leaseMs).toISOString();
    const workerId = options.workerId.trim();

    const claim = this.db.transaction((): SchedulerOccurrence[] => {
      const controlRow = this.db.prepare(
        "SELECT state_json, revision, updated_at FROM scheduler_control WHERE singleton_id = 1",
      ).get() as ControlRow | undefined;
      if (!controlRow) throw new SchedulerStoreCorruptionError("Scheduler control row is missing.");
      const control = deserializeControl(controlRow);

      // A worker that crashed after crossing the dispatch boundary has an unknown outcome.
      // Never hand that occurrence to another worker automatically.
      const expiredDispatches = this.db.prepare(`
        SELECT snapshot_json, state, execution_id FROM scheduler_occurrences
        WHERE state = 'dispatching' AND lease_expires_at <= ?
        ORDER BY lease_expires_at, occurrence_id LIMIT ?
      `).all(options.now, limit) as OccurrenceRow[];
      const markReconciliation = this.db.prepare(`
        UPDATE scheduler_occurrences SET state = 'reconciliation_required', snapshot_json = ?
        WHERE occurrence_id = ? AND state = 'dispatching' AND lease_expires_at <= ?
      `);
      for (const row of expiredDispatches) {
        const previous = deserializeOccurrence(row);
        const next: SchedulerOccurrence = {
          ...previous, state: "reconciliation_required", reconciliationRequiredAt: options.now,
        };
        markReconciliation.run(JSON.stringify(next), next.occurrenceId, options.now);
      }

      if (!control.enabled || control.mode !== "automatic") return [];

      const claimed: SchedulerOccurrence[] = [];
      const claimedScheduleIds = new Set<string>();
      const expired = this.db.prepare(`
        SELECT snapshot_json, state, execution_id FROM scheduler_occurrences
        WHERE state = 'claimed' AND lease_expires_at <= ?
        ORDER BY lease_expires_at, occurrence_id LIMIT ?
      `).all(options.now, limit) as OccurrenceRow[];
      const updateClaim = this.db.prepare(`
        UPDATE scheduler_occurrences SET lease_expires_at = ?, snapshot_json = ?
        WHERE occurrence_id = ? AND state = 'claimed' AND lease_expires_at <= ?
      `);
      for (const row of expired) {
        const previous = deserializeOccurrence(row);
        const next: SchedulerOccurrence = {
          ...previous, state: "claimed", workerId, claimedAt: options.now, leaseExpiresAt,
          attempt: previous.attempt + 1,
        };
        const result = updateClaim.run(leaseExpiresAt, JSON.stringify(next), next.occurrenceId, options.now);
        if (Number(result.changes) === 1) {
          claimed.push(next);
          claimedScheduleIds.add(next.scheduleId);
        }
      }

      // Count unresolved work, including reconciliation_required outcomes whose external
      // effects may still be running. This deliberately favors safety over throughput.
      const activeRow = this.db.prepare(`
        SELECT COUNT(*) AS count FROM scheduler_occurrences
        WHERE state IN ('claimed', 'dispatching', 'reconciliation_required')
      `).get() as { count: number };
      const globalCapacity = Math.max(0, control.maxActiveOccurrences - Number(activeRow.count));
      const remaining = Math.min(limit - claimed.length, globalCapacity);
      if (remaining <= 0) return claimed;
      const dueRows = this.db.prepare(`
        SELECT snapshot_json FROM scheduled_workflows
        WHERE enabled = 1 AND next_run_at <= ?
        ORDER BY next_run_at ASC, schedule_id ASC LIMIT ?
      `).all(options.now, remaining * 2) as ScheduleRow[];
      const insertOccurrence = this.db.prepare(`
        INSERT INTO scheduler_occurrences (occurrence_id, lease_expires_at, snapshot_json, state, schedule_id, execution_id)
        VALUES (?, ?, ?, 'claimed', ?, NULL)
      `);
      const advanceSchedule = this.db.prepare(`
        UPDATE scheduled_workflows
        SET next_run_at = ?, snapshot_json = ?, revision = ?, updated_at = ?
        WHERE schedule_id = ? AND revision = ?
      `);

      for (const row of dueRows) {
        if (claimed.length >= limit) break;
        const schedule = deserializeSchedule(row);
        if (claimedScheduleIds.has(schedule.scheduleId)) continue;
        const unresolved = this.db.prepare(`
          SELECT 1 FROM scheduler_occurrences
          WHERE schedule_id = ? AND state IN ('claimed', 'dispatching', 'reconciliation_required')
          LIMIT 1
        `).get(schedule.scheduleId);
        if (unresolved) continue;
        const planned = planIntervalOccurrence(schedule, options.now);
        if (!planned) continue;
        const nextSchedule: ScheduledWorkflow = {
          ...schedule, nextRunAt: planned.nextRunAt, updatedAt: options.now,
          revision: schedule.revision + 1,
        };
        const occurrence: SchedulerOccurrence = {
          occurrenceId: planned.occurrenceId, state: "claimed", scheduleId: planned.scheduleId,
          projectId: planned.projectId, workflowId: planned.workflowId,
          workflowVersionId: planned.workflowVersionId, scheduledAt: planned.scheduledAt,
          idempotencyKey: planned.idempotencyKey, input: planned.input,
          workerId, claimedAt: options.now, leaseExpiresAt, attempt: 1,
        };
        insertOccurrence.run(occurrence.occurrenceId, leaseExpiresAt, JSON.stringify(occurrence), occurrence.scheduleId);
        const updated = advanceSchedule.run(
          nextSchedule.nextRunAt, serializeSchedule(nextSchedule), nextSchedule.revision,
          nextSchedule.updatedAt, nextSchedule.scheduleId, schedule.revision,
        );
        if (Number(updated.changes) !== 1) {
          throw new SchedulerStoreConflictError("Schedule changed while claiming its due occurrence.");
        }
        claimed.push(occurrence);
        claimedScheduleIds.add(schedule.scheduleId);
      }
      return claimed;
    });
    return cloneJson(claim.immediate());
  }

  async beginOccurrenceDispatch(options: BeginOccurrenceDispatchOptions): Promise<SchedulerOccurrence> {
    this.assertOpen();
    if (!options || typeof options.occurrenceId !== "string" || !options.occurrenceId.trim()) {
      throw new TypeError("occurrenceId is required.");
    }
    if (typeof options.workerId !== "string" || !options.workerId.trim()) {
      throw new TypeError("workerId is required.");
    }
    if (!isIsoDate(options.now)) throw new TypeError("now must be a canonical ISO-8601 UTC timestamp.");
    const workerId = options.workerId.trim();
    const start = this.db.transaction((): SchedulerOccurrence => {
      const controlRow = this.db.prepare(
        "SELECT state_json, revision, updated_at FROM scheduler_control WHERE singleton_id = 1",
      ).get() as ControlRow | undefined;
      if (!controlRow) throw new SchedulerStoreCorruptionError("Scheduler control row is missing.");
      const control = deserializeControl(controlRow);
      if (!control.enabled || control.mode !== "automatic") {
        throw new SchedulerStoreConflictError("Automatic scheduler control is disabled.");
      }
      const row = this.db.prepare(
        "SELECT snapshot_json, state, execution_id FROM scheduler_occurrences WHERE occurrence_id = ?",
      ).get(options.occurrenceId) as OccurrenceRow | undefined;
      if (!row) throw new SchedulerStoreConflictError("Occurrence does not exist.");
      const previous = deserializeOccurrence(row);
      if (previous.state !== "claimed" || previous.workerId !== workerId
        || previous.leaseExpiresAt <= options.now) {
        throw new SchedulerStoreConflictError("Occurrence is not claimable by this worker.");
      }
      const next: SchedulerOccurrence = {
        ...previous, state: "dispatching", dispatchStartedAt: options.now,
      };
      const result = this.db.prepare(`
        UPDATE scheduler_occurrences SET state = 'dispatching', snapshot_json = ?
        WHERE occurrence_id = ? AND state = 'claimed' AND lease_expires_at > ?
      `).run(JSON.stringify(next), options.occurrenceId, options.now);
      if (Number(result.changes) !== 1) {
        throw new SchedulerStoreConflictError("Occurrence changed before dispatch could start.");
      }
      return next;
    });
    return cloneJson(start.immediate());
  }

  async renewOccurrenceLease(options: RenewOccurrenceLeaseOptions): Promise<SchedulerOccurrence> {
    this.assertOpen();
    if (!options || typeof options.occurrenceId !== "string" || !options.occurrenceId.trim()
      || typeof options.workerId !== "string" || !options.workerId.trim()) {
      throw new TypeError("occurrenceId and workerId are required.");
    }
    if (!isIsoDate(options.now)) throw new TypeError("now must be a canonical ISO-8601 UTC timestamp.");
    if (!Number.isInteger(options.leaseMs) || options.leaseMs < 1_000 || options.leaseMs > 86_400_000) {
      throw new RangeError("leaseMs must be between 1000 and 86400000.");
    }
    const workerId = options.workerId.trim();
    const renew = this.db.transaction((): SchedulerOccurrence => {
      const row = this.db.prepare(
        "SELECT snapshot_json, state, execution_id FROM scheduler_occurrences WHERE occurrence_id = ?",
      ).get(options.occurrenceId) as OccurrenceRow | undefined;
      if (!row) throw new SchedulerStoreConflictError("Occurrence does not exist.");
      const previous = deserializeOccurrence(row);
      if ((previous.state !== "claimed" && previous.state !== "dispatching")
        || previous.workerId !== workerId || previous.leaseExpiresAt <= options.now) {
        throw new SchedulerStoreConflictError("Only the current lease owner may renew an unexpired active occurrence.");
      }
      const proposedExpiry = new Date(Date.parse(options.now) + options.leaseMs).toISOString();
      const next: SchedulerOccurrence = {
        ...previous,
        leaseExpiresAt: proposedExpiry > previous.leaseExpiresAt ? proposedExpiry : previous.leaseExpiresAt,
      };
      const result = this.db.prepare(`
        UPDATE scheduler_occurrences SET lease_expires_at = ?, snapshot_json = ?
        WHERE occurrence_id = ? AND state = ? AND lease_expires_at = ? AND snapshot_json = ?
      `).run(next.leaseExpiresAt, JSON.stringify(next), options.occurrenceId,
        previous.state, previous.leaseExpiresAt, row.snapshot_json);
      if (Number(result.changes) !== 1) {
        throw new SchedulerStoreConflictError("Occurrence changed before its lease could be renewed.");
      }
      return next;
    });
    return cloneJson(renew.immediate());
  }

  async listExpiredOccurrences(options: ListExpiredOccurrencesOptions): Promise<SchedulerOccurrence[]> {
    this.assertOpen();
    if (!options || !isIsoDate(options.now)) {
      throw new TypeError("now must be a canonical ISO-8601 UTC timestamp.");
    }
    const limit = options.limit ?? 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > 10_000) {
      throw new RangeError("limit must be between 1 and 10000.");
    }
    const rows = this.db.prepare(`
      SELECT snapshot_json, state, execution_id FROM scheduler_occurrences
      WHERE state IN ('claimed', 'dispatching') AND lease_expires_at <= ?
      ORDER BY lease_expires_at ASC, occurrence_id ASC LIMIT ?
    `).all(options.now, limit) as OccurrenceRow[];
    return rows.map(deserializeOccurrence);
  }

  async recordOccurrenceExecution(options: {
    occurrenceId: string; workerId: string; executionId: string;
  }): Promise<SchedulerOccurrence> {
    this.assertOpen();
    if (!options || typeof options.occurrenceId !== "string" || !options.occurrenceId.trim()
      || typeof options.workerId !== "string" || !options.workerId.trim()
      || typeof options.executionId !== "string" || !options.executionId.trim()) {
      throw new TypeError("occurrenceId, workerId and executionId are required.");
    }
    const row = this.db.prepare(
      "SELECT snapshot_json, state, execution_id FROM scheduler_occurrences WHERE occurrence_id = ?",
    ).get(options.occurrenceId) as OccurrenceRow | undefined;
    if (!row) throw new SchedulerStoreConflictError("Occurrence does not exist.");
    const previous = deserializeOccurrence(row);
    if (previous.state !== "dispatching" || previous.workerId !== options.workerId.trim()) {
      throw new SchedulerStoreConflictError("Only the dispatching worker can record its execution reference.");
    }
    if (previous.executionId && previous.executionId !== options.executionId) {
      throw new SchedulerStoreConflictError("Occurrence already references a different execution.");
    }
    if (previous.executionId === options.executionId) return previous;
    const next: SchedulerOccurrence = { ...previous, executionId: options.executionId };
    const result = this.db.prepare(`
      UPDATE scheduler_occurrences SET snapshot_json = ?, execution_id = ?
      WHERE occurrence_id = ? AND state = 'dispatching' AND execution_id IS NULL
    `).run(JSON.stringify(next), options.executionId, options.occurrenceId);
    if (Number(result.changes) !== 1) {
      throw new SchedulerStoreConflictError("Occurrence changed before its execution reference could be saved.");
    }
    return cloneJson(next);
  }

  async settleOccurrence(options: SettleOccurrenceOptions): Promise<SchedulerOccurrence> {
    this.assertOpen();
    if (!options || typeof options.occurrenceId !== "string" || !options.occurrenceId.trim()) {
      throw new TypeError("occurrenceId is required.");
    }
    if (typeof options.workerId !== "string" || !options.workerId.trim()) {
      throw new TypeError("workerId is required.");
    }
    if (!isIsoDate(options.settledAt)) throw new TypeError("settledAt must be a canonical ISO-8601 UTC timestamp.");
    if (!["succeeded", "failed", "reconciliation_required"].includes(options.outcome)) {
      throw new TypeError("Unsupported occurrence outcome.");
    }
    const workerId = options.workerId.trim();
    const settle = this.db.transaction((): SchedulerOccurrence => {
      const row = this.db.prepare(
        "SELECT snapshot_json, state, execution_id FROM scheduler_occurrences WHERE occurrence_id = ?",
      ).get(options.occurrenceId) as OccurrenceRow | undefined;
      if (!row) throw new SchedulerStoreConflictError("Occurrence does not exist.");
      const previous = deserializeOccurrence(row);
      if (previous.state !== "dispatching" || previous.workerId !== workerId) {
        throw new SchedulerStoreConflictError("Only the dispatching worker can settle this occurrence.");
      }
      const next: SchedulerOccurrence = {
        ...previous,
        state: options.outcome,
        settledAt: options.outcome === "reconciliation_required" ? undefined : options.settledAt,
        reconciliationRequiredAt: options.outcome === "reconciliation_required" ? options.settledAt : undefined,
      };
      const result = this.db.prepare(`
        UPDATE scheduler_occurrences SET state = ?, snapshot_json = ?
        WHERE occurrence_id = ? AND state = 'dispatching'
      `).run(next.state, JSON.stringify(next), options.occurrenceId);
      if (Number(result.changes) !== 1) {
        throw new SchedulerStoreConflictError("Occurrence changed before settlement could be saved.");
      }
      return next;
    });
    return cloneJson(settle.immediate());
  }


  async settleReconciledOccurrence(options: {
    occurrenceId: string; execution: StoredExecution; settledAt: string;
    policyRequest: PolicyActionRequest; auditEvent: OperationalAuditEvent;
  }): Promise<{ occurrence: SchedulerOccurrence; auditEvent: OperationalAuditEvent }> {
    this.assertOpen();
    if (!options || typeof options.occurrenceId !== "string" || !options.occurrenceId.trim() || !isIsoDate(options.settledAt)) {
      throw new TypeError("A valid occurrenceId and canonical settledAt are required.");
    }
    const settle = this.db.transaction(() => {
      const row = this.db.prepare("SELECT snapshot_json, state, execution_id FROM scheduler_occurrences WHERE occurrence_id = ?")
        .get(options.occurrenceId) as OccurrenceRow | undefined;
      if (!row) throw new SchedulerStoreConflictError("Occurrence does not exist.");
      const previous = deserializeOccurrence(row);
      const execution = options.execution;
      const terminal = ["succeeded", "failed", "cancelled"].includes(execution.status)
        && typeof execution.finishedAt === "string" && isIsoDate(execution.finishedAt)
        && Date.parse(execution.finishedAt) <= Date.parse(options.settledAt);
      const matches = execution.projectId === previous.projectId && execution.workflowId === previous.workflowId
        && execution.workflowVersionId === previous.workflowVersionId
        && execution.idempotencyKey === previous.idempotencyKey
        && JSON.stringify(execution.input) === JSON.stringify(previous.input)
        && (!previous.executionId || previous.executionId === execution.executionId);
      if (previous.state !== "reconciliation_required" || !terminal || !matches) {
        throw new SchedulerStoreConflictError("Only a matching terminal execution can settle a quarantined occurrence.");
      }
      const request = options.policyRequest;
      if (!request || request.actor?.kind !== "owner" || request.action !== "local_operation"
        || request.requiredScope !== "scheduler:reconcile:settle"
        || request.resource !== `scheduler/occurrence/${previous.occurrenceId}` || request.now !== options.settledAt) {
        throw new SchedulerStoreConflictError("Owner settlement policy request is invalid.");
      }
      const decision = evaluateOperationalPolicy(request);
      if (decision.decision !== "allow") throw new SchedulerStoreConflictError(`Owner settlement denied by policy: ${decision.reason}.`);
      const expectedData = {
        occurrenceId: previous.occurrenceId, executionId: execution.executionId,
        executionStatus: execution.status, workflowId: previous.workflowId,
        workflowVersionId: previous.workflowVersionId, idempotencyKey: previous.idempotencyKey,
        policyRequestId: request.requestId,
      };
      const auditEvent = createOperationalAuditEvent(options.auditEvent);
      if (auditEvent.eventType !== "scheduler.reconciliation.settled"
        || auditEvent.actor.kind !== "owner" || auditEvent.actor.id !== request.actor.id
        || auditEvent.subjectType !== "service" || auditEvent.subjectId !== previous.occurrenceId
        || auditEvent.occurredAt !== options.settledAt || auditEvent.correlationId !== request.requestId
        || auditEvent.policyVersion !== decision.policyVersion
        || JSON.stringify(auditEvent.data) !== JSON.stringify(expectedData)) {
        throw new SchedulerStoreConflictError("Settlement audit event does not match the authorized operation.");
      }
      const next: SchedulerOccurrence = {
        ...previous, state: execution.status === "succeeded" ? "succeeded" : "failed",
        executionId: execution.executionId, settledAt: options.settledAt, reconciliationRequiredAt: undefined,
      };
      const changed = this.db.prepare(`UPDATE scheduler_occurrences SET state = ?, snapshot_json = ?, execution_id = ?
        WHERE occurrence_id = ? AND state = 'reconciliation_required'`)
        .run(next.state, JSON.stringify(next), execution.executionId, previous.occurrenceId);
      if (Number(changed.changes) !== 1) throw new SchedulerStoreConflictError("Occurrence changed before authorized settlement.");
      this.db.prepare("INSERT INTO scheduler_reconciliation_audit (event_id, occurrence_id, event_json) VALUES (?, ?, ?)")
        .run(auditEvent.eventId, previous.occurrenceId, JSON.stringify(auditEvent));
      return { occurrence: next, auditEvent };
    });
    return cloneJson(settle.immediate());
  }

  async getReconciliationAuditEvent(eventId: string): Promise<OperationalAuditEvent | undefined> {
    this.assertOpen();
    const row = this.db.prepare("SELECT event_json FROM scheduler_reconciliation_audit WHERE event_id = ?")
      .get(eventId) as { event_json: string } | undefined;
    if (!row) return undefined;
    try {
      const event = createOperationalAuditEvent(JSON.parse(row.event_json) as OperationalAuditEvent);
      if (event.eventId !== eventId) throw new TypeError("Audit event ID does not match its index.");
      return event;
    }
    catch (error) { throw new SchedulerStoreCorruptionError("A scheduler reconciliation audit event is unreadable.", { cause: error }); }
  }

  async listReconciliationRequired(limit = 100): Promise<SchedulerOccurrence[]> {
    this.assertOpen();
    if (!Number.isInteger(limit) || limit < 1 || limit > 10_000) {
      throw new RangeError("limit must be between 1 and 10000.");
    }
    const rows = this.db.prepare(`
      SELECT snapshot_json, state, execution_id FROM scheduler_occurrences
      WHERE state = 'reconciliation_required'
      ORDER BY occurrence_id ASC LIMIT ?
    `).all(limit) as OccurrenceRow[];
    return rows.map(deserializeOccurrence);
  }

  close(): void {
    if (this.closed) return;
    this.db.close();
    this.closed = true;
  }
}
