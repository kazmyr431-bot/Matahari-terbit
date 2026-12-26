# Watchdog Authenticated Ingress

## Scope

This package adds a trusted application ingress boundary between signed Ed25519 heartbeat envelopes and the durable SQLite watchdog registry. It includes atomic persistence of accepted-heartbeat audit metadata. It does not deploy a network listener, TLS/mTLS certificates, a Vault adapter, or guard daemons.

## Processing sequence

1. Capture one receiver timestamp for signature verification and registry acceptance.
2. Verify the envelope signature, fixed Ed25519 algorithm, identity-bound payload, key identity/revocation through the trusted resolver, and bounded issue/expiry window.
3. Only after successful verification, derive the internal `authenticated: true` heartbeat contract. The network caller cannot set this flag.
4. Submit the verified heartbeat and audit metadata to SQLite. One transaction checks server topology, enabled guard, role, process incarnation, freshness and monotonically increasing sequence; updates the durable heartbeat/watermark; and appends the accepted security event.
5. Return a minimal receipt with identity, sequence, key ID, nonce and accepted timestamp. Failure responses do not expose SQL errors, file paths, key material or the original envelope.

The heartbeat update and audit insert are all-or-nothing. A duplicate audit event ID or any audit insert failure rolls back the heartbeat update and sequence watermark. The nonce itself is not stored; only its SHA-256 digest is retained for correlation. The key ID is recorded, never key material.

## Audit schema and migration

- Schema version 1 is upgraded transactionally to version 2; existing topology and heartbeat rows are preserved.
- `watchdog_security_audit_events` stores event ID, fixed event type/outcome, server/guard/instance/role, sequence, key ID, nonce digest and receiver timestamp.
- The public read method is bounded to at most 1,000 rows per query and can filter by server.
- This durable slice records accepted, cryptographically verified heartbeat events only. Authentication failures and registry rejections are not written into SQLite: unauthenticated callers must not be able to force unbounded database writes. O2-7b4 adds an optional, fixed-cardinality in-memory aggregate sink with per-reason per-window caps; it is volatile telemetry, not a durable audit trail.
- Accepted heartbeat events are append-only in this implementation and will grow with accepted heartbeat volume. Production retention, archival, disk budgeting, tamper-evident export and rate limiting must be defined before high-volume deployment; this package does not claim those controls.

## Trust boundaries

- The key resolver is trusted infrastructure and must enforce the full server/guard/instance/role/key binding, activation window and revocation.
- This ingress class is a library boundary, not an HTTP server. Production callers must expose it only behind authenticated TLS/mTLS transport, enforce request-size and rate limits, and avoid logging raw envelopes.
- A registry failure fails closed. A successful receipt proves only that the heartbeat was authenticated and accepted as a fresh observation; it never grants restart or repair authority.
- Owner scheduled-rest/stopped behavior and `recoveryAuthorization=none` are unchanged.

## Research basis

- IETF RFC 9421 explains that message signatures do not replace TLS confidentiality, recommends covering all processing-relevant message components, and discusses nonces, timestamps and expiry to limit replay. Toloou's typed Ed25519 envelope is not represented as RFC 9421 wire-compatible.
  Reference: https://www.rfc-editor.org/rfc/rfc9421.html
- OWASP Logging Cheat Sheet recommends recording security-relevant events with useful context, sanitizing untrusted data, excluding secrets, and ensuring logging cannot exhaust disk or transaction-log resources. The accepted-event ledger is durable; rejected ingress uses only the bounded aggregate telemetry described below.
  Reference: https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html
- OWASP Denial of Service Cheat Sheet recommends limiting request-driven resource consumption and applying rate controls at ingress. The in-memory telemetry cap limits telemetry amplification only; it does not reduce signature-verification work or replace transport-level rate limiting.
  Reference: https://cheatsheetseries.owasp.org/cheatsheets/Denial_of_Service_Cheat_Sheet.html
- NIST SP 800-92 frames log management around event volume, available resources, storage, analysis and lifecycle. The fixed-cardinality volatile sink deliberately avoids unbounded event rows pending a separately governed durable pipeline.
  Reference: https://csrc.nist.gov/pubs/sp/800/92/final
- SQLite transaction documentation describes all-or-nothing commit/rollback behavior. The heartbeat and audit insert share one better-sqlite3 transaction.
  References: https://www.sqlite.org/lang_transaction.html and https://www.sqlite.org/atomiccommit.html

## Code and tests

- `src/scheduler/watchdog-heartbeat-receiver.ts`
- `src/storage/watchdog-registry-store.ts`
- `tests/watchdog-heartbeat-receiver.test.mjs`
- `tests/watchdog-security-audit.test.mjs`
- `src/scheduler/watchdog-ingress-telemetry.ts`
- `tests/watchdog-ingress-telemetry.test.mjs`

Coverage includes successful signed ingress with audit metadata, replay rejection, key/signature failures, unregistered identity, atomic rollback when the audit insert fails, nonce hashing, bounded audit reads and schema migration without topology loss.

## Remaining work

1. Wire the optional in-memory rejection telemetry into the eventual production composition root and an authorized manager health surface; add an explicit retention/alerting policy before any durable export.
2. Define retention, archival, disk budgeting and tamper-evident export for the accepted-event ledger.
3. Add the production Vault/OS-keystore adapter and per-guard enrollment, rotation and revocation workflow.
4. Add TLS/mTLS transport, peer identity authorization, rate limits and request-size controls.
5. Provision and run the two independent guard processes per managed server.
6. Add cross-host fault-injection, restart backoff, owner-rest and multi-host recovery tests.

No claim of deployed network security or 20-day unattended operation is made.


## O2-7b4 — bounded rejection telemetry

`BoundedWatchdogIngressTelemetry` maintains only nine fixed reason counters. Each reason is capped at a configured number of recorded events per time window; excess attempts increment a saturating suppression counter. Window rollover clears the prior aggregate. No per-request event objects, caller-supplied identifiers, raw envelopes, nonce, signatures or keys are stored.

`WatchdogHeartbeatReceiver` accepts the telemetry sink as an optional dependency and reports authentication failures and registry rejections. Sink exceptions are isolated and cannot change the receiver's fail-closed result.

This is intentionally volatile, process-local operational telemetry. It is not a durable security audit record, does not survive process restart, and does not limit requests or Ed25519 verification CPU. A future HTTP/IPC transport must enforce request size and rate limits before calling the receiver, and production must explicitly wire and export these counters under a bounded retention policy.

**Verification:** commit `30b11241cd0da63b5579cf8ec6df1f83f79c3c6e`; Push run `52011061576` and PR run `52011065382` both succeeded. Each run passed all 164 domain tests, TypeScript typecheck and production build.
