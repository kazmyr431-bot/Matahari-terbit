# Watchdog Cryptographic Authentication Slice

## Scope and status

This O2-7b sub-step adds an identity-bound cryptographic heartbeat envelope. It does not claim that independent guard daemons, network listeners, TLS/mTLS deployment, Vault provisioning or multi-host recovery are running.

The implementation uses Ed25519: each guard signs with its own private key and the receiver verifies with a public key. This avoids giving the central receiver a symmetric secret that would let a compromised receiver impersonate a guard. The implementation is transport-neutral and is not a full RFC 9421 HTTP Message Signatures implementation.

## Protocol

- The signed envelope binds protocol version, fixed algorithm, key ID, fresh random nonce, issue/expiry timestamps and every heartbeat identity/health field.
- A domain-separation prefix prevents signatures from being reused as signatures for another Toloou protocol.
- Ed25519 is fixed by this protocol version; callers cannot select arbitrary algorithms from an untrusted message.
- The signer defaults to a 30-second lifetime and caps it at 60 seconds. Verification enforces a bounded lifetime and clock-skew allowance.
- Verification resolves a public key using server, guard, process incarnation, role and key ID. The resolver must enforce key ownership, activation, rotation overlap and revocation. Missing/revoked keys and key-service errors fail closed.
- Successful verification returns the existing WatchdogHeartbeat contract with authenticated=true. The existing SQLite registry remains responsible for durable monotonic sequence watermarks and rejects duplicate/out-of-order sequence values.
- Private key material is supplied at call time; this module neither persists nor logs it. A future Vault/OS-keystore adapter must provision per-guard keys and enforce least privilege, revocation and rotation.

## Security boundaries and limitations

- Message signatures provide authenticity and integrity, not confidentiality. Production network transport still requires TLS (preferably mutually authenticated TLS where supported) and strict peer identity validation.
- The resolver is a trusted integration boundary. This implementation does not create or store keys, establish TLS, enroll guards, provide an HTTP endpoint or persist independent nonce state.
- Rotation overlap is controlled by resolver policy. Old keys must be revoked promptly after migration or compromise; indefinite dual-key acceptance is not allowed.
- Time validation depends on bounded clock synchronization. Expired/future messages are rejected; the existing durable sequence watermark is the replay control after acceptance.
- This does not authorize recovery. Owner scheduled_rest/stopped suppression and recoveryAuthorization=none remain unchanged. A verified heartbeat is evidence only.

## Research comparison

### IETF RFC 9421 — HTTP Message Signatures

RFC 9421 requires verifiers to validate signatures, expected algorithms, covered components and time boundaries. It discusses nonce/timestamp controls for replay and explicitly states signatures do not replace TLS. It also notes that symmetric-key verifiers can impersonate signers and discusses key theft and rotation.

Toloou adopts these security properties—complete identity and payload binding, fixed algorithm, bounded validity, nonce, durable sequence replay checks and TLS requirement—using a small typed Ed25519 envelope rather than claiming RFC 9421 wire compatibility.

Reference: https://www.rfc-editor.org/rfc/rfc9421.html

### OWASP Secrets Management and Key Management Cheat Sheets

OWASP recommends centralized secret lifecycle governance, least-privilege access, rotation, prompt revocation after compromise, auditable access, and avoiding secrets in source code, build artifacts and logs. Its key-management guidance recommends dedicated secret-management or cryptographic services and protection of private key material.

Toloou injects keys through a resolver/keystore boundary and deliberately leaves provisioning/storage to a later Vault integration; no private key is committed to the repository.

References:
- https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html
- https://cheatsheetseries.owasp.org/cheatsheets/Key_Management_Cheat_Sheet.html

## Files and tests

- src/scheduler/watchdog-authentication.ts
- tests/watchdog-authentication.test.mjs

Tests cover valid signatures, payload tampering, wrong keys, unknown/revoked keys, bounded rotation overlap, expiry, future issue times, excessive lifetime, malformed envelopes, unavailable key resolution and key type restrictions.

## Remaining work

1. Add the production Secret Vault/OS-keystore adapter and per-guard key enrollment/rotation workflow.
2. Add a TLS/mTLS transport adapter and peer authorization; test on separate hosts and network paths.
3. Connect verified heartbeats to the SQLite registry in one receiver transaction and expose audit events without secrets.
4. Provision independent model and robot/service guard daemons per managed server.
5. Add fault-injection, restart-backoff, owner-rest and multi-host recovery tests.

No 20-day unattended availability claim is made by this slice.

## CI verification

Commit: `ceeb8f3e1a6cdfaedee2a28a196eeb0ecd02c1ad`. Push run #453 (`52005766000`) and PR run #454 (`52005770933`) both succeeded. The full domain suite reported 149 passed, 0 failed; TypeScript typecheck and production build passed. This verifies this library and its tests, not deployment of a production key service or transport.

## Authenticated ingress follow-up

The application-level verification-to-registry boundary is implemented in `src/scheduler/watchdog-heartbeat-receiver.ts`; see `docs/architecture/WATCHDOG_AUTHENTICATED_INGRESS.md` for sequence, tests, research and limits. This does not create an HTTP listener, TLS/mTLS transport, Vault key provisioning, or durable audit history.
