import Database from "better-sqlite3";
import {
  assessServerWatchdogTopology,
  type ServerWatchdogTopology,
  type WatchdogHeartbeat,
} from "../scheduler/watchdog-protocol.ts";

export class WatchdogRegistryConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WatchdogRegistryConflictError";
  }
}

export class WatchdogRegistryCorruptionError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "WatchdogRegistryCorruptionError";
  }
}

export interface StoredWatchdogTopology {
  topology: ServerWatchdogTopology;
  revision: number;
  updatedAt: string;
}

export interface StoredWatchdogHeartbeat {
  heartbeat: WatchdogHeartbeat;
  acceptedAt: string;
}

export interface SaveWatchdogTopologyOptions {
  topology: ServerWatchdogTopology;
  updatedAt: string;
  expectedRevision: number;
}

export interface AcceptWatchdogHeartbeatOptions {
  heartbeat: WatchdogHeartbeat;
  receivedAt: string;
  maxAgeMs: number;
}

export interface WatchdogRegistryStore {
  saveTopology(options: SaveWatchdogTopologyOptions): Promise<StoredWatchdogTopology>;
  getTopology(serverId: string): Promise<StoredWatchdogTopology | undefined>;
  listTopologies(limit?: number): Promise<StoredWatchdogTopology[]>;
  acceptHeartbeat(options: AcceptWatchdogHeartbeatOptions): Promise<StoredWatchdogHeartbeat>;
  listHeartbeats(serverId: string): Promise<StoredWatchdogHeartbeat[]>;
  getSequenceWatermarks(serverId: string): Promise<Record<string, number>>;
}

function validateId(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length < 1 || value.trim().length > 128
    || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new TypeError(label + " must be a non-empty identifier of at most 128 characters.");
  }
}

function validateTimestamp(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))
    || new Date(Date.parse(value)).toISOString() !== value) {
    throw new TypeError(label + " must be a canonical ISO-8601 UTC timestamp.");
  }
}

function parseTopology(value: string, serverId: string): ServerWatchdogTopology {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new WatchdogRegistryCorruptionError("Stored watchdog topology is not valid JSON.", { cause: error });
  }
  try {
    const assessment = assessServerWatchdogTopology(parsed as ServerWatchdogTopology);
    if (assessment.serverId !== serverId || assessment.status === "invalid") {
      throw new TypeError("Stored watchdog topology identity or uniqueness is invalid.");
    }
    return parsed as ServerWatchdogTopology;
  } catch (error) {
    throw new WatchdogRegistryCorruptionError("Stored watchdog topology failed validation.", { cause: error });
  }
}

/**
 * Durable topology and heartbeat receiver registry. Heartbeats are accepted
 * only after a trusted transport adapter has authenticated the sender.
 * SQLite stores sequence watermarks atomically with the latest observation.
 */
export class SqliteWatchdogRegistryStore implements WatchdogRegistryStore {
  private readonly db: InstanceType<typeof Database>;
  private closed = false;

