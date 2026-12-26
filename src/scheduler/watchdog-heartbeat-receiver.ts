import {
  verifySignedWatchdogHeartbeat,
  type SignedWatchdogHeartbeat,
  type WatchdogKeyResolver,
  type WatchdogSignatureFailure,
} from "./watchdog-authentication.ts";
import type { WatchdogRegistryStore } from "../storage/watchdog-registry-store.ts";

export type WatchdogHeartbeatReceiveResult =
  | {
      accepted: true;
      serverId: string;
      guardId: string;
      instanceId: string;
      role: string;
      sequence: number;
      keyId: string;
      nonce: string;
      acceptedAt: string;
    }
  | { accepted: false; stage: "authentication"; reason: WatchdogSignatureFailure }
  | { accepted: false; stage: "registry"; reason: "rejected" };

export interface WatchdogHeartbeatReceiverOptions {
  registry: Pick<WatchdogRegistryStore, "acceptHeartbeat">;
  resolvePublicKey: WatchdogKeyResolver;
  maxHeartbeatAgeMs?: number;
  maxSignatureLifetimeMs?: number;
  clockSkewMs?: number;
  now?: () => string;
}

/**
 * The trusted ingress boundary for signed watchdog messages.
 *
 * The caller supplies only the signed envelope. The receiver—not the caller—
 * derives authenticated=true after Ed25519 verification and submits the
 * resulting identity-bound heartbeat to the durable registry. The registry
 * remains authoritative for enabled registration, incarnation and monotonic
 * sequence checks inside its SQLite transaction.
 */
export class WatchdogHeartbeatReceiver {
  private readonly registry: Pick<WatchdogRegistryStore, "acceptHeartbeat">;
  private readonly resolvePublicKey: WatchdogKeyResolver;
  private readonly maxHeartbeatAgeMs: number;
  private readonly maxSignatureLifetimeMs: number;
  private readonly clockSkewMs: number;
  private readonly now: () => string;

  constructor(options: WatchdogHeartbeatReceiverOptions) {
    if (!options || !options.registry || typeof options.registry.acceptHeartbeat !== "function") {
      throw new TypeError("A watchdog registry is required.");
    }
    if (typeof options.resolvePublicKey !== "function") {
      throw new TypeError("A public-key resolver is required.");
    }
    this.maxHeartbeatAgeMs = options.maxHeartbeatAgeMs ?? 30_000;
    this.maxSignatureLifetimeMs = options.maxSignatureLifetimeMs ?? 60_000;
    this.clockSkewMs = options.clockSkewMs ?? 15_000;
    if (!Number.isInteger(this.maxHeartbeatAgeMs) || this.maxHeartbeatAgeMs < 1_000
      || this.maxHeartbeatAgeMs > 86_400_000) throw new RangeError("maxHeartbeatAgeMs is invalid.");
    if (!Number.isInteger(this.maxSignatureLifetimeMs) || this.maxSignatureLifetimeMs < 1_000
      || this.maxSignatureLifetimeMs > 300_000) throw new RangeError("maxSignatureLifetimeMs is invalid.");
    if (!Number.isInteger(this.clockSkewMs) || this.clockSkewMs < 0 || this.clockSkewMs > 120_000) {
      throw new RangeError("clockSkewMs is invalid.");
    }
    this.registry = options.registry;
    this.resolvePublicKey = options.resolvePublicKey;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  async receive(envelope: SignedWatchdogHeartbeat): Promise<WatchdogHeartbeatReceiveResult> {
    const receivedAt = this.now();
    const verification = verifySignedWatchdogHeartbeat({
      envelope,
      resolvePublicKey: this.resolvePublicKey,
      now: receivedAt,
      maxLifetimeMs: this.maxSignatureLifetimeMs,
      clockSkewMs: this.clockSkewMs,
    });
    if (!verification.ok) {
      return { accepted: false, stage: "authentication", reason: verification.reason };
    }

    try {
      const stored = await this.registry.acceptHeartbeat({
        heartbeat: verification.heartbeat,
        receivedAt,
        maxAgeMs: this.maxHeartbeatAgeMs,
      });
      return {
        accepted: true,
        serverId: stored.heartbeat.serverId,
        guardId: stored.heartbeat.guardId,
        instanceId: stored.heartbeat.instanceId,
        role: stored.heartbeat.role,
        sequence: stored.heartbeat.sequence,
        keyId: verification.keyId,
        nonce: verification.nonce,
        acceptedAt: stored.acceptedAt,
      };
    } catch {
      // Do not expose database paths, SQL errors, key material or envelope data.
      return { accepted: false, stage: "registry", reason: "rejected" };
    }
  }
}
