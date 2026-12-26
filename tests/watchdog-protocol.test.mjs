import test from "node:test";
import assert from "node:assert/strict";
import {
  assessServerWatchdogTopology,
  evaluateWatchdogPair,
} from "../src/scheduler/watchdog-protocol.ts";

const domain = (prefix) => ({
  processId: prefix + "-process",
  hostId: prefix + "-host",
  credentialDomainId: prefix + "-credentials",
  networkPathId: prefix + "-network",
  powerDomainId: prefix + "-power",
});
const topology = () => ({
  serverId: "server-a",
  managerFailureDomain: domain("manager"),
  guards: [
    { serverId: "server-a", guardId: "model-guard-a", instanceId: "model-instance-1",
      role: "model_guard", enabled: true, failureDomain: domain("model") },
    { serverId: "server-a", guardId: "robot-guard-a", instanceId: "robot-instance-1",
      role: "robot_service_guard", enabled: true, failureDomain: domain("robot") },
  ],
});
const now = "2026-12-26T20:00:10.000Z";
const heartbeat = (guard, health = "healthy", sequence = 1, observedAt = now) => ({
  serverId: "server-a", guardId: guard.guardId, instanceId: guard.instanceId,
  role: guard.role, sequence, observedAt, health, authenticated: true,
});

test("a fully isolated model and robot guard pair is ready for each server", () => {
  const result = assessServerWatchdogTopology(topology());
  assert.equal(result.status, "ready");
  assert.deepEqual(result.rolesPresent, ["model_guard", "robot_service_guard"]);
  assert.deepEqual(result.missingRoles, []);
  assert.equal(result.independentAcrossAllDomains, true);
});

test("missing either per-server guard role is incomplete, never ready", () => {
  const config = topology();
  config.guards = config.guards.slice(0, 1);
  const result = assessServerWatchdogTopology(config);
  assert.equal(result.status, "incomplete");
  assert.deepEqual(result.missingRoles, ["robot_service_guard"]);
  assert.ok(result.issues.some((issue) => issue.code === "missing_robot_service_guard"));
});

test("shared host, process, credentials, network or power is reported as a degraded failure boundary", () => {
  for (const field of ["processId", "hostId", "credentialDomainId", "networkPathId", "powerDomainId"]) {
    const config = topology();
    config.guards[0].failureDomain[field] = config.managerFailureDomain[field];
    const result = assessServerWatchdogTopology(config);
    assert.equal(result.status, "degraded", field);
    assert.ok(result.issues.some((issue) => issue.identities.includes("manager")), field);
    assert.equal(result.independentAcrossAllDomains, false, field);
  }
});

test("duplicate guard identities, instances and roles are invalid", () => {
  const config = topology();
  config.guards[1].guardId = config.guards[0].guardId;
  config.guards[1].instanceId = config.guards[0].instanceId;
  config.guards[1].role = config.guards[0].role;
  const result = assessServerWatchdogTopology(config);
  assert.equal(result.status, "invalid");
  assert.ok(result.issues.some((issue) => issue.code === "duplicate_guard_id"));
  assert.ok(result.issues.some((issue) => issue.code === "duplicate_instance_id"));
  assert.ok(result.issues.some((issue) => issue.code === "duplicate_role"));
});

test("healthy pair requires two fresh, authenticated, identity-matched heartbeats", () => {
  const config = topology();
  const result = evaluateWatchdogPair({
    topology: config, ownerMode: "running", now, heartbeatTtlMs: 30_000,
    heartbeats: config.guards.map((guard) => heartbeat(guard)),
  });
  assert.equal(result.status, "healthy");
  assert.equal(result.recoveryAuthorization, "none");
  assert.deepEqual(result.acceptedSequences, {
    "model-guard-a": 1, "robot-guard-a": 1,
  });
});

test("two independent unhealthy observations only suspect failure; they never authorize restart", () => {
  const config = topology();
  const result = evaluateWatchdogPair({
    topology: config, ownerMode: "running", now, heartbeatTtlMs: 30_000,
    heartbeats: config.guards.map((guard) => heartbeat(guard, "unhealthy")),
  });
  assert.equal(result.status, "failure_suspected");
  assert.equal(result.recoveryAuthorization, "none");
  assert.equal(result.unhealthyGuards.length, 2);
});

