import type { JsonValue } from "../domain/workflow.ts";

/** Versioned contracts shared by operational control-plane components. */
export const OPERATIONAL_CONTRACT_VERSION = 1 as const;

export type OperationalState =
  | "active" | "busy" | "waiting" | "scheduled_rest"
  | "stopped" | "faulted" | "recovering";

export type OperationalActorKind =
  | "owner" | "brain" | "system" | "model_guard" | "robot_guard"
  | "wake_controller" | "repairer" | "worker";

export interface OperationalActor {
  kind: OperationalActorKind;
  id: string;
}

export interface OperationalStateSnapshot {
  schemaVersion: typeof OPERATIONAL_CONTRACT_VERSION;
  subjectType: "host" | "agent" | "service" | "mission";
  subjectId: string;
  state: OperationalState;
  changedAt: string;
  actor: OperationalActor;
  reason: string;
  correlationId: string;
  policyVersion: string;
  /** Required only for scheduled_rest; absolute UTC timestamp. */
  restUntil?: string;
}

export type OperationalEventType =
  | "state.transitioned" | "health.observed" | "policy.evaluated"
  | "owner.rest.scheduled" | "owner.rest.completed" | "recovery.started"
  | "recovery.completed" | "guard.alerted" | "scheduler.reconciliation.settled";

export type HealthStatus = "healthy" | "degraded" | "unhealthy" | "unknown";

export interface HealthObservation {
  schemaVersion: typeof OPERATIONAL_CONTRACT_VERSION;
  observationId: string;
  subjectType: OperationalStateSnapshot["subjectType"];
  subjectId: string;
  status: HealthStatus;
  observedAt: string;
  observer: OperationalActor;
  checkName: string;
  reason?: string;
  latencyMs?: number;
  correlationId: string;
}

export interface OperationalAuditEvent {
  schemaVersion: typeof OPERATIONAL_CONTRACT_VERSION;
  eventId: string;
  eventType: OperationalEventType;
  occurredAt: string;
  actor: OperationalActor;
  subjectType: OperationalStateSnapshot["subjectType"];
  subjectId: string;
  correlationId: string;
  policyVersion: string;
  /** Sanitized, JSON-only event facts; never place secrets here. */
  data: JsonValue;
}

export type PolicyActionClass =
  | "read" | "local_operation" | "external_message" | "public_publish"
  | "financial_commitment" | "legal_commitment" | "privileged_access"
  | "policy_change" | "secret_access" | "data_export" | "data_deletion"
  | "wake_guards";

export type PrivacyTier = "local_only" | "sanitized_advisory" | "online_eligible";

export interface PolicyActionRequest {
  schemaVersion: typeof OPERATIONAL_CONTRACT_VERSION;
  requestId: string;
  actor: OperationalActor;
  action: PolicyActionClass;
  resource: string;
  requiredScope: string;
  grantedScopes: string[];
  privacyTier: PrivacyTier;
  destinationTier?: PrivacyTier;
  ownerApproval?: {
    approvalId: string;
    approvedRequestId: string;
    approvedBy: string;
    approvedAt: string;
  };
  scheduledRestUntil?: string;
  now: string;
}

export type PolicyDecisionReason =
  | "allowed" | "missing_scope" | "approval_required"
  | "approval_mismatch" | "privacy_boundary" | "scheduled_rest"
  | "invalid_request";

export interface PolicyDecision {
  schemaVersion: typeof OPERATIONAL_CONTRACT_VERSION;
  requestId: string;
  decision: "allow" | "deny";
  reason: PolicyDecisionReason;
  decidedAt: string;
  policyVersion: string;
}

