export type WatchdogRole = "model_guard" | "robot_service_guard";
export type WatchdogOwnerMode = "running" | "scheduled_rest" | "stopped";
export type WatchdogHealth = "healthy" | "unhealthy" | "unknown";

export interface FailureDomainIdentity {
  processId: string;
  hostId: string;
  credentialDomainId: string;
  networkPathId: string;
  powerDomainId: string;
}

export interface WatchdogRegistration {
  serverId: string;
  guardId: string;
  instanceId: string;
  role: WatchdogRole;
  enabled: boolean;
  failureDomain: FailureDomainIdentity;
}

export interface ServerWatchdogTopology {
  serverId: string;
  managerFailureDomain: FailureDomainIdentity;
  guards: WatchdogRegistration[];
}

export type WatchdogTopologyIssueCode =
  | "missing_model_guard"
  | "missing_robot_service_guard"
  | "disabled_guard"
  | "duplicate_guard_id"
  | "duplicate_instance_id"
  | "duplicate_role"
  | "shared_process_domain"
  | "shared_host_domain"
  | "shared_credential_domain"
  | "shared_network_domain"
  | "shared_power_domain";

export interface WatchdogTopologyIssue {
  code: WatchdogTopologyIssueCode;
  identities: string[];
  detail: string;
}

export interface WatchdogTopologyAssessment {
  serverId: string;
  status: "ready" | "incomplete" | "degraded" | "invalid";
  rolesPresent: WatchdogRole[];
  missingRoles: WatchdogRole[];
  issues: WatchdogTopologyIssue[];
  independentAcrossAllDomains: boolean;
}

const REQUIRED_ROLES: WatchdogRole[] = ["model_guard", "robot_service_guard"];
const DOMAIN_FIELDS: Array<keyof FailureDomainIdentity> = [
  "processId",
  "hostId",
  "credentialDomainId",
  "networkPathId",
  "powerDomainId",
];
const DOMAIN_ISSUE: Record<keyof FailureDomainIdentity, WatchdogTopologyIssueCode> = {
  processId: "shared_process_domain",
  hostId: "shared_host_domain",
  credentialDomainId: "shared_credential_domain",
  networkPathId: "shared_network_domain",
  powerDomainId: "shared_power_domain",
};

function assertIdentifier(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length < 1 || value.trim().length > 128
    || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new TypeError(label + " must be a non-empty identifier of at most 128 characters.");
  }
}

function assertFailureDomain(value: unknown, label: string): asserts value is FailureDomainIdentity {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " is required.");
  }
  const domain = value as Record<string, unknown>;
  for (const field of DOMAIN_FIELDS) assertIdentifier(domain[field], label + "." + field);
}

function assertCanonicalUtc(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))
    || new Date(Date.parse(value)).toISOString() !== value) {
    throw new TypeError(label + " must be a canonical ISO-8601 UTC timestamp.");
  }
}

/**
 * Evaluates the declared topology for one managed server. "ready" means both
 * guard roles exist and neither guard shares any declared failure domain with
 * the manager or the other guard. A configured-but-co-located pair is degraded,
 * never silently accepted as independent.
 */
