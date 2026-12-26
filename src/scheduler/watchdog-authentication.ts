import { createPrivateKey, createPublicKey, randomBytes, sign, verify, type KeyObject } from "node:crypto";
import type { WatchdogHeartbeat, WatchdogRole } from "./watchdog-protocol.ts";

export type WatchdogKeyMaterial = KeyObject | string | Buffer;
export interface UnsignedWatchdogHeartbeat {
  serverId: string; guardId: string; instanceId: string; role: WatchdogRole;
  sequence: number; observedAt: string; health: "healthy" | "unhealthy" | "unknown";
}
export interface SignedWatchdogHeartbeat {
  version: 1; algorithm: "Ed25519"; keyId: string; nonce: string;
  issuedAt: string; expiresAt: string; heartbeat: UnsignedWatchdogHeartbeat; signature: string;
}
export interface WatchdogKeyIdentity {
  serverId: string; guardId: string; instanceId: string; role: WatchdogRole; keyId: string;
}
export type WatchdogKeyResolver = (identity: WatchdogKeyIdentity) => WatchdogKeyMaterial | null;
export type WatchdogSignatureFailure = "malformed" | "unsupported_algorithm" | "unknown_or_revoked_key" | "key_unavailable" | "invalid_signature" | "not_yet_valid" | "expired" | "excessive_lifetime";
export type WatchdogSignatureVerification =
  | { ok: true; heartbeat: WatchdogHeartbeat; keyId: string; nonce: string }
  | { ok: false; reason: WatchdogSignatureFailure };

const PREFIX = "TOLOOU-WATCHDOG-HEARTBEAT-V1\n";
const KEY_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const NONCE = /^[A-Za-z0-9_-]{32}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{86}$/;

function utc(value: string, name: string): number {
  if (typeof value !== "string") throw new TypeError(name + " must be a UTC timestamp.");
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) throw new TypeError(name + " must be canonical ISO-8601 UTC.");
  return time;
}
function identity(value: string, name: string): void {
  if (typeof value !== "string" || value.length < 1 || value.length > 128 || value.trim() !== value) throw new TypeError(name + " is invalid.");
}
function validateHeartbeat(h: UnsignedWatchdogHeartbeat): void {
  if (!h || typeof h !== "object") throw new TypeError("heartbeat is required.");
  identity(h.serverId, "serverId"); identity(h.guardId, "guardId"); identity(h.instanceId, "instanceId");
  if (h.role !== "model_guard" && h.role !== "robot_service_guard") throw new TypeError("role is invalid.");
  if (!Number.isSafeInteger(h.sequence) || h.sequence < 1) throw new RangeError("sequence must be a positive safe integer.");
  utc(h.observedAt, "observedAt");
  if (h.health !== "healthy" && h.health !== "unhealthy" && h.health !== "unknown") throw new TypeError("health is invalid.");
}
function privateKey(value: WatchdogKeyMaterial): KeyObject {
  const key = typeof value === "string" || Buffer.isBuffer(value) ? createPrivateKey(value) : value;
  if (key.type !== "private" || key.asymmetricKeyType !== "ed25519") throw new TypeError("An Ed25519 private key is required.");
  return key;
}
function publicKey(value: WatchdogKeyMaterial): KeyObject {
  const key = typeof value === "string" || Buffer.isBuffer(value) ? createPublicKey(value) : createPublicKey(value);
  if (key.type !== "public" || key.asymmetricKeyType !== "ed25519") throw new TypeError("An Ed25519 public key is required.");
  return key;
}
function base(e: Omit<SignedWatchdogHeartbeat, "signature">): Buffer {
  const h = e.heartbeat;
  return Buffer.from(PREFIX + JSON.stringify([
    e.version, e.algorithm, e.keyId, e.nonce, e.issuedAt, e.expiresAt,
    h.serverId, h.guardId, h.instanceId, h.role, h.sequence, h.observedAt, h.health,
  ]), "utf8");
}

