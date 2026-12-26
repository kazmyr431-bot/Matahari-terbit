import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSync } from "node:crypto";
import { signWatchdogHeartbeat } from "../src/scheduler/watchdog-authentication.ts";
import { WatchdogHeartbeatReceiver } from "../src/scheduler/watchdog-heartbeat-receiver.ts";
import { SqliteWatchdogRegistryStore } from "../src/storage/watchdog-registry-store.ts";

const now = "2026-12-26T20:00:10.000Z";
const domain = (prefix) => ({
  processId: prefix + "-process", hostId: prefix + "-host",
  credentialDomainId: prefix + "-credentials", networkPathId: prefix + "-network",
  powerDomainId: prefix + "-power",
});
const topology = {
  serverId: "server-a", managerFailureDomain: domain("manager"),
  guards: [{
    serverId: "server-a", guardId: "model-guard-a", instanceId: "model-instance-1",
    role: "model_guard", enabled: true, failureDomain: domain("model"),
  }],
};
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "toloou-watchdog-audit-"));
  const path = join(dir, "registry.sqlite");
  const store = new SqliteWatchdogRegistryStore(path);
  await store.saveTopology({ topology, updatedAt: now, expectedRevision: 0 });
  t.after(async () => { store.close(); await rm(dir, { recursive: true, force: true }); });
  return { dir, path, store };
}

test("verified heartbeat and audit event commit together; audit omits raw nonce", async (t) => {
  const { store } = await setup(t);
  const pair = generateKeyPairSync("ed25519");
  const nonce = "0123456789abcdef0123456789abcdef";
  const signed = signWatchdogHeartbeat({
    heartbeat: {
      serverId: "server-a", guardId: "model-guard-a", instanceId: "model-instance-1",
      role: "model_guard", sequence: 1, observedAt: now, health: "healthy",
    },
    keyId: "model-key-v1", privateKey: pair.privateKey, now,
  });
  const receiver = new WatchdogHeartbeatReceiver({
    registry: store, resolvePublicKey: () => pair.publicKey, now: () => now,
  });
  const result = await receiver.receive(signed);
  assert.equal(result.accepted, true);
  const events = await store.listSecurityAuditEvents({ serverId: "server-a" });
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, "watchdog.heartbeat.accepted");
  assert.equal(events[0].outcome, "accepted");
  assert.equal(events[0].sequence, 1);
  assert.equal(events[0].keyId, "model-key-v1");
  assert.equal(events[0].nonceSha256.length, 64);
  assert.notEqual(events[0].nonceSha256, signed.nonce);
  assert.equal((await store.listHeartbeats("server-a"))[0].heartbeat.sequence, 1);
});

test("audit insert failure rolls back the heartbeat update and sequence watermark", async (t) => {
  const { store } = await setup(t);
  const base = {
    serverId: "server-a", guardId: "model-guard-a", instanceId: "model-instance-1",
    role: "model_guard", observedAt: now, health: "healthy", authenticated: true,
  };
  const audit = { eventId: "fixed-audit-event", keyId: "model-key-v1", nonce: "0123456789abcdef" };
  await store.acceptHeartbeat({
    heartbeat: { ...base, sequence: 1 }, receivedAt: now, maxAgeMs: 30_000, audit,
  });
  await assert.rejects(store.acceptHeartbeat({
    heartbeat: { ...base, sequence: 2 }, receivedAt: now, maxAgeMs: 30_000, audit,
  }));
  assert.deepEqual(await store.getSequenceWatermarks("server-a"), { "model-guard-a": 1 });
  const events = await store.listSecurityAuditEvents({ serverId: "server-a" });
  assert.equal(events.length, 1);
  assert.equal(events[0].sequence, 1);
});

test("schema migration creates version two audit table without losing topology", async (t) => {
  const { path, store } = await setup(t);
  assert.equal((await store.getTopology("server-a"))?.revision, 1);
  store.close();
  const db = new Database(path);
  try {
    const version = db.prepare("SELECT schema_version FROM watchdog_registry_meta WHERE singleton_id = 1").get();
    assert.equal(version.schema_version, 2);
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'watchdog_security_audit_events'").get();
    assert.ok(table);
    assert.equal(db.prepare("SELECT count(*) AS count FROM watchdog_server_topologies").get().count, 1);
  } finally {
    db.close();
  }
});