export function assessServerWatchdogTopology(
  topology: ServerWatchdogTopology,
): WatchdogTopologyAssessment {
  if (!topology || typeof topology !== "object") throw new TypeError("topology is required.");
  assertIdentifier(topology.serverId, "serverId");
  assertFailureDomain(topology.managerFailureDomain, "managerFailureDomain");
  if (!Array.isArray(topology.guards) || topology.guards.length > 100) {
    throw new RangeError("guards must be an array containing at most 100 registrations.");
  }

  const issues: WatchdogTopologyIssue[] = [];
  const active = topology.guards.filter((guard) => guard && guard.enabled);
  for (const guard of topology.guards) {
    if (!guard || typeof guard !== "object") throw new TypeError("Every guard registration must be an object.");
    assertIdentifier(guard.serverId, "guard.serverId");
    assertIdentifier(guard.guardId, "guard.guardId");
    assertIdentifier(guard.instanceId, "guard.instanceId");
    assertFailureDomain(guard.failureDomain, "guard.failureDomain");
    if (guard.serverId !== topology.serverId) {
      throw new TypeError("Every guard registration must belong to the assessed server.");
    }
    if (guard.role !== "model_guard" && guard.role !== "robot_service_guard") {
      throw new TypeError("Guard role is invalid.");
    }
    if (typeof guard.enabled !== "boolean") throw new TypeError("guard.enabled must be a boolean.");
    if (!guard.enabled) {
      issues.push({ code: "disabled_guard", identities: [guard.guardId], detail: "A required guard registration is disabled." });
    }
  }

  const rolesPresent = REQUIRED_ROLES.filter((role) => active.some((guard) => guard.role === role));
  const missingRoles = REQUIRED_ROLES.filter((role) => !rolesPresent.includes(role));
  for (const role of missingRoles) {
    issues.push({
      code: role === "model_guard" ? "missing_model_guard" : "missing_robot_service_guard",
      identities: [topology.serverId],
      detail: "The managed server does not have an enabled " + role + ".",
    });
  }

  const seenGuardIds = new Set<string>();
  const seenInstances = new Set<string>();
  const seenRoles = new Set<WatchdogRole>();
  for (const guard of active) {
    if (seenGuardIds.has(guard.guardId)) {
      issues.push({ code: "duplicate_guard_id", identities: [guard.guardId], detail: "Guard IDs must be unique per server." });
    }
    if (seenInstances.has(guard.instanceId)) {
      issues.push({ code: "duplicate_instance_id", identities: [guard.instanceId], detail: "Guard instance IDs must be unique per server." });
    }
    if (seenRoles.has(guard.role)) {
      issues.push({ code: "duplicate_role", identities: [guard.role], detail: "Only one active registration per required guard role is accepted in this protocol version." });
    }
    seenGuardIds.add(guard.guardId);
    seenInstances.add(guard.instanceId);
    seenRoles.add(guard.role);
  }

  const identities = [
    { id: "manager", failureDomain: topology.managerFailureDomain },
    ...active.map((guard) => ({ id: guard.guardId, failureDomain: guard.failureDomain })),
  ];
  for (const field of DOMAIN_FIELDS) {
    const byValue = new Map<string, string[]>();
    for (const identity of identities) {
      const value = identity.failureDomain[field];
      const group = byValue.get(value) ?? [];
      group.push(identity.id);
      byValue.set(value, group);
    }
    for (const [value, ids] of byValue) {
      if (ids.length > 1) {
        issues.push({
          code: DOMAIN_ISSUE[field],
          identities: ids,
          detail: "Shared " + field + " (" + value + ") creates a common failure boundary.",
        });
      }
    }
  }

  const invalid = issues.some((issue) =>
    issue.code === "duplicate_guard_id" || issue.code === "duplicate_instance_id" || issue.code === "duplicate_role");
  const incomplete = missingRoles.length > 0;
  const degraded = issues.length > 0;
  return {
    serverId: topology.serverId,
    status: invalid ? "invalid" : incomplete ? "incomplete" : degraded ? "degraded" : "ready",
    rolesPresent,
    missingRoles,
    issues,
    independentAcrossAllDomains: issues.length === 0,
  };
}

export interface WatchdogHeartbeat {
  serverId: string;
  guardId: string;
  instanceId: string;
  role: WatchdogRole;
  sequence: number;
  observedAt: string;
  health: WatchdogHealth;
  /** Set only by an authenticated transport adapter after identity verification. */
  authenticated: boolean;
}

export interface EvaluateWatchdogPairOptions {
  topology: ServerWatchdogTopology;
  ownerMode: WatchdogOwnerMode;
  now: string;
  heartbeatTtlMs: number;
  heartbeats: WatchdogHeartbeat[];
  /** Durable receiver-side sequence watermarks; never trust values from a heartbeat payload. */
  lastAcceptedSequenceByGuard?: Record<string, number>;
}

export interface WatchdogPairEvaluation {
  serverId: string;
  ownerMode: WatchdogOwnerMode;
  status: "scheduled_rest" | "stopped" | "topology_degraded" | "healthy" | "degraded" | "failure_suspected" | "unknown";
  recoveryAuthorization: "none";
  topology: WatchdogTopologyAssessment;
  acceptedSequences: Record<string, number>;
  missingGuards: string[];
  staleGuards: string[];
  untrustedGuards: string[];
  replayedGuards: string[];
  unhealthyGuards: string[];
  unknownGuards: string[];
}

/**
 * Pure, fail-closed pair evaluation. It never restarts a process. Heartbeat
 * expiry or two negative reports can only produce an observation; a separate
 * trusted host adapter and owner policy gate must authorize any recovery.
 */
