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
- This slice records accepted, cryptographically verified heartbeat events only. Authentication failures and registry rejections are not written into this durable table: unauthenticated callers must not be able to force unbounded database writes. A separate rate-limited security telemetry sink is future work.
- Accepted heartbeat events are append-only in this implementation and will grow with accepted heartbeat volume. Production retention, archival, disk budgeting, tamper-evident export and rate limiting must be defined before high-volume deployment; this package does not claim those controls.

## Trust boundaries

- The key resolver is trusted infrastructure and must enforce the full server/guard/instance/role/key binding, activation window and revocation.
- This ingress class is a library boundary, not an HTTP server. Production callers must expose it only behind authenticated TLS/mTLS transport, enforce request-size and rate limits, and avoid logging raw envelopes.
- A registry failure fails closed. A successful receipt proves only that the heartbeat was authenticated and accepted as a fresh observation; it never grants restart or repair authority.
- Owner scheduled-rest/stopped behavior and `recoveryAuthorization=none` are unchanged.

## Research basis

- IETF RFC 9421 explains that message signatures do not replace TLS confidentiality, recommends covering all processing-relevant message components, and discusses nonces, timestamps and expiry to limit replay. Toloou's typed Ed25519 envelope is not represented as RFC 9421 wire-compatible.
  Reference: https://www.rfc-editor.org/rfc/rfc9421.html
- OWASP Logging Cheat Sheet recommends recording security-relevant successes/failures with useful event context, sanitizing untrusted data, excluding secrets, and protecting logging availability against resource exhaustion. This slice records only authenticated successes in SQLite; unauthenticated failures need a separate bounded sink.
  Reference: https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html
- SQLite transaction documentation describes all-or-nothing commit/rollback behavior. The heartbeat and audit insert share one better-sqlite3 transaction.
  References: https://www.sqlite.org/lang_transaction.html and https://www.sqlite.org/atomiccommit.html

## Code and tests

- `src/scheduler/watchdog-heartbeat-receiver.ts`
- `src/storage/watchdog-registry-store.ts`
- `tests/watchdog-heartbeat-receiver.test.mjs`
- `tests/watchdog-security-audit.test.mjs`

Coverage includes successful signed ingress with audit metadata, replay rejection, key/signature failures, unregistered identity, atomic rollback when the audit insert fails, nonce hashing, bounded audit reads and schema migration without topology loss.

## Remaining work

1. Add a bounded/rate-limited sink for authentication failures and rejected registry attempts without allowing unauthenticated disk exhaustion.
2. Define retention, archival, disk budgeting and tamper-evident export for the accepted-event ledger.
3. Add the production Vault/OS-keystore adapter and per-guard enrollment, rotation and revocation workflow.
4. Add TLS/mTLS transport, peer identity authorization, rate limits and request-size controls.
5. Provision and run the two independent guard processes per managed server.
6. Add cross-host fault-injection, restart backoff, owner-rest and multi-host recovery tests.

No claim of deployed network security or 20-day unattended operation is made.
