import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { signWatchdogHeartbeat } from "../src/scheduler/watchdog-authentication.ts";
import { WatchdogHeartbeatReceiver } from "../src/scheduler/watchdog-heartbeat-receiver.ts";
import { BoundedWatchdogIngressTelemetry } from "../src/scheduler/watchdog-ingress-telemetry.ts";

const now = "2026-12-26T20:00:10.000Z";
const heartbeat = {
  serverId: "server-a", guardId: "model-guard-a", instanceId: "model-instance-1",
  role: "model_guard", sequence: 1, observedAt: now, health: "healthy",
};

test("bounds telemetry cardinality and per-reason records while counting suppressed events", () => {
  const telemetry = new BoundedWatchdogIngressTelemetry({
    windowMs: 1_000, maxRecordedPerReasonPerWindow: 2, now: () => 0,
  });
  assert.equal(telemetry.record("invalid_signature", 0), true);
  assert.equal(telemetry.record("invalid_signature", 1), true);
  assert.equal(telemetry.record("invalid_signature", 2), false);
  assert.equal(telemetry.record("invalid_signature", 3), false);
  assert.equal(telemetry.record("expired", 3), true);
  const snapshot = telemetry.snapshot();
  assert.deepEqual(snapshot.byReason.invalid_signature, { recorded: 2, suppressed: 2 });
  assert.deepEqual(snapshot.byReason.expired, { recorded: 1, suppressed: 0 });
  assert.equal(Object.keys(snapshot.byReason).length, 9);
  assert.equal(JSON.stringify(snapshot).includes("server-a"), false);
});

test("starts a fresh bounded window without retaining previous-window counts", () => {
  const telemetry = new BoundedWatchdogIngressTelemetry({
    windowMs: 1_000, maxRecordedPerReasonPerWindow: 1, now: () => 0,
  });
  telemetry.record("malformed", 0);
  assert.equal(telemetry.record("malformed", 1_000), true);
  assert.deepEqual(telemetry.snapshot().byReason.malformed, { recorded: 1, suppressed: 0 });
  assert.equal(telemetry.snapshot().windowStartedAtMs, 1_000);
});

test("rejects invalid policy and unknown reason values", () => {
  assert.throws(() => new BoundedWatchdogIngressTelemetry({ windowMs: 999 }), RangeError);
  const telemetry = new BoundedWatchdogIngressTelemetry({ now: () => 0 });
  assert.throws(() => telemetry.record("attacker-controlled" , 0), TypeError);
});

test("receiver reports authentication and registry rejections without changing results", async () => {
  const pair = generateKeyPairSync("ed25519");
  const envelope = signWatchdogHeartbeat({
    heartbeat, keyId: "model-key-v1", privateKey: pair.privateKey, now,
  });
  const observed = [];
  const telemetry = { record: (reason, at) => { observed.push({ reason, at }); return true; } };

  const authRejected = new WatchdogHeartbeatReceiver({
    registry: { acceptHeartbeat: async () => { throw new Error("must not be called"); } },
    resolvePublicKey: () => null, now: () => now, ingressTelemetry: telemetry,
  });
  assert.deepEqual(await authRejected.receive(envelope), {
    accepted: false, stage: "authentication", reason: "unknown_or_revoked_key",
  });

  const registryRejected = new WatchdogHeartbeatReceiver({
    registry: { acceptHeartbeat: async () => { throw new Error("private database failure"); } },
    resolvePublicKey: () => pair.publicKey, now: () => now, ingressTelemetry: telemetry,
  });
  assert.deepEqual(await registryRejected.receive(envelope), {
    accepted: false, stage: "registry", reason: "rejected",
  });
  assert.deepEqual(observed, [
    { reason: "unknown_or_revoked_key", at: Date.parse(now) },
    { reason: "registry_rejected", at: Date.parse(now) },
  ]);
});

test("telemetry failures never alter fail-closed receiver behavior", async () => {
  const pair = generateKeyPairSync("ed25519");
  const envelope = signWatchdogHeartbeat({
    heartbeat, keyId: "model-key-v1", privateKey: pair.privateKey, now,
  });
  const receiver = new WatchdogHeartbeatReceiver({
    registry: { acceptHeartbeat: async () => { throw new Error("registry unavailable"); } },
    resolvePublicKey: () => pair.publicKey, now: () => now,
    ingressTelemetry: { record: () => { throw new Error("telemetry unavailable"); } },
  });
  assert.deepEqual(await receiver.receive(envelope), {
    accepted: false, stage: "registry", reason: "rejected",
  });
});