const POLICY_VERSION = "owner-control-v1";
const APPROVAL_REQUIRED = new Set<PolicyActionClass>([
  "public_publish", "financial_commitment", "legal_commitment",
  "privileged_access", "policy_change", "secret_access",
  "data_export", "data_deletion",
]);
const NEVER_MODEL_CONTROLLED = new Set<PolicyActionClass>([
  "policy_change", "secret_access", "privileged_access",
]);

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validIso(value: unknown): value is string {
  if (typeof value !== "string" || !value.endsWith("Z")) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function assertActor(actor: OperationalActor): void {
  if (!actor || !nonEmpty(actor.id)
    || !["owner", "brain", "system", "model_guard", "robot_guard",
      "wake_controller", "repairer", "worker"].includes(actor.kind)) {
    throw new TypeError("Operational actor is invalid.");
  }
}

/** Validate a timestamped health observation; unknown is distinct from healthy. */
export function createHealthObservation(observation: HealthObservation): HealthObservation {
  if (!observation || observation.schemaVersion !== OPERATIONAL_CONTRACT_VERSION
    || !nonEmpty(observation.observationId) || !nonEmpty(observation.subjectId)
    || !nonEmpty(observation.checkName) || !nonEmpty(observation.correlationId)
    || !validIso(observation.observedAt)
    || !["host", "agent", "service", "mission"].includes(observation.subjectType)
    || !["healthy", "degraded", "unhealthy", "unknown"].includes(observation.status)
    || (observation.latencyMs !== undefined
      && (!Number.isFinite(observation.latencyMs) || observation.latencyMs < 0))) {
    throw new TypeError("Health observation does not match schema version 1.");
  }
  assertActor(observation.observer);
  return { ...observation, observer: { ...observation.observer } };
}

/** Validate and normalize a version-1 audit event before it enters an event store. */
export function createOperationalAuditEvent(
  event: OperationalAuditEvent,
): OperationalAuditEvent {
  if (!event || event.schemaVersion !== OPERATIONAL_CONTRACT_VERSION
    || !nonEmpty(event.eventId) || !validIso(event.occurredAt)
    || !nonEmpty(event.subjectId) || !nonEmpty(event.correlationId)
    || !nonEmpty(event.policyVersion)
    || !["host", "agent", "service", "mission"].includes(event.subjectType)
    || !["state.transitioned", "health.observed", "policy.evaluated",
      "owner.rest.scheduled", "owner.rest.completed", "recovery.started",
      "recovery.completed", "guard.alerted", "scheduler.reconciliation.settled"].includes(event.eventType)) {
    throw new TypeError("Operational audit event does not match schema version 1.");
  }
  assertActor(event.actor);
  // Ensure data is JSON-serializable and detached from caller mutation.
  const serialized = JSON.stringify(event.data);
  if (typeof serialized !== "string") throw new TypeError("Audit event data must be JSON serializable.");
  return { ...event, actor: { ...event.actor }, data: JSON.parse(serialized) as JsonValue };
}

const TRANSITIONS: Record<OperationalState, ReadonlySet<OperationalState>> = {
  active: new Set(["busy", "waiting", "scheduled_rest", "stopped", "faulted"]),
  busy: new Set(["active", "waiting", "scheduled_rest", "stopped", "faulted"]),
  waiting: new Set(["active", "busy", "scheduled_rest", "stopped", "faulted"]),
  scheduled_rest: new Set(["active", "stopped"]),
  stopped: new Set(["active"]),
  faulted: new Set(["recovering", "stopped"]),
  recovering: new Set(["active", "waiting", "faulted", "stopped"]),
};

export interface TransitionOperationalStateOptions {
  current: OperationalStateSnapshot;
  nextState: OperationalState;
  actor: OperationalActor;
  reason: string;
  changedAt: string;
  correlationId: string;
  policyVersion: string;
  restUntil?: string;
}

/**
 * Enforces legal state transitions and the timed-rest boundary.
 * During scheduled_rest, only the Wake Controller can transition to active,
 * and only at/after the persisted restUntil timestamp.
 */
export function transitionOperationalState(
  options: TransitionOperationalStateOptions,
): OperationalStateSnapshot {
  const { current, nextState, actor, changedAt } = options;
  assertActor(actor);
  if (current.schemaVersion !== OPERATIONAL_CONTRACT_VERSION
    || !validIso(current.changedAt) || !nonEmpty(current.subjectId)
    || !nonEmpty(current.correlationId) || !nonEmpty(current.policyVersion)
    || !validIso(changedAt) || !nonEmpty(options.reason)
    || !nonEmpty(options.correlationId) || !nonEmpty(options.policyVersion)
    || !TRANSITIONS[current.state]?.has(nextState)) {
    throw new TypeError("Operational state transition is invalid.");
  }

  if (current.state === "scheduled_rest") {
    if (nextState !== "active" || actor.kind !== "wake_controller"
      || !current.restUntil || !validIso(current.restUntil)
      || Date.parse(changedAt) < Date.parse(current.restUntil)) {
      throw new Error("Scheduled rest can end only through the Wake Controller at or after restUntil.");
    }
  }

  if (nextState === "scheduled_rest") {
    if (actor.kind !== "owner" || !options.restUntil || !validIso(options.restUntil)
      || Date.parse(options.restUntil) <= Date.parse(changedAt)) {
      throw new Error("Only the owner may schedule a future timed rest.");
    }
  } else if (options.restUntil !== undefined) {
    throw new TypeError("restUntil is valid only for scheduled_rest.");
  }

  return {
    schemaVersion: OPERATIONAL_CONTRACT_VERSION,
    subjectType: current.subjectType,
    subjectId: current.subjectId,
    state: nextState,
    changedAt,
    actor: { ...actor },
    reason: options.reason,
    correlationId: options.correlationId,
    policyVersion: options.policyVersion,
    ...(nextState === "scheduled_rest" ? { restUntil: options.restUntil } : {}),
  };
}

/**
 * Deterministic deny-by-default policy gate. It is deliberately independent
 * from model output; a model can request an action but cannot grant authority.
 */
export function evaluateOperationalPolicy(request: PolicyActionRequest): PolicyDecision {
  const decision = (allowed: boolean, reason: PolicyDecisionReason): PolicyDecision => ({
    schemaVersion: OPERATIONAL_CONTRACT_VERSION,
    requestId: nonEmpty(request?.requestId) ? request.requestId : "invalid",
    decision: allowed ? "allow" : "deny",
    reason,
    decidedAt: validIso(request?.now) ? request.now : new Date(0).toISOString(),
    policyVersion: POLICY_VERSION,
  });

  try {
    if (!request || request.schemaVersion !== OPERATIONAL_CONTRACT_VERSION
      || !nonEmpty(request.requestId) || !nonEmpty(request.resource)
      || !nonEmpty(request.requiredScope) || !Array.isArray(request.grantedScopes)
      || !validIso(request.now) || !["local_only", "sanitized_advisory", "online_eligible"].includes(request.privacyTier)
      || !["read", "local_operation", "external_message", "public_publish",
        "financial_commitment", "legal_commitment", "privileged_access",
        "policy_change", "secret_access", "data_export", "data_deletion",
        "wake_guards"].includes(request.action)) {
      return decision(false, "invalid_request");
    }
    assertActor(request.actor);

    if (request.scheduledRestUntil && validIso(request.scheduledRestUntil)
      && Date.parse(request.now) < Date.parse(request.scheduledRestUntil)
      && !(request.action === "wake_guards" && request.actor.kind === "wake_controller")) {
      return decision(false, "scheduled_rest");
    }
    if (request.destinationTier !== undefined
      && !["local_only", "sanitized_advisory", "online_eligible"].includes(request.destinationTier)) {
      return decision(false, "invalid_request");
    }
    // Local-only information must never cross a process/device boundary.
    if (request.privacyTier === "local_only"
      && (request.destinationTier !== undefined
        ? request.destinationTier !== "local_only"
        : ["external_message", "public_publish", "data_export"].includes(request.action))) {
      return decision(false, "privacy_boundary");
    }
    if (request.destinationTier === "online_eligible"
      && request.privacyTier !== "online_eligible") {
      return decision(false, "privacy_boundary");
    }
    if (!request.grantedScopes.includes(request.requiredScope)) {
      return decision(false, "missing_scope");
    }
    if (NEVER_MODEL_CONTROLLED.has(request.action) && request.actor.kind !== "owner") {
      return decision(false, "approval_required");
    }
    if (APPROVAL_REQUIRED.has(request.action)) {
      const approval = request.ownerApproval;
      if (!approval) return decision(false, "approval_required");
      if (approval.approvedRequestId !== request.requestId
        || !nonEmpty(approval.approvalId) || !nonEmpty(approval.approvedBy)
        || !validIso(approval.approvedAt) || approval.approvedBy !== "owner"
        || Date.parse(approval.approvedAt) > Date.parse(request.now)) {
        return decision(false, "approval_mismatch");
      }
    }
    if (request.action === "wake_guards" && request.actor.kind !== "wake_controller"
      && request.actor.kind !== "owner") {
      return decision(false, "approval_required");
    }
    return decision(true, "allowed");
  } catch {
    return decision(false, "invalid_request");
  }
}