export function signWatchdogHeartbeat(options: {
  heartbeat: UnsignedWatchdogHeartbeat; keyId: string; privateKey: WatchdogKeyMaterial;
  now: string; ttlMs?: number;
}): SignedWatchdogHeartbeat {
  validateHeartbeat(options.heartbeat);
  if (!KEY_ID.test(options.keyId)) throw new TypeError("keyId is invalid.");
  const issued = utc(options.now, "now");
  const ttl = options.ttlMs ?? 30_000;
  if (!Number.isSafeInteger(ttl) || ttl < 1_000 || ttl > 60_000) throw new RangeError("ttlMs must be 1000-60000.");
  const unsigned: Omit<SignedWatchdogHeartbeat, "signature"> = {
    version: 1, algorithm: "Ed25519", keyId: options.keyId,
    nonce: randomBytes(24).toString("base64url"), issuedAt: options.now,
    expiresAt: new Date(issued + ttl).toISOString(), heartbeat: { ...options.heartbeat },
  };
  return { ...unsigned, signature: sign(null, base(unsigned), privateKey(options.privateKey)).toString("base64url") };
}

/** Resolver policy owns key enrollment, identity binding, rotation overlap and revocation. */
export function verifySignedWatchdogHeartbeat(options: {
  envelope: SignedWatchdogHeartbeat; resolvePublicKey: WatchdogKeyResolver; now: string;
  maxLifetimeMs?: number; clockSkewMs?: number;
}): WatchdogSignatureVerification {
  if (!options || typeof options.resolvePublicKey !== "function") throw new TypeError("resolvePublicKey is required.");
  const now = utc(options.now, "now");
  const maxLifetime = options.maxLifetimeMs ?? 60_000;
  const skew = options.clockSkewMs ?? 15_000;
  if (!Number.isSafeInteger(maxLifetime) || maxLifetime < 1_000 || maxLifetime > 300_000) throw new RangeError("maxLifetimeMs is invalid.");
  if (!Number.isSafeInteger(skew) || skew < 0 || skew > 120_000) throw new RangeError("clockSkewMs is invalid.");
  const e = options.envelope;
  try {
    if (!e || typeof e !== "object" || e.version !== 1 || typeof e.keyId !== "string" || !KEY_ID.test(e.keyId)
      || typeof e.nonce !== "string" || !NONCE.test(e.nonce)
      || typeof e.signature !== "string" || !SIGNATURE.test(e.signature)) return { ok: false, reason: "malformed" };
    if (e.algorithm !== "Ed25519") return { ok: false, reason: "unsupported_algorithm" };
    validateHeartbeat(e.heartbeat);
    const issued = utc(e.issuedAt, "issuedAt");
    const expires = utc(e.expiresAt, "expiresAt");
    if (expires <= issued) return { ok: false, reason: "malformed" };
    if (expires - issued > maxLifetime) return { ok: false, reason: "excessive_lifetime" };
    if (issued > now + skew) return { ok: false, reason: "not_yet_valid" };
    if (expires <= now) return { ok: false, reason: "expired" };
    const who = { ...e.heartbeat, keyId: e.keyId };
    let resolved: WatchdogKeyMaterial | null;
    try { resolved = options.resolvePublicKey(who); } catch { return { ok: false, reason: "key_unavailable" }; }
    if (!resolved) return { ok: false, reason: "unknown_or_revoked_key" };
    const unsigned: Omit<SignedWatchdogHeartbeat, "signature"> = {
      version: e.version, algorithm: e.algorithm, keyId: e.keyId, nonce: e.nonce,
      issuedAt: e.issuedAt, expiresAt: e.expiresAt, heartbeat: e.heartbeat,
    };
    const valid = verify(null, base(unsigned), publicKey(resolved), Buffer.from(e.signature, "base64url"));
    if (!valid) return { ok: false, reason: "invalid_signature" };
    return { ok: true, heartbeat: { ...e.heartbeat, authenticated: true }, keyId: e.keyId, nonce: e.nonce };
  } catch { return { ok: false, reason: "malformed" }; }
}
