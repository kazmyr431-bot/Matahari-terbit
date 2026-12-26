# Watchdog Authenticated Ingress

## Scope

This package adds a trusted application ingress boundary between signed Ed25519 heartbeat envelopes and the existing durable SQLite watchdog registry. It does not deploy a network listener, TLS/mTLS certificates, a Vault adapter, or guard daemons.

## Processing sequence

1. Capture one receiver timestamp for signature verification and registry acceptance.
2. Verify the envelope signature, fixed Ed25519 algorithm, identity-bound payload, key identity/revocation through the trusted resolver, and bounded issue/expiry window.
3. Only after successful verification, derive the internal `authenticated: true` heartbeat contract. The network caller cannot set this flag.
4. Submit the verified heartbeat to SQLite. The registry transaction checks server topology, enabled guard, role, process incarnation, freshness and monotonically increasing sequence, then atomically updates the durable watermark/latest heartbeat.
5. Return a minimal receipt with identity, sequence, key ID, nonce and accepted timestamp. Failure responses do not expose SQL errors, file paths, key material or the original envelope.

The registry's SQLite transaction serializes concurrent accepts for a guard. If two copies of the same signed envelope arrive concurrently, only the first can advance the sequence watermark; subsequent copies are rejected. The nonce is retained in the receipt for correlation but is not a separate replay database: the durable per-guard sequence is the authoritative replay fence.

## Trust boundaries

- The key resolver is trusted infrastructure and must enforce the full server/guard/instance/role/key binding, activation window and revocation.
- This ingress class is a library boundary, not an HTTP server. Production callers must expose it only behind authenticated TLS/mTLS transport, enforce request-size and rate limits, and avoid logging raw envelopes.
- The current registry's durable write stores the heartbeat and sequence in one SQLite transaction. This package does not yet persist a separate security audit event in that same transaction; durable security-event history is a follow-up.
- A registry failure fails closed. A successful receipt proves only that the heartbeat was authenticated and accepted as a fresh observation; it never grants restart or repair authority.
- Owner scheduled-rest/stopped behavior and recoveryAuthorization=none are unchanged.

## Research basis

- IETF RFC 9421 explains that message signatures do not replace TLS confidentiality, recommends covering all processing-relevant message components, and discusses nonces, timestamps and expiry to limit replay. Toloou's typed Ed25519 envelope is not represented as RFC 9421 wire-compatible.
  Reference: https://www.rfc-editor.org/rfc/rfc9421.html
- OWASP Secrets Management guidance recommends least-privilege secret access, automated rotation and revocation, and audit trails for secret access and lifecycle changes. The current key resolver remains an adapter contract; this package does not implement key provisioning or secret storage.
  Reference: https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html
- HashiCorp Vault's AppRole guidance describes workload identity, short-lived/renewable tokens and response wrapping for safer SecretID delivery. This informs a future Vault integration but no Vault API is called by this package.
  Reference: https://developer.hashicorp.com/vault/docs/auth/approle/approle-pattern

## Code and tests

- `src/scheduler/watchdog-heartbeat-receiver.ts`
- `tests/watchdog-heartbeat-receiver.test.mjs`

Coverage includes successful signed ingress, replay rejection, tampered signature, unknown/revoked key, unregistered identity, expired envelope, stale observation, unavailable registry and configuration bounds.

## Remaining work

1. Persist security audit events atomically with heartbeat acceptance, including rejected authentication attempts through a separate safe channel.
2. Add the production Vault/OS-keystore adapter and per-guard enrollment, rotation and revocation workflow.
3. Add TLS/mTLS transport, peer identity authorization, rate limits and request-size controls.
4. Provision and run the two independent guard processes per managed server.
5. Add cross-host fault-injection, restart backoff, owner-rest and multi-host recovery tests.

No claim of deployed network security or 20-day unattended operation is made.
