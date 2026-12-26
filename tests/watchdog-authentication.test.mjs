import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { signWatchdogHeartbeat, verifySignedWatchdogHeartbeat } from "../src/scheduler/watchdog-authentication.ts";

const now = "2026-12-26T20:00:10.000Z";
const heartbeat = { serverId: "server-a", guardId: "model-guard-a", instanceId: "model-instance-1",
  role: "model_guard", sequence: 12, observedAt: now, health: "healthy" };
const keys = generateKeyPairSync("ed25519");
const signIt = (overrides = {}) => signWatchdogHeartbeat({
  heartbeat, keyId: "guard-key-v1", privateKey: keys.privateKey, now, ...overrides,
});
const verifyIt = (envelope, resolvePublicKey = () => keys.publicKey, extra = {}) =>
  verifySignedWatchdogHeartbeat({ envelope, resolvePublicKey, now, ...extra });

test("valid signature yields the authenticated existing heartbeat contract", () => {
  const envelope = signIt();
  const result = verifyIt(envelope);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.heartbeat.authenticated, true);
    assert.equal(result.heartbeat.guardId, heartbeat.guardId);
    assert.equal(result.keyId, "guard-key-v1");
    assert.equal(result.nonce, envelope.nonce);
  }
});
test("each signed heartbeat receives a fresh nonce", () => {
  assert.notEqual(signIt().nonce, signIt().nonce);
});
test("tampering with any signed identity or health field invalidates the signature", () => {
  const envelope = signIt();
  const changes = [
    { health: "unhealthy" }, { role: "robot_service_guard" }, { serverId: "server-b" },
    { guardId: "other-guard" }, { instanceId: "other-instance" }, { sequence: 13 },
    { observedAt: "2026-12-26T20:00:11.000Z" },
  ];
  for (const change of changes) {
    assert.deepEqual(verifyIt({ ...envelope, heartbeat: { ...envelope.heartbeat, ...change } }),
      { ok: false, reason: "invalid_signature" });
  }
});
test("rejects a signature verified with another guard public key", () => {
  const other = generateKeyPairSync("ed25519");
  assert.deepEqual(verifyIt(signIt(), () => other.publicKey), { ok: false, reason: "invalid_signature" });
});
test("unknown or revoked keys fail closed", () => {
  assert.deepEqual(verifyIt(signIt(), () => null), { ok: false, reason: "unknown_or_revoked_key" });
});
test("key resolver supports bounded rotation overlap by key id", () => {
  const oldKeys = generateKeyPairSync("ed25519");
  const newKeys = generateKeyPairSync("ed25519");
  const oldEnvelope = signWatchdogHeartbeat({ heartbeat, keyId: "old", privateKey: oldKeys.privateKey, now });
  const newEnvelope = signWatchdogHeartbeat({ heartbeat, keyId: "new", privateKey: newKeys.privateKey, now });
  const resolve = ({ keyId }) => keyId === "old" ? oldKeys.publicKey : newKeys.publicKey;
  assert.equal(verifyIt(oldEnvelope, resolve).ok, true);
  assert.equal(verifyIt(newEnvelope, resolve).ok, true);
});
test("rejects expired, future-issued and excessive-lifetime envelopes", () => {
  const expired = signIt({ ttlMs: 1_000 });
  assert.deepEqual(verifySignedWatchdogHeartbeat({
    envelope: expired, resolvePublicKey: () => keys.publicKey, now: "2026-12-26T20:00:11.000Z",
  }), { ok: false, reason: "expired" });
  const future = signIt({ now: "2026-12-26T20:01:00.000Z" });
  assert.deepEqual(verifyIt(future), { ok: false, reason: "not_yet_valid" });
  assert.deepEqual(verifyIt(signIt({ ttlMs: 60_000 }), () => keys.publicKey, { maxLifetimeMs: 10_000 }),
    { ok: false, reason: "excessive_lifetime" });
});
test("malformed and unsupported envelopes fail closed", () => {
  const envelope = signIt();
  assert.deepEqual(verifyIt({ ...envelope, signature: "!" }), { ok: false, reason: "malformed" });
  assert.deepEqual(verifyIt({ ...envelope, nonce: "short" }), { ok: false, reason: "malformed" });
  assert.deepEqual(verifyIt({ ...envelope, algorithm: "HS256" }), { ok: false, reason: "unsupported_algorithm" });
});
test("key service outage fails closed without exposing key material", () => {
  assert.deepEqual(verifyIt(signIt(), () => { throw new Error("vault unavailable"); }),
    { ok: false, reason: "key_unavailable" });
});
test("requires Ed25519 keys and bounded signing options", () => {
  assert.throws(() => signWatchdogHeartbeat({ heartbeat, keyId: "x", privateKey: "not-a-key", now }));
  assert.throws(() => signIt({ ttlMs: 0 }), RangeError);
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  assert.deepEqual(verifyIt(signIt(), () => rsa.publicKey), { ok: false, reason: "malformed" });
});
test("invalid timestamps and verifier bounds are rejected", () => {
  assert.throws(() => signIt({ now: "yesterday" }), TypeError);
  assert.throws(() => verifySignedWatchdogHeartbeat({
    envelope: signIt(), resolvePublicKey: () => keys.publicKey, now, clockSkewMs: -1,
  }), RangeError);
});
