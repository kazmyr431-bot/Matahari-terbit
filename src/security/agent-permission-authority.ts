import Database from "better-sqlite3";
import { AGENT_PERMISSIONS,
  createAgentPermissionProfile,
  evaluateAgentPermission,
  type AgentAccessLevel,
  type AgentPermission,
  type AgentPermissionGrant,
  type AgentPermissionProfile,
  type AgentPermissionRequest,
  type AgentPermissionDecision,
} from "./agent-permissions.ts";

export const AGENT_AUTHORITY_SCHEMA_VERSION = 1 as const;
export type AgentAuthorityProfile = AgentPermissionProfile & {
  accessPercent: number;
};
export interface VerifiedOwnerContext {
  /** Set only by the server's verified owner-session middleware. */
  authenticated: true;
  ownerId: string;
  sessionId: string;
}
export interface StoredAgentAuthority {
  profile: AgentAuthorityProfile;
  revision: number;
  updatedAt: string;
}
export interface AgentPolicyAuditEvent {
  eventId: string;
  ownerId: string;
  agentId: string;
  action: "profile.created" | "authority.changed" | "permission.granted" | "permission.revoked" | "permission.denied" | "permission.undenied";
  previousRevision: number;
  newRevision: number;
  occurredAt: string;
  details: Record<string, unknown>;
}
const LEVELS: readonly AgentAccessLevel[] = ["minimal", "limited", "standard", "expanded", "autonomous", "owner_delegated"];
function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 256;
}
function isAgentPermission(value: unknown): value is AgentPermission {
  return typeof value === "string" && (AGENT_PERMISSIONS as readonly string[]).includes(value);
}\nfunction validTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value))
    && new Date(Date.parse(value)).toISOString() === value;
}
function assertTimestamp(value: unknown, label: string): asserts value is string {
  if (!validTimestamp(value)) throw new TypeError(label + " must be a canonical ISO-8601 UTC timestamp.");
}
export function accessLevelForPercent(percent: number): AgentAccessLevel {
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new RangeError("accessPercent must be an integer between 0 and 100.");
  }
  if (percent <= 19) return "minimal";
  if (percent <= 39) return "limited";
  if (percent <= 59) return "standard";
  if (percent <= 79) return "expanded";
  if (percent <= 99) return "autonomous";
  return "owner_delegated";
}
export function createAgentAuthorityProfile(options: {
  agentId: string; accessPercent?: number; projectIds: string[];
}): AgentAuthorityProfile {
  const accessPercent = options.accessPercent ?? 10;
  const base = createAgentPermissionProfile({
    agentId: options.agentId,
    accessLevel: accessLevelForPercent(accessPercent),
    projectIds: options.projectIds,
  });
  return { ...base, accessPercent };
}
export function evaluateAgentAuthority(
  profile: AgentAuthorityProfile,
  request: AgentPermissionRequest,
): AgentPermissionDecision {
  if (!profile || !Number.isInteger(profile.accessPercent)
    || profile.accessPercent < 0 || profile.accessPercent > 100
    || profile.accessLevel !== accessLevelForPercent(profile.accessPercent)) {
    return {
      schemaVersion: 1, requestId: request?.requestId ?? "invalid",
      decision: "deny", reason: "invalid_request",
      decidedAt: validTimestamp(request?.now) ? request.now : new Date(0).toISOString(),
    };
  }
  if (profile.accessPercent === 0) {
    return {
      schemaVersion: 1, requestId: request?.requestId ?? "invalid",
      decision: "deny", reason: "permission_not_granted",
      decidedAt: validTimestamp(request?.now) ? request.now : new Date(0).toISOString(),
      profileVersion: profile.version,
    };
  }
  return evaluateAgentPermission(profile, request);
}
export class AgentAuthorityConflictError extends Error {
  constructor(message: string) { super(message); this.name = "AgentAuthorityConflictError"; }
}
function requireOwner(owner: VerifiedOwnerContext): void {
  if (!owner || owner.authenticated !== true || !nonEmpty(owner.ownerId) || !nonEmpty(owner.sessionId)) {
    throw new Error("A verified owner session is required.");
  }
}
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function validateProfile(profile: AgentAuthorityProfile): void {
  if (!profile || !Number.isInteger(profile.accessPercent) || profile.accessPercent < 0
    || profile.accessPercent > 100 || profile.accessLevel !== accessLevelForPercent(profile.accessPercent)
    || !nonEmpty(profile.agentId) || !Array.isArray(profile.projectIds)
    || !profile.projectIds.length || !profile.projectIds.every(nonEmpty)) {
    throw new TypeError("Agent authority profile is invalid.");
  }
  // Validate the legacy permission model's complete grant/deny schema too.
  const probe: AgentPermissionRequest = {
    schemaVersion: 1, requestId: "authority-validation", agentId: profile.agentId,
    projectId: profile.projectIds[0], resourceId: "validation", permission: "workspace:read",
    now: "2000-01-01T00:00:00.000Z",
  };
  const decision = evaluateAgentPermission(profile, probe);
  if (decision.reason === "profile_not_found") throw new TypeError("Agent permission profile is invalid.");
}
export class SqliteAgentAuthorityStore {
  private readonly db: InstanceType<typeof Database>;
  private closed = false;
  constructor(databasePath: string, options: { busyTimeoutMs?: number } = {}) {
    if (!nonEmpty(databasePath) || databasePath === ":memory:") {
      throw new TypeError("A non-empty file path is required for durable agent authority storage.");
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
    } catch (error) { this.db.close(); throw error; }
  }
  private migrate(): void {
    const current = Number(this.db.pragma("user_version", { simple: true }) as number | bigint);
    if (current > AGENT_AUTHORITY_SCHEMA_VERSION) throw new Error("Agent authority database is newer than this application.");
    if (current === AGENT_AUTHORITY_SCHEMA_VERSION) return;
    if (current !== 0) throw new Error("Unsupported agent authority database schema.");
    this.db.transaction(() => {
      this.db.exec(`
        CREATE TABLE agent_authority_profiles (
          owner_id TEXT NOT NULL, agent_id TEXT NOT NULL, profile_json TEXT NOT NULL,
          revision INTEGER NOT NULL CHECK (revision >= 1), updated_at TEXT NOT NULL,
          PRIMARY KEY (owner_id, agent_id)
        ) STRICT;
        CREATE TABLE agent_policy_audit (
          event_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, agent_id TEXT NOT NULL,
          action TEXT NOT NULL, previous_revision INTEGER NOT NULL CHECK (previous_revision >= 0),
          new_revision INTEGER NOT NULL CHECK (new_revision >= 1), occurred_at TEXT NOT NULL,
          details_json TEXT NOT NULL
        ) STRICT;
        CREATE INDEX agent_policy_audit_owner_time ON agent_policy_audit(owner_id, occurred_at DESC);
        CREATE TRIGGER agent_policy_audit_no_update BEFORE UPDATE ON agent_policy_audit
          BEGIN SELECT RAISE(ABORT, 'agent policy audit is append-only'); END;
        CREATE TRIGGER agent_policy_audit_no_delete BEFORE DELETE ON agent_policy_audit
          BEGIN SELECT RAISE(ABORT, 'agent policy audit is append-only'); END;
      `);
      this.db.pragma(`user_version = ${AGENT_AUTHORITY_SCHEMA_VERSION}`);
    }).exclusive();
  }
  private assertOpen(): void { if (this.closed) throw new Error("Agent authority store is closed."); }
  private read(ownerId: string, agentId: string): StoredAgentAuthority | undefined {
    const row = this.db.prepare("SELECT profile_json, revision, updated_at FROM agent_authority_profiles WHERE owner_id = ? AND agent_id = ?")
      .get(ownerId, agentId) as { profile_json: string; revision: number; updated_at: string } | undefined;
    if (!row) return undefined;
    let profile: unknown;
    try { profile = JSON.parse(row.profile_json); }
    catch (error) { throw new Error("Stored agent authority profile is corrupted.", { cause: error }); }
    validateProfile(profile as AgentAuthorityProfile);
    return { profile: clone(profile as AgentAuthorityProfile), revision: row.revision, updatedAt: row.updated_at };
  }
  get(owner: VerifiedOwnerContext, agentId: string): StoredAgentAuthority | undefined {
    this.assertOpen(); requireOwner(owner);
    if (!nonEmpty(agentId)) throw new TypeError("agentId is required.");
    return this.read(owner.ownerId, agentId);
  }
  create(owner: VerifiedOwnerContext, profile: AgentAuthorityProfile, occurredAt: string): StoredAgentAuthority {
    this.assertOpen(); requireOwner(owner); assertTimestamp(occurredAt, "occurredAt"); validateProfile(profile);
    const snapshot = clone({ ...profile, version: 1 });
    return this.db.transaction(() => {
      const exists = this.read(owner.ownerId, snapshot.agentId);
      if (exists) throw new AgentAuthorityConflictError("Agent authority profile already exists.");
      this.db.prepare("INSERT INTO agent_authority_profiles(owner_id, agent_id, profile_json, revision, updated_at) VALUES (?, ?, ?, 1, ?)")
        .run(owner.ownerId, snapshot.agentId, JSON.stringify(snapshot), occurredAt);
      this.appendAudit(owner.ownerId, snapshot.agentId, "profile.created", 0, 1, occurredAt, { accessPercent: snapshot.accessPercent });
      return { profile: snapshot, revision: 1, updatedAt: occurredAt };
    }).immediate();
  }
  setAccessPercent(owner: VerifiedOwnerContext, agentId: string, percent: number, expectedRevision: number, occurredAt: string): StoredAgentAuthority {
    this.assertOpen(); requireOwner(owner); assertTimestamp(occurredAt, "occurredAt");
    const level = accessLevelForPercent(percent);
    return this.mutate(owner, agentId, expectedRevision, occurredAt, "authority.changed", { accessPercent: percent }, profile => {
      profile.accessPercent = percent; profile.accessLevel = level;
    });
  }
  grant(owner: VerifiedOwnerContext, agentId: string, grant: AgentPermissionGrant, expectedRevision: number, occurredAt: string): StoredAgentAuthority {
    this.assertOpen(); requireOwner(owner); assertTimestamp(occurredAt, "occurredAt");
    if (!grant || typeof grant !== "object" || !isAgentPermission(grant.permission) || grant.grantedBy !== "owner" || !nonEmpty(grant.resourceId)
      || !validTimestamp(grant.grantedAt) || (grant.expiresAt !== undefined && (!validTimestamp(grant.expiresAt) || Date.parse(grant.expiresAt) <= Date.parse(grant.grantedAt)))) {
      throw new TypeError("Owner permission grant is invalid.");
    }
    const normalized = clone(grant);
    return this.mutate(owner, agentId, expectedRevision, occurredAt, "permission.granted", {
      permission: grant.permission, resourceId: grant.resourceId, expiresAt: grant.expiresAt ?? null,
    }, profile => {
      if (!profile.grants.some(item => item.permission === normalized.permission && item.resourceId === normalized.resourceId)) {
        profile.grants.push(normalized);
      }
    });
  }
  revoke(owner: VerifiedOwnerContext, agentId: string, permission: AgentPermission, resourceId: string, expectedRevision: number, occurredAt: string): StoredAgentAuthority {
    this.assertOpen(); requireOwner(owner); assertTimestamp(occurredAt, "occurredAt");
    if (!isAgentPermission(permission) || !nonEmpty(resourceId)) throw new TypeError("permission and resourceId are required.");
    return this.mutate(owner, agentId, expectedRevision, occurredAt, "permission.revoked", { permission, resourceId }, profile => {
      profile.grants = profile.grants.filter(item => !(item.permission === permission && item.resourceId === resourceId));
    });
  }
  setDenied(owner: VerifiedOwnerContext, agentId: string, permission: AgentPermission, denied: boolean, expectedRevision: number, occurredAt: string): StoredAgentAuthority {
    this.assertOpen(); requireOwner(owner); assertTimestamp(occurredAt, "occurredAt");
    if (!isAgentPermission(permission)) throw new TypeError("permission is invalid.");
    return this.mutate(owner, agentId, expectedRevision, occurredAt, denied ? "permission.denied" : "permission.undenied", { permission }, profile => {
      profile.deniedPermissions = denied
        ? [...new Set([...profile.deniedPermissions, permission])]
        : profile.deniedPermissions.filter(item => item !== permission);
    });
  }
  private mutate(
    owner: VerifiedOwnerContext, agentId: string, expectedRevision: number, occurredAt: string,
    action: AgentPolicyAuditEvent["action"], details: Record<string, unknown>,
    change: (profile: AgentAuthorityProfile) => void,
  ): StoredAgentAuthority {
    if (!nonEmpty(agentId) || !Number.isInteger(expectedRevision) || expectedRevision < 1) {
      throw new TypeError("agentId and a positive expectedRevision are required.");
    }
    return this.db.transaction(() => {
      const current = this.read(owner.ownerId, agentId);
      if (!current) throw new AgentAuthorityConflictError("Agent authority profile does not exist for this owner.");
      if (current.revision !== expectedRevision) throw new AgentAuthorityConflictError("Agent authority revision changed; reload before saving.");
      const next = clone(current.profile);
      change(next);
      next.version = expectedRevision + 1;
      validateProfile(next);
      const result = this.db.prepare(`UPDATE agent_authority_profiles SET profile_json = ?, revision = ?, updated_at = ?
        WHERE owner_id = ? AND agent_id = ? AND revision = ?`)
        .run(JSON.stringify(next), next.version, occurredAt, owner.ownerId, agentId, expectedRevision);
      if (Number(result.changes) !== 1) throw new AgentAuthorityConflictError("Agent authority revision changed; reload before saving.");
      this.appendAudit(owner.ownerId, agentId, action, expectedRevision, next.version, occurredAt, details);
      return { profile: next, revision: next.version, updatedAt: occurredAt };
    }).immediate();
  }
  private appendAudit(ownerId: string, agentId: string, action: AgentPolicyAuditEvent["action"], previousRevision: number, newRevision: number, occurredAt: string, details: Record<string, unknown>): void {
    this.db.prepare("INSERT INTO agent_policy_audit(event_id, owner_id, agent_id, action, previous_revision, new_revision, occurred_at, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(`policy-${ownerId}-${agentId}-${newRevision}`, ownerId, agentId, action, previousRevision, newRevision, occurredAt, JSON.stringify(details));
  }
  listAudit(owner: VerifiedOwnerContext, agentId?: string, limit = 100): AgentPolicyAuditEvent[] {
    this.assertOpen(); requireOwner(owner);
    if (!Number.isInteger(limit) || limit < 1 || limit > 1_000) throw new RangeError("limit must be between 1 and 1000.");
    if (agentId !== undefined && !nonEmpty(agentId)) throw new TypeError("agentId is invalid.");
    const rows = agentId === undefined
      ? this.db.prepare("SELECT * FROM agent_policy_audit WHERE owner_id = ? ORDER BY new_revision DESC, agent_id ASC LIMIT ?").all(owner.ownerId, limit)
      : this.db.prepare("SELECT * FROM agent_policy_audit WHERE owner_id = ? AND agent_id = ? ORDER BY new_revision DESC LIMIT ?").all(owner.ownerId, agentId, limit);
    return (rows as Array<Record<string, unknown>>).map(row => ({
      eventId: String(row.event_id), ownerId: String(row.owner_id), agentId: String(row.agent_id),
      action: row.action as AgentPolicyAuditEvent["action"], previousRevision: Number(row.previous_revision),
      newRevision: Number(row.new_revision), occurredAt: String(row.occurred_at),
      details: JSON.parse(String(row.details_json)) as Record<string, unknown>,
    }));
  }
  close(): void { if (this.closed) return; this.db.close(); this.closed = true; }
}
