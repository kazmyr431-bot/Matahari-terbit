import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SqliteWatchdogRegistryStore,
  WatchdogRegistryConflictError,
} from "../src/storage/watchdog-registry-store.ts";

const now = "2026-12-26T20:00:10.000Z";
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
const heartbeat = (guard, sequence = 1, overrides = {}) => ({
  serverId: "server-a", guardId: guard.guardId, instanceId: guard.instanceId,
  role: guard.role, sequence, observedAt: now, health: "healthy", authenticated: true,
  ...overrides,
});
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "toloou-watchdog-registry-"));
  const path = join(dir, "watchdogs.sqlite");
  let store = new SqliteWatchdogRegistryStore(path);
  t.after(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  return {
    path,
    get store() { return store; },
    reopen() { store.close(); store = new SqliteWatchdogRegistryStore(path); return store; },
  };
}

test("persists per-server topology and enforces compare-and-swap revisions", async (t) => {
  const env = await setup(t);
  const first = await env.store.saveTopology({ topology: topology(), updatedAt: now, expectedRevision: 0 });
  assert.equal(first.revision, 1);
  assert.equal(first.topology.serverId, "server-a");
  await assert.rejects(
    env.store.saveTopology({ topology: topology(), updatedAt: now, expectedRevision: 0 }),
    WatchdogRegistryConflictError,
  );
  const second = await env.store.saveTopology({ topology: topology(), updatedAt: now, expectedRevision: 1 });
  assert.equal(second.revision, 2);
  assert.equal((await env.store.getTopology("server-a"))?.revision, 2);
});

test("topology and latest heartbeats survive database reopen", async (t) => {
  const env = await setup(t);
  const config = topology();
  await env.store.saveTopology({ topology: config, updatedAt: now, expectedRevision: 0 });
  await env.store.acceptHeartbeat({ heartbeat: heartbeat(config.guards[0], 4), receivedAt: now, maxAgeMs: 30_000 });
  env.reopen();
  assert.equal((await env.store.getTopology("server-a"))?.revision, 1);
  assert.equal((await env.store.listHeartbeats("server-a"))[0].heartbeat.sequence, 4);
  assert.deepEqual(await env.store.getSequenceWatermarks("server-a"), { "model-guard-a": 4 });
});

test("accepts only an authenticated heartbeat matching an enabled registered incarnation", async (t) => {
  const env = await setup(t);
  const config = topology();
  await env.store.saveTopology({ topology: config, updatedAt: now, expectedRevision: 0 });
  const accepted = await env.store.acceptHeartbeat({
    heartbeat: heartbeat(config.guards[0]), receivedAt: now, maxAgeMs: 30_000,
  });
  assert.equal(accepted.heartbeat.guardId, "model-guard-a");
  assert.equal(accepted.heartbeat.authenticated, true);

  await assert.rejects(env.store.acceptHeartbeat({
    heartbeat: heartbeat(config.guards[1], 1, { authenticated: false }),
    receivedAt: now, maxAgeMs: 30_000,
  }), /Unauthenticated/);
  await assert.rejects(env.store.acceptHeartbeat({
    heartbeat: heartbeat(config.guards[1], 1, { instanceId: "unknown-instance" }),
    receivedAt: now, maxAgeMs: 30_000,
  }), WatchdogRegistryConflictError);
  await assert.rejects(env.store.acceptHeartbeat({
    heartbeat: heartbeat(config.guards[1], 1, { role: "model_guard" }),
    receivedAt: now, maxAgeMs: 30_000,
  }), WatchdogRegistryConflictError);
});

test("rejects replayed and out-of-order sequences atomically", async (t) => {
  const env = await setup(t);
  const config = topology();
  await env.store.saveTopology({ topology: config, updatedAt: now, expectedRevision: 0 });
  await env.store.acceptHeartbeat({ heartbeat: heartbeat(config.guards[0], 7), receivedAt: now, maxAgeMs: 30_000 });
  await assert.rejects(
    env.store.acceptHeartbeat({ heartbeat: heartbeat(config.guards[0], 7), receivedAt: now, maxAgeMs: 30_000 }),
    WatchdogRegistryConflictError,
  );
  await assert.rejects(
    env.store.acceptHeartbeat({ heartbeat: heartbeat(config.guards[0], 6), receivedAt: now, maxAgeMs: 30_000 }),
    WatchdogRegistryConflictError,
  );
  assert.deepEqual(await env.store.getSequenceWatermarks("server-a"), { "model-guard-a": 7 });
});

