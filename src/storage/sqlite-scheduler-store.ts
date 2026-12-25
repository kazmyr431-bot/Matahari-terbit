import Database from "better-sqlite3";
import {
  SchedulerStoreConflictError,
  SchedulerStoreCorruptionError,
  type ScheduledWorkflow,
  type SchedulerControlState,
  type SchedulerStore,
} from "../scheduler/scheduler-store.ts";

const SCHEMA_VERSION = 1;
const DEFAULT_CONTROL = { enabled: false, mode: "manual" as const };

type ScheduleRow = { snapshot_json: string };
type ControlRow = { state_json: string; revision: number; updated_at: string };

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
    const current = Number(this.db.pragma("user_version", { simple: true }) as number | bigint);
    if (current > SCHEMA_VERSION) {
      throw new Error(`Database schema version ${current} is newer than supported version ${SCHEMA_VERSION}.`);
    }
    if (current === SCHEMA_VERSION) return;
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
      this.db.pragma(`user_version = ${SCHEMA_VERSION}`);
    });
    migrateV1.exclusive();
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

  close(): void {
    if (this.closed) return;
    this.db.close();
    this.closed = true;
  }
}
