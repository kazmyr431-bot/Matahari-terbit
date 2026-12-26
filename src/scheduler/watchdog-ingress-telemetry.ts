import type { WatchdogSignatureFailure } from "./watchdog-authentication.ts";

export type WatchdogIngressFailureReason = WatchdogSignatureFailure | "registry_rejected";

export const WATCHDOG_INGRESS_FAILURE_REASONS = [
  "malformed",
  "unsupported_algorithm",
  "unknown_or_revoked_key",
  "key_unavailable",
  "invalid_signature",
  "not_yet_valid",
  "expired",
  "excessive_lifetime",
  "registry_rejected",
] as const satisfies readonly WatchdogIngressFailureReason[];
export interface WatchdogIngressFailureTelemetry {
  record(reason: WatchdogIngressFailureReason, occurredAtMs: number): boolean;
}
export interface WatchdogIngressTelemetryOptions {
  windowMs?: number;
  maxRecordedPerReasonPerWindow?: number;
  now?: () => number;
}
export interface WatchdogIngressTelemetrySnapshot {
  windowStartedAtMs: number;
  windowMs: number;
  byReason: Record<WatchdogIngressFailureReason, { recorded: number; suppressed: number }>;
}

const REASON_SET = new Set<string>(WATCHDOG_INGRESS_FAILURE_REASONS);
const MAX_COUNTER = 1_000_000;

/**
 * Fixed-cardinality, in-memory counters for rejected ingress.
 * This is operational telemetry, not a durable audit log or an ingress rate limiter.
 */
export class BoundedWatchdogIngressTelemetry implements WatchdogIngressFailureTelemetry {
  private readonly windowMs: number;
  private readonly maxRecordedPerReasonPerWindow: number;
  private readonly now: () => number;
  private windowStartedAtMs: number;
  private readonly counters = new Map<WatchdogIngressFailureReason, { recorded: number; suppressed: number }>();

  constructor(options: WatchdogIngressTelemetryOptions = {}) {
    this.windowMs = options.windowMs ?? 60_000;
    this.maxRecordedPerReasonPerWindow = options.maxRecordedPerReasonPerWindow ?? 100;
    this.now = options.now ?? Date.now;
    if (!Number.isSafeInteger(this.windowMs) || this.windowMs < 1_000 || this.windowMs > 3_600_000) {
      throw new RangeError("windowMs must be an integer between 1000 and 3600000.");
    }
    if (!Number.isSafeInteger(this.maxRecordedPerReasonPerWindow)
      || this.maxRecordedPerReasonPerWindow < 1 || this.maxRecordedPerReasonPerWindow > 10_000) {
      throw new RangeError("maxRecordedPerReasonPerWindow must be an integer between 1 and 10000.");
    }
    this.windowStartedAtMs = this.readClock();
    this.resetCounters();
  }

  private readClock(): number {
    const value = this.now();
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("Telemetry clock must return a non-negative safe integer.");
    return value;
  }

  private resetCounters(): void {
    this.counters.clear();
    for (const reason of WATCHDOG_INGRESS_FAILURE_REASONS) {
      this.counters.set(reason, { recorded: 0, suppressed: 0 });
    }
  }

  record(reason: WatchdogIngressFailureReason, occurredAtMs = this.readClock()): boolean {
    if (!REASON_SET.has(reason)) throw new TypeError("Unknown watchdog ingress failure reason.");
    if (!Number.isSafeInteger(occurredAtMs) || occurredAtMs < 0) {
      throw new RangeError("occurredAtMs must be a non-negative safe integer.");
    }
    if (occurredAtMs >= this.windowStartedAtMs + this.windowMs) {
      this.windowStartedAtMs = occurredAtMs;
      this.resetCounters();
    }
    const counter = this.counters.get(reason)!;
    if (counter.recorded >= this.maxRecordedPerReasonPerWindow) {
      counter.suppressed = Math.min(MAX_COUNTER, counter.suppressed + 1);
      return false;
    }
    counter.recorded += 1;
    return true;
  }

  snapshot(): WatchdogIngressTelemetrySnapshot {
    const byReason = {} as WatchdogIngressTelemetrySnapshot["byReason"];
    for (const reason of WATCHDOG_INGRESS_FAILURE_REASONS) {
      const counter = this.counters.get(reason)!;
      byReason[reason] = { recorded: counter.recorded, suppressed: counter.suppressed };
    }
    return { windowStartedAtMs: this.windowStartedAtMs, windowMs: this.windowMs, byReason };
  }
}