test("rejects stale and future heartbeats", async (t) => {
  const env = await setup(t);
  const config = topology();
  await env.store.saveTopology({ topology: config, updatedAt: now, expectedRevision: 0 });
  await assert.rejects(env.store.acceptHeartbeat({
    heartbeat: heartbeat(config.guards[0], 1, { observedAt: "2026-12-26T19:00:00.000Z" }),
    receivedAt: now, maxAgeMs: 30_000,
  }), /Stale or future/);
  await assert.rejects(env.store.acceptHeartbeat({
    heartbeat: heartbeat(config.guards[0], 1, { observedAt: "2026-12-26T20:01:00.000Z" }),
    receivedAt: now, maxAgeMs: 30_000,
  }), /Stale or future/);
});

test("topology identity replacement clears only the changed guard's old sequence watermark", async (t) => {
  const env = await setup(t);
  const config = topology();
  await env.store.saveTopology({ topology: config, updatedAt: now, expectedRevision: 0 });
  await env.store.acceptHeartbeat({ heartbeat: heartbeat(config.guards[0], 12), receivedAt: now, maxAgeMs: 30_000 });
  await env.store.acceptHeartbeat({ heartbeat: heartbeat(config.guards[1], 9), receivedAt: now, maxAgeMs: 30_000 });

  const changed = topology();
  changed.guards[0].instanceId = "model-instance-2";
  await env.store.saveTopology({ topology: changed, updatedAt: now, expectedRevision: 1 });
  assert.deepEqual(await env.store.getSequenceWatermarks("server-a"), { "robot-guard-a": 9 });
  await env.store.acceptHeartbeat({ heartbeat: heartbeat(changed.guards[0], 1), receivedAt: now, maxAgeMs: 30_000 });
  assert.deepEqual(await env.store.getSequenceWatermarks("server-a"), {
    "model-guard-a": 1, "robot-guard-a": 9,
  });
});

test("isolates heartbeat state between managed servers", async (t) => {
  const env = await setup(t);
  const first = topology();
  const second = topology();
  second.serverId = "server-b";
  second.guards = second.guards.map((guard) => ({
    ...guard, serverId: "server-b", guardId: guard.guardId.replace("-a", "-b"),
    instanceId: guard.instanceId.replace("-1", "-2"),
  }));
  await env.store.saveTopology({ topology: first, updatedAt: now, expectedRevision: 0 });
  await env.store.saveTopology({ topology: second, updatedAt: now, expectedRevision: 0 });
  await env.store.acceptHeartbeat({ heartbeat: heartbeat(first.guards[0], 3), receivedAt: now, maxAgeMs: 30_000 });
  assert.deepEqual(await env.store.getSequenceWatermarks("server-a"), { "model-guard-a": 3 });
  assert.deepEqual(await env.store.getSequenceWatermarks("server-b"), {});
  assert.equal((await env.store.listTopologies()).length, 2);
});

test("rejects invalid timestamps, invalid revisions, malformed topology and use after close", async (t) => {
  const env = await setup(t);
  await assert.rejects(env.store.saveTopology({
    topology: topology(), updatedAt: "not-a-date", expectedRevision: 0,
  }), TypeError);
  await assert.rejects(env.store.saveTopology({
    topology: topology(), updatedAt: now, expectedRevision: -1,
  }), RangeError);
  const duplicate = topology();
  duplicate.guards[1].role = duplicate.guards[0].role;
  await assert.rejects(env.store.saveTopology({
    topology: duplicate, updatedAt: now, expectedRevision: 0,
  }), TypeError);
  await assert.rejects(env.store.listTopologies(0), RangeError);
  env.store.close();
  await assert.rejects(env.store.getTopology("server-a"), /closed/);
});
