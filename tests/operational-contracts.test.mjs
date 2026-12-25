import test from "node:test";
import assert from "node:assert/strict";
import {
  createHealthObservation,\n  createOperationalAuditEvent,
  evaluateOperationalPolicy,
  OPERATIONAL_CONTRACT_VERSION,
  transitionOperationalState,
} from "../src/operations/operational-contracts.ts";

const now = "2026-12-26T02:00:00.000Z";
const baseState = {
  schemaVersion: OPERATIONAL_CONTRACT_VERSION,
  subjectType: "service",
  subjectId: "primary-brain",
  state: "active",
  changedAt: now,
  actor: { kind: "system", id: "bootstrap" },
  reason: "initialized",
  correlationId: "corr-1",
  policyVersion: "owner-control-v1",
};

test("accepts legal operational transitions and requires owner for timed rest", () => {
  const resting = transitionOperationalState({
    current: baseState, nextState: "scheduled_rest",
    actor: { kind: "owner", id: "owner-1" }, reason: "owner requested rest",
    changedAt: now, restUntil: "2026-12-26T04:00:00.000Z",
    correlationId: "corr-2", policyVersion: "owner-control-v1",
  });
  assert.equal(resting.state, "scheduled_rest");
  assert.equal(resting.restUntil, "2026-12-26T04:00:00.000Z");
  assert.throws(() => transitionOperationalState({
    current: baseState, nextState: "scheduled_rest",
    actor: { kind: "brain", id: "brain-1" }, reason: "sleep",
    changedAt: now, restUntil: "2026-12-26T04:00:00.000Z",
    correlationId: "corr-2", policyVersion: "owner-control-v1",
  }), /Only the owner/);
});

test("timed rest cannot be ended by guards, models, workers or repairers", () => {
  const resting = {
    ...baseState, state: "scheduled_rest",
    restUntil: "2026-12-26T04:00:00.000Z",
  };
  for (const kind of ["owner", "brain", "model_guard", "robot_guard", "repairer", "worker"]) {
    assert.throws(() => transitionOperationalState({
      current: resting, nextState: "active", actor: { kind, id: "actor-1" },
      reason: "attempted wake", changedAt: "2026-12-26T04:00:01.000Z",
      correlationId: "corr-3", policyVersion: "owner-control-v1",
    }), /Wake Controller/);
  }
  assert.throws(() => transitionOperationalState({
    current: resting, nextState: "active",
    actor: { kind: "wake_controller", id: "wake-1" },
    reason: "early wake", changedAt: "2026-12-26T03:59:59.000Z",
    correlationId: "corr-3", policyVersion: "owner-control-v1",
  }), /at or after restUntil/);
  const awake = transitionOperationalState({
    current: resting, nextState: "active",
    actor: { kind: "wake_controller", id: "wake-1" },
    reason: "scheduled wake", changedAt: "2026-12-26T04:00:00.000Z",
    correlationId: "corr-3", policyVersion: "owner-control-v1",
  });
  assert.equal(awake.state, "active");
  assert.equal(awake.restUntil, undefined);
});

test("rejects illegal state transitions and malformed versioned snapshots", () => {
  assert.throws(() => transitionOperationalState({
    current: baseState, nextState: "recovering",
    actor: { kind: "system", id: "system" }, reason: "invalid jump",
    changedAt: now, correlationId: "corr-2", policyVersion: "owner-control-v1",
  }), /transition is invalid/);
  assert.throws(() => transitionOperationalState({
    current: { ...baseState, schemaVersion: 99 }, nextState: "busy",
    actor: { kind: "system", id: "system" }, reason: "invalid schema",
    changedAt: now, correlationId: "corr-2", policyVersion: "owner-control-v1",
  }), /transition is invalid/);
});

test("validates health observations and preserves unknown as a distinct state", () => {
  const observation = createHealthObservation({
    schemaVersion: 1, observationId: "health-1", subjectType: "service",
    subjectId: "primary-brain", status: "unknown", observedAt: now,
    observer: { kind: "robot_guard", id: "guard-1" },
    checkName: "provider-quota", correlationId: "corr-health",
  });
  assert.equal(observation.status, "unknown");
  assert.throws(() => createHealthObservation({
    ...observation, status: "healthy", latencyMs: -1,
  }), /Health observation/);
});

