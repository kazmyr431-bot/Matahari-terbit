import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signWatchdogHeartbeat } from "../src/scheduler/watchdog-authentication.ts";
import { WatchdogHeartbeatReceiver } from "../src/scheduler/watchdog-heartbeat-receiver.ts";
import { SqliteWatchdogRegistryStore } from "../src/storage/watchdog-registry-store.ts";

const now = "2026-12-26T20:00:10.000Z";
const heartbeat = {
  serverId: "server-a", guardId: "model-guard-a", instanceId: "model-instance-1",
  role: "model_guard", sequence: 1, observedAt: now, health: "healthy",
};
const pair = generateKeyPairSync("ed25519");
const envelope = (sequence = 1, overrides = {}) => signWatchdogHeartbeat({
  heartbeat: { ...heartbeat, sequence }, keyId: "model-key-v1",
  privateKey: pair.privateKey, now, ...overrides,
});
const domain = (prefix) => ({
  processId: prefix + "-process", hostId: prefix + "-host",
  credentialDomainId: prefix + "-credentials", networkPathId: prefix + "-network",
  powerDomainId: prefix + "-power",
});
const topology = {
  serverId: "server-a", managerFailureDomain: domain("manager"),
  guards: [
    { serverId: "server-a", guardId: "model-guard-a", instanceId: "model-instance-1",
      role: "model_guard", enabled: true, failureDomain: domain("model") },
    { serverId: "server-a", guardId: "robot-guard-a", instanceId: "robot-instance-1",
      role: "robot_service_guard", enabled: true, failureDomain: domain("robot") },
  ],
};

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "toloou-watchdog-receiver-"));
  const store = new SqliteWatchdogRegistryStore(join(dir, "registry.sqlite"));
  await store.saveTopology({ topology, updatedAt: now, expectedRevision: 0 });
  t.after(async () => { store.close(); await rm(dir, { recursive: true, force: true }); });
  const receiver = new WatchdogHeartbeatReceiver({
    registry: store, resolvePublicKey: () => pair.publicKey, now: () => now,
  });
  return { store, receiver };
}

test("verifies signature before deriving authenticated=true and storing heartbeat", async (t) => {
  const { store, receiver } = await setup(t);
  const result = await receiver.receive(envelope());
  assert.equal(result.accepted, true);
  if (result.accepted) {
    assert.equal(result.guardId, heartbeat.guardId);
    assert.equal(result.sequence, 1);
    assert.equal(result.keyId, "model-key-v1");
    assert.equal(result.acceptedAt, now);
  }
  const rows = await store.listHeartbeats("server-a");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].heartbeat.authenticated, true);
});

test("rejects a captured envelope on replay using durable sequence watermark", async (t) => {
  const { store, receiver } = await setup(t);
  assert.equal((await receiver.receive(envelope())).accepted, true);
  assert.deepEqual(await receiver.receive(envelope()), {
    accepted: false, stage: "registry", reason: "rejected",
  });
  assert.deepEqual(await store.getSequenceWatermarks("server-a"), { "model-guard-a": 1 });
});

test("rejects bad signature and revoked/unknown key before registry access", async (t) => {
  const { store } = await setup(t);
  const noKeyReceiver = new WatchdogHeartbeatReceiver({
    registry: store, resolvePublicKey: () => null, now: () => now,
  });
  assert.deepEqual(await noKeyReceiver.receive(envelope()), {
    accepted: false, stage: "authentication", reason: "unknown_or_revoked_key",
  });
  const bad = envelope();
  const tampered = { ...bad, heartbeat: { ...bad.heartbeat, health: "unhealthy" } };
  const badResult = await new WatchdogHeartbeatReceiver({
    registry: store, resolvePublicKey: () => pair.publicKey, now: () => now,
  }).receive(tampered);
  assert.deepEqual(badResult, { accepted: false, stage: "authentication", reason: "invalid_signature" });
  assert.deepEqual(await store.getSequenceWatermarks("server-a"), {});
});

test("rejects signed heartbeat for an unregistered guard incarnation", async (t) => {
  const { store } = await setup(t);
  const otherPair = generateKeyPairSync("ed25519");
  const foreign = signWatchdogHeartbeat({
    heartbeat: { ...heartbeat, guardId: "rogue-guard" },
    keyId: "rogue-key", privateKey: otherPair.privateKey, now,
  });
  const receiver = new WatchdogHeartbeatReceiver({
    registry: store, resolvePublicKey: () => otherPair.publicKey, now: () => now,
  });
  assert.deepEqual(await receiver.receive(foreign), {
    accepted: false, stage: "registry", reason: "rejected",
  });
  assert.deepEqual(await store.getSequenceWatermarks("server-a"), {});
});

test("rejects expired envelope and stale heartbeat without persisting state", async (t) => {
  const { store } = await setup(t);
  const receiver = new WatchdogHeartbeatReceiver({
    registry: store, resolvePublicKey: () => pair.publicKey,
    now: () => "2026-12-26T20:00:50.000Z",
  });
  assert.deepEqual(await receiver.receive(envelope()), {
    accepted: false, stage: "authentication", reason: "expired",
  });
  assert.deepEqual(await store.getSequenceWatermarks("server-a"), {});
});

test("fails closed when registry is unavailable and does not expose internal error", async () => {
  const receiver = new WatchdogHeartbeatReceiver({
    registry: { acceptHeartbeat: async () => { throw new Error("private database path leaked"); } },
    resolvePublicKey: () => pair.publicKey, now: () => now,
  });
  assert.deepEqual(await receiver.receive(envelope()), {
    accepted: false, stage: "registry", reason: "rejected",
  });
});

test("validates receiver policy bounds and required dependencies", async (t) => {
  const { store } = await setup(t);
  assert.throws(() => new WatchdogHeartbeatReceiver({
    registry: store, resolvePublicKey: () => pair.publicKey, maxHeartbeatAgeMs: 0,
  }), RangeError);
  assert.throws(() => new WatchdogHeartbeatReceiver({
    registry: store, resolvePublicKey: () => pair.publicKey, clockSkewMs: -1,
  }), RangeError);
});