export function evaluateWatchdogPair(options: EvaluateWatchdogPairOptions): WatchdogPairEvaluation {
  if (!options || typeof options !== "object") throw new TypeError("options are required.");
  assertCanonicalUtc(options.now, "now");
  if (options.ownerMode !== "running" && options.ownerMode !== "scheduled_rest" && options.ownerMode !== "stopped") {
    throw new TypeError("ownerMode is invalid.");
  }
  if (!Number.isInteger(options.heartbeatTtlMs) || options.heartbeatTtlMs < 1_000
    || options.heartbeatTtlMs > 86_400_000) {
    throw new RangeError("heartbeatTtlMs must be between 1000 and 86400000.");
  }
  if (!Array.isArray(options.heartbeats) || options.heartbeats.length > 200) {
    throw new RangeError("heartbeats must be an array containing at most 200 entries.");
  }

  const topology = assessServerWatchdogTopology(options.topology);
  const base = {
    serverId: topology.serverId,
    ownerMode: options.ownerMode,
    recoveryAuthorization: "none" as const,
    topology,
    acceptedSequences: {} as Record<string, number>,
    missingGuards: [] as string[],
    staleGuards: [] as string[],
    untrustedGuards: [] as string[],
    replayedGuards: [] as string[],
    unhealthyGuards: [] as string[],
    unknownGuards: [] as string[],
  };

  if (options.ownerMode === "scheduled_rest") return { ...base, status: "scheduled_rest" };
  if (options.ownerMode === "stopped") return { ...base, status: "stopped" };
  if (topology.status !== "ready") return { ...base, status: "topology_degraded" };

  const watermark = options.lastAcceptedSequenceByGuard ?? {};
  const roleResults: WatchdogHealth[] = [];
  for (const registration of options.topology.guards.filter((guard) => guard.enabled)) {
    const matching = options.heartbeats.filter((heartbeat) => heartbeat.guardId === registration.guardId);
    if (matching.length !== 1) {
      base.missingGuards.push(registration.guardId);
      roleResults.push("unknown");
      continue;
    }
    const heartbeat = matching[0];
    if (heartbeat.serverId !== registration.serverId || heartbeat.instanceId !== registration.instanceId
      || heartbeat.role !== registration.role || typeof heartbeat.authenticated !== "boolean"
      || typeof heartbeat.sequence !== "number" || !Number.isSafeInteger(heartbeat.sequence) || heartbeat.sequence < 1
      || (heartbeat.health !== "healthy" && heartbeat.health !== "unhealthy" && heartbeat.health !== "unknown")) {
      base.untrustedGuards.push(registration.guardId);
      roleResults.push("unknown");
      continue;
    }
    if (heartbeat.authenticated !== true) {
      base.untrustedGuards.push(registration.guardId);
      roleResults.push("unknown");
      continue;
    }
    const previousSequence = watermark[registration.guardId] ?? 0;
    if (!Number.isSafeInteger(previousSequence) || previousSequence < 0) {
      throw new TypeError("Sequence watermarks must be non-negative safe integers.");
    }
    if (heartbeat.sequence <= previousSequence) {
      base.replayedGuards.push(registration.guardId);
      roleResults.push("unknown");
      continue;
    }
    assertCanonicalUtc(heartbeat.observedAt, "heartbeat.observedAt");
    const ageMs = Date.parse(options.now) - Date.parse(heartbeat.observedAt);
    if (ageMs < 0 || ageMs > options.heartbeatTtlMs) {
      base.staleGuards.push(registration.guardId);
      roleResults.push("unknown");
      continue;
    }
    base.acceptedSequences[registration.guardId] = heartbeat.sequence;
    if (heartbeat.health === "unhealthy") base.unhealthyGuards.push(registration.guardId);
    if (heartbeat.health === "unknown") base.unknownGuards.push(registration.guardId);
    roleResults.push(heartbeat.health);
  }

  const bothHealthy = roleResults.length === 2 && roleResults.every((health) => health === "healthy");
  const bothUnhealthy = roleResults.length === 2 && roleResults.every((health) => health === "unhealthy");
  const anyUnhealthy = roleResults.some((health) => health === "unhealthy");
  const anyUnknown = roleResults.length !== 2 || roleResults.some((health) => health === "unknown");
  const status = bothHealthy ? "healthy"
    : bothUnhealthy ? "failure_suspected"
      : anyUnknown ? "unknown"
        : anyUnhealthy ? "degraded" : "unknown";
  return { ...base, status };
}