test("one unhealthy guard degrades pair but does not declare manager failure", () => {
  const config = topology();
  const result = evaluateWatchdogPair({
    topology: config, ownerMode: "running", now, heartbeatTtlMs: 30_000,
    heartbeats: [heartbeat(config.guards[0], "unhealthy"), heartbeat(config.guards[1])],
  });
  assert.equal(result.status, "degraded");
  assert.equal(result.recoveryAuthorization, "none");
});

test("missing, stale, future and unauthenticated heartbeats fail closed", () => {
  const config = topology();
  const missing = evaluateWatchdogPair({
    topology: config, ownerMode: "running", now, heartbeatTtlMs: 30_000,
    heartbeats: [heartbeat(config.guards[0])],
  });
  assert.equal(missing.status, "unknown");
  assert.deepEqual(missing.missingGuards, ["robot-guard-a"]);

  const stale = evaluateWatchdogPair({
    topology: config, ownerMode: "running", now, heartbeatTtlMs: 30_000,
    heartbeats: config.guards.map((guard) => heartbeat(guard, "healthy", 1, "2026-12-26T19:00:00.000Z")),
  });
  assert.equal(stale.status, "unknown");
  assert.equal(stale.staleGuards.length, 2);

  const future = evaluateWatchdogPair({
    topology: config, ownerMode: "running", now, heartbeatTtlMs: 30_000,
    heartbeats: config.guards.map((guard) => heartbeat(guard, "healthy", 1, "2026-12-26T20:01:00.000Z")),
  });
  assert.equal(future.status, "unknown");
  assert.equal(future.staleGuards.length, 2);

  const unauthenticated = evaluateWatchdogPair({
    topology: config, ownerMode: "running", now, heartbeatTtlMs: 30_000,
    heartbeats: config.guards.map((guard) => ({ ...heartbeat(guard), authenticated: false })),
  });
  assert.equal(unauthenticated.status, "unknown");
  assert.equal(unauthenticated.untrustedGuards.length, 2);
});

test("replayed or out-of-order heartbeat sequence is rejected using receiver watermark", () => {
  const config = topology();
  const result = evaluateWatchdogPair({
    topology: config, ownerMode: "running", now, heartbeatTtlMs: 30_000,
    heartbeats: config.guards.map((guard) => heartbeat(guard, "healthy", 8)),
    lastAcceptedSequenceByGuard: { "model-guard-a": 8, "robot-guard-a": 7 },
  });
  assert.equal(result.status, "unknown");
  assert.deepEqual(result.replayedGuards, ["model-guard-a"]);
  assert.deepEqual(result.acceptedSequences, { "robot-guard-a": 8 });
});

test("owner scheduled rest and stopped state suppress evaluation and recovery", () => {
  const config = topology();
  const rest = evaluateWatchdogPair({
    topology: config, ownerMode: "scheduled_rest", now, heartbeatTtlMs: 30_000, heartbeats: [],
  });
  assert.equal(rest.status, "scheduled_rest");
  assert.equal(rest.recoveryAuthorization, "none");
  const stopped = evaluateWatchdogPair({
    topology: config, ownerMode: "stopped", now, heartbeatTtlMs: 30_000, heartbeats: [],
  });
  assert.equal(stopped.status, "stopped");
  assert.equal(stopped.recoveryAuthorization, "none");
});

test("non-ready topology blocks healthy or failure conclusions", () => {
  const config = topology();
  config.guards[1].failureDomain.hostId = config.guards[0].failureDomain.hostId;
  const result = evaluateWatchdogPair({
    topology: config, ownerMode: "running", now, heartbeatTtlMs: 30_000,
    heartbeats: config.guards.map((guard) => heartbeat(guard)),
  });
  assert.equal(result.status, "topology_degraded");
  assert.equal(result.recoveryAuthorization, "none");
});

test("invalid timestamps, owner mode, lease and topology are rejected", () => {
  const config = topology();
  const base = {
    topology: config, ownerMode: "running", now, heartbeatTtlMs: 30_000,
    heartbeats: config.guards.map((guard) => heartbeat(guard)),
  };
  assert.throws(() => evaluateWatchdogPair({ ...base, now: "tomorrow" }), TypeError);
  assert.throws(() => evaluateWatchdogPair({ ...base, ownerMode: "sleep" }), TypeError);
  assert.throws(() => evaluateWatchdogPair({ ...base, heartbeatTtlMs: 0 }), RangeError);
  assert.equal(assessServerWatchdogTopology({ ...config, guards: [] }).status, "incomplete");
});