test("validates and detaches append-ready audit event data", () => {
  const data = { status: "healthy", details: ["probe-a"] };
  const event = createOperationalAuditEvent({
    schemaVersion: 1, eventId: "event-1", eventType: "health.observed",
    occurredAt: now, actor: { kind: "robot_guard", id: "guard-1" },
    subjectType: "host", subjectId: "host-1", correlationId: "corr-4",
    policyVersion: "owner-control-v1", data,
  });
  data.status = "changed";
  assert.equal(event.data.status, "healthy");
  assert.throws(() => createOperationalAuditEvent({
    schemaVersion: 2, eventId: "bad", eventType: "health.observed",
    occurredAt: now, actor: { kind: "system", id: "system" },
    subjectType: "host", subjectId: "host-1", correlationId: "corr-4",
    policyVersion: "owner-control-v1", data: {},
  }), /schema version/);
});

const request = (overrides = {}) => ({
  schemaVersion: 1, requestId: "request-1",
  actor: { kind: "brain", id: "brain-1" },
  action: "local_operation", resource: "workspace/project-1",
  requiredScope: "workspace:write", grantedScopes: ["workspace:write"],
  privacyTier: "local_only", now, ...overrides,
});

test("policy gate allows only explicitly scoped low-risk actions", () => {
  assert.deepEqual(evaluateOperationalPolicy(request()), {
    schemaVersion: 1, requestId: "request-1", decision: "allow",
    reason: "allowed", decidedAt: now, policyVersion: "owner-control-v1",
  });
  assert.equal(evaluateOperationalPolicy(request({ grantedScopes: [] })).reason, "missing_scope");
});

test("policy gate requires matching owner approval for high-impact actions", () => {
  const highImpact = request({ action: "financial_commitment" });
  assert.equal(evaluateOperationalPolicy(highImpact).reason, "approval_required");
  const approved = evaluateOperationalPolicy({
    ...highImpact,
    ownerApproval: {
      approvalId: "approval-1", approvedRequestId: "request-1",
      approvedBy: "owner", approvedAt: now,
    },
  });
  assert.equal(approved.decision, "allow");
  assert.equal(evaluateOperationalPolicy({
    ...highImpact,
    ownerApproval: {
      approvalId: "approval-1", approvedRequestId: "different-request",
      approvedBy: "owner", approvedAt: now,
    },
  }).reason, "approval_mismatch");
});

test("model cannot alter policy, access secrets or elevate privileges", () => {
  for (const action of ["policy_change", "secret_access", "privileged_access"]) {
    assert.equal(evaluateOperationalPolicy(request({ action })).reason, "approval_required");
  }
  assert.equal(evaluateOperationalPolicy(request({
    actor: { kind: "owner", id: "owner-1" }, action: "policy_change",
    ownerApproval: {
      approvalId: "approval-2", approvedRequestId: "request-1",
      approvedBy: "owner", approvedAt: now,
    },
  })).decision, "allow");
});

test("local-only data cannot be exported or published without a permitted destination", () => {
  assert.equal(evaluateOperationalPolicy(request({
    action: "public_publish",
    ownerApproval: {
      approvalId: "approval-public", approvedRequestId: "request-1",
      approvedBy: "owner", approvedAt: now,
    },
  })).reason, "privacy_boundary");
  assert.equal(evaluateOperationalPolicy(request({
    action: "data_export", destinationTier: "online_eligible",
  })).reason, "privacy_boundary");
});

test("policy gate blocks privacy downgrade and operational actions during timed rest", () => {
  assert.equal(evaluateOperationalPolicy(request({
    destinationTier: "online_eligible",
  })).reason, "privacy_boundary");
  assert.equal(evaluateOperationalPolicy(request({
    scheduledRestUntil: "2026-12-26T04:00:00.000Z",
  })).reason, "scheduled_rest");
  assert.equal(evaluateOperationalPolicy(request({
    action: "wake_guards", actor: { kind: "wake_controller", id: "wake-1" },
    scheduledRestUntil: "2026-12-26T04:00:00.000Z",
  })).decision, "allow");
});