  constructor(databasePath: string, options: { busyTimeoutMs?: number } = {}) {
    if (typeof databasePath !== "string" || !databasePath.trim() || databasePath === ":memory:") {
      throw new TypeError("A non-empty file path is required for durable watchdog registry storage.");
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
        CREATE TABLE IF NOT EXISTS watchdog_registry_meta (
          singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
          schema_version INTEGER NOT NULL
        ) STRICT;
        INSERT OR IGNORE INTO watchdog_registry_meta (singleton_id, schema_version) VALUES (1, 1);
        CREATE TABLE IF NOT EXISTS watchdog_server_topologies (
          server_id TEXT PRIMARY KEY,
          topology_json TEXT NOT NULL,
          revision INTEGER NOT NULL CHECK (revision >= 1),
          updated_at TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS watchdog_heartbeats (
          server_id TEXT NOT NULL,
          guard_id TEXT NOT NULL,
          instance_id TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('model_guard', 'robot_service_guard')),
          sequence INTEGER NOT NULL CHECK (sequence >= 1),
          observed_at TEXT NOT NULL,
          health TEXT NOT NULL CHECK (health IN ('healthy', 'unhealthy', 'unknown')),
          accepted_at TEXT NOT NULL,
          PRIMARY KEY (server_id, guard_id),
          FOREIGN KEY (server_id) REFERENCES watchdog_server_topologies(server_id) ON DELETE CASCADE
        ) STRICT;
        CREATE INDEX IF NOT EXISTS watchdog_heartbeat_server
          ON watchdog_heartbeats (server_id, guard_id);
      `);
      const version = this.db.prepare(
        "SELECT schema_version FROM watchdog_registry_meta WHERE singleton_id = 1",
      ).get() as { schema_version: number };
      if (version.schema_version !== 1) {
        throw new Error("Unsupported watchdog registry schema version " + version.schema_version + ".");
      }
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("Watchdog registry store is closed.");
  }

  private mapTopology(row: Record<string, unknown>): StoredWatchdogTopology {
    const serverId = String(row.server_id);
    return {
      topology: parseTopology(String(row.topology_json), serverId),
      revision: Number(row.revision),
      updatedAt: String(row.updated_at),
    };
  }

  private mapHeartbeat(row: Record<string, unknown>): StoredWatchdogHeartbeat {
    return {
      heartbeat: {
        serverId: String(row.server_id),
        guardId: String(row.guard_id),
        instanceId: String(row.instance_id),
        role: row.role as WatchdogHeartbeat["role"],
        sequence: Number(row.sequence),
        observedAt: String(row.observed_at),
        health: row.health as WatchdogHeartbeat["health"],
        authenticated: true,
      },
      acceptedAt: String(row.accepted_at),
    };
  }

  async saveTopology(options: SaveWatchdogTopologyOptions): Promise<StoredWatchdogTopology> {
    this.assertOpen();
    if (!options || !options.topology) throw new TypeError("topology is required.");
    validateTimestamp(options.updatedAt, "updatedAt");
    if (!Number.isInteger(options.expectedRevision) || options.expectedRevision < 0) {
      throw new RangeError("expectedRevision must be a non-negative integer.");
    }
    const assessment = assessServerWatchdogTopology(options.topology);
    if (assessment.status === "invalid") {
      throw new TypeError("Invalid topology cannot be persisted; resolve duplicate guard identities and roles first.");
    }
    const serverId = options.topology.serverId;
    const serialized = JSON.stringify(options.topology);
    const transaction = this.db.transaction(() => {
      const existing = this.db.prepare(
        "SELECT revision, topology_json FROM watchdog_server_topologies WHERE server_id = ?",
      ).get(serverId) as { revision: number; topology_json: string } | undefined;
      const currentRevision = existing?.revision ?? 0;
      if (currentRevision !== options.expectedRevision) {
        throw new WatchdogRegistryConflictError("Watchdog topology revision changed; reload before saving.");
      }
      const nextRevision = currentRevision + 1;
      if (existing) {
        this.db.prepare(`
          UPDATE watchdog_server_topologies
          SET topology_json = ?, revision = ?, updated_at = ?
          WHERE server_id = ? AND revision = ?
        `).run(serialized, nextRevision, options.updatedAt, serverId, currentRevision);
      } else {
        this.db.prepare(`
          INSERT INTO watchdog_server_topologies (server_id, topology_json, revision, updated_at)
          VALUES (?, ?, ?, ?)
        `).run(serverId, serialized, nextRevision, options.updatedAt);
      }

      if (existing) {
        const previous = parseTopology(existing.topology_json, serverId);
        const retained = new Set(options.topology.guards
          .filter((guard) => guard.enabled)
          .map((guard) => guard.guardId + "|" + guard.instanceId + "|" + guard.role));
        const removed = previous.guards.filter((guard) =>
          !retained.has(guard.guardId + "|" + guard.instanceId + "|" + guard.role));
        for (const guard of removed) {
          this.db.prepare(
            "DELETE FROM watchdog_heartbeats WHERE server_id = ? AND guard_id = ?",
          ).run(serverId, guard.guardId);
        }
      }
      const row = this.db.prepare(
        "SELECT * FROM watchdog_server_topologies WHERE server_id = ?",
      ).get(serverId) as Record<string, unknown>;
      return this.mapTopology(row);
    });
    return transaction();
  }

  async getTopology(serverId: string): Promise<StoredWatchdogTopology | undefined> {
    this.assertOpen();
    validateId(serverId, "serverId");
    const row = this.db.prepare(
      "SELECT * FROM watchdog_server_topologies WHERE server_id = ?",
    ).get(serverId) as Record<string, unknown> | undefined;
    return row ? this.mapTopology(row) : undefined;
  }

  async listTopologies(limit = 100): Promise<StoredWatchdogTopology[]> {
    this.assertOpen();
    if (!Number.isInteger(limit) || limit < 1 || limit > 10_000) {
      throw new RangeError("limit must be an integer between 1 and 10000.");
    }
    const rows = this.db.prepare(
      "SELECT * FROM watchdog_server_topologies ORDER BY server_id ASC LIMIT ?",
    ).all(limit) as Record<string, unknown>[];
    return rows.map((row) => this.mapTopology(row));
  }

  async acceptHeartbeat(options: AcceptWatchdogHeartbeatOptions): Promise<StoredWatchdogHeartbeat> {
    this.assertOpen();
    if (!options || !options.heartbeat) throw new TypeError("heartbeat is required.");
    const heartbeat = options.heartbeat;
    validateTimestamp(options.receivedAt, "receivedAt");
    validateTimestamp(heartbeat.observedAt, "heartbeat.observedAt");
    if (!Number.isInteger(options.maxAgeMs) || options.maxAgeMs < 1_000 || options.maxAgeMs > 86_400_000) {
      throw new RangeError("maxAgeMs must be between 1000 and 86400000.");
    }
    validateId(heartbeat.serverId, "heartbeat.serverId");
    validateId(heartbeat.guardId, "heartbeat.guardId");
    validateId(heartbeat.instanceId, "heartbeat.instanceId");
    if (heartbeat.authenticated !== true) {
      throw new TypeError("Unauthenticated watchdog heartbeat rejected.");
    }
    if (!Number.isSafeInteger(heartbeat.sequence) || heartbeat.sequence < 1) {
      throw new TypeError("heartbeat.sequence must be a positive safe integer.");
    }
    if (heartbeat.role !== "model_guard" && heartbeat.role !== "robot_service_guard") {
      throw new TypeError("heartbeat.role is invalid.");
    }
    if (heartbeat.health !== "healthy" && heartbeat.health !== "unhealthy" && heartbeat.health !== "unknown") {
      throw new TypeError("heartbeat.health is invalid.");
    }
    const ageMs = Date.parse(options.receivedAt) - Date.parse(heartbeat.observedAt);
    if (ageMs < 0 || ageMs > options.maxAgeMs) {
      throw new TypeError("Stale or future watchdog heartbeat rejected.");
    }

    const transaction = this.db.transaction(() => {
      const topologyRow = this.db.prepare(
        "SELECT topology_json FROM watchdog_server_topologies WHERE server_id = ?",
      ).get(heartbeat.serverId) as { topology_json: string } | undefined;
      if (!topologyRow) throw new WatchdogRegistryConflictError("No topology is registered for this server.");
      const topology = parseTopology(topologyRow.topology_json, heartbeat.serverId);
      const registration = topology.guards.find((guard) =>
        guard.guardId === heartbeat.guardId && guard.enabled);
      if (!registration || registration.instanceId !== heartbeat.instanceId || registration.role !== heartbeat.role) {
        throw new WatchdogRegistryConflictError("Heartbeat identity does not match an enabled registered guard instance.");
      }
      const existing = this.db.prepare(
        "SELECT sequence FROM watchdog_heartbeats WHERE server_id = ? AND guard_id = ?",
      ).get(heartbeat.serverId, heartbeat.guardId) as { sequence: number } | undefined;
      if (existing && heartbeat.sequence <= existing.sequence) {
        throw new WatchdogRegistryConflictError("Heartbeat sequence replay or out-of-order update rejected.");
      }
      this.db.prepare(`
        INSERT INTO watchdog_heartbeats
          (server_id, guard_id, instance_id, role, sequence, observed_at, health, accepted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(server_id, guard_id) DO UPDATE SET
          instance_id = excluded.instance_id,
          role = excluded.role,
          sequence = excluded.sequence,
          observed_at = excluded.observed_at,
          health = excluded.health,
          accepted_at = excluded.accepted_at
      `).run(
        heartbeat.serverId, heartbeat.guardId, heartbeat.instanceId, heartbeat.role,
        heartbeat.sequence, heartbeat.observedAt, heartbeat.health, options.receivedAt,
      );
      const row = this.db.prepare(
        "SELECT * FROM watchdog_heartbeats WHERE server_id = ? AND guard_id = ?",
      ).get(heartbeat.serverId, heartbeat.guardId) as Record<string, unknown>;
      return this.mapHeartbeat(row);
    });
    return transaction();
  }

  async listHeartbeats(serverId: string): Promise<StoredWatchdogHeartbeat[]> {
    this.assertOpen();
    validateId(serverId, "serverId");
    const rows = this.db.prepare(
      "SELECT * FROM watchdog_heartbeats WHERE server_id = ? ORDER BY guard_id ASC",
    ).all(serverId) as Record<string, unknown>[];
    return rows.map((row) => this.mapHeartbeat(row));
  }

  async getSequenceWatermarks(serverId: string): Promise<Record<string, number>> {
    this.assertOpen();
    validateId(serverId, "serverId");
    const rows = this.db.prepare(
      "SELECT guard_id, sequence FROM watchdog_heartbeats WHERE server_id = ? ORDER BY guard_id ASC",
    ).all(serverId) as Array<{ guard_id: string; sequence: number }>;
    return Object.fromEntries(rows.map((row) => [row.guard_id, row.sequence]));
  }

  close(): void {
    if (this.closed) return;
    this.db.close();
    this.closed = true;
  }
}
