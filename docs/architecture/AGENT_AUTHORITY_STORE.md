# Durable Agent Authority Store — O2-8b

## Purpose

O2-8b turns the documented 0–100 per-agent authority model into a deterministic domain API backed by durable SQLite policy state. It is a backend library slice, not a production HTTP authentication service, UI, or complete tool-enforcement rollout.

## Numeric authority

- Each agent has an integer `accessPercent` from 0 through 100.
- Preset mapping: 0 = hard disabled; 1–19 Minimal; 20–39 Limited; 40–59 Standard; 60–79 Expanded; 80–99 Autonomous; 100 Owner-delegated.
- The six named levels remain convenience presets. Every integer is accepted.
- 0% denies all execution even when a scoped grant exists.
- The selected percentage only selects baseline capabilities. Explicit deny, owner-issued scoped grants, Android OS permission state, exact approval requirements and owner/platform boundaries continue to be evaluated independently.
- 100% does not grant policy-root, secrets, audit mutation or owner/device ownership. Existing sensitive-action approval gates remain in force.

## Persistence and concurrency

`SqliteAgentAuthorityStore` stores one versioned profile per (owner, agent), uses SQLite WAL and synchronous FULL, and rejects volatile `:memory:` databases. Updates use an expected-revision compare-and-swap inside an immediate transaction. Profile changes and their audit receipt commit atomically. A stale revision fails without overwriting a newer policy.

The audit table is append-only through SQLite UPDATE/DELETE triggers and records owner, agent, action, prior/new revision, timestamp and non-secret details. This is tamper-resistant at the application API boundary, not cryptographically immutable against a database administrator or filesystem owner; external signed export/retention is a later control.

WAL databases must live on a supported local filesystem and be accessed by processes on the same host; do not place this database on a network filesystem. Backups must use a SQLite-consistent backup procedure and account for WAL state.

## Owner trust boundary

All mutating and read APIs require a `VerifiedOwnerContext` that includes an authenticated owner ID and session ID. This context is a trusted input contract: production composition must create it only after validating an owner session (preferably MFA-protected) and must never accept it from model output, agent arguments, query parameters or request JSON. This slice does not implement login, session issuance, MFA, CSRF protection, an HTTP control plane, or credential storage.

Agent runtime identities must never receive a reference to this owner-only store. The authenticated API layer should expose narrowly scoped commands, validate CSRF/origin and session freshness, and call the store only after owner authorization. Every mutation requires the current revision.

## Enforcement boundary

`evaluateAgentAuthority` wraps the existing deterministic evaluator. It is suitable as a policy-domain decision function, but it is not proof that every tool, browser, connector, file, terminal or Android action is currently routed through a PEP. Complete PEP coverage remains a separate integration milestone. OS permission values remain external device observations and must not be fabricated by the owner profile API.

## Tests and acceptance

The O2-8b tests cover all 101 percentage values, invalid ranges, 0% hard denial, sensitive boundaries, persistence after reopen, owner isolation, verified-context rejection, optimistic concurrency, scoped grants/revocation, explicit deny and audit immutability triggers. CI must also run the full domain test suite, TypeScript typecheck and production build.

## Independent references

- OWASP Authorization Cheat Sheet — least privilege, deny-by-default and permission checks on every request: https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html
- OWASP Authorization Patterns — separation of policy decision and enforcement responsibilities: https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Patterns_Cheat_Sheet.html
- SQLite Transactions — explicit transaction and rollback semantics: https://www.sqlite.org/lang_transaction.html
- SQLite WAL — concurrency model and same-host/local-filesystem constraints: https://sqlite.org/wal.html

These sources inform security and persistence boundaries; no source code or UI has been copied.

## Status

Implemented code: `src/security/agent-permission-authority.ts` and the additional grant-time check in `src/security/agent-permissions.ts`. Tests: `tests/agent-permission-authority.test.mjs` and expanded `tests/agent-permissions.test.mjs`. Final implementation commit `54649e93a2c99b464952bc4da28e0115f9a9919b` passed Push run `52020598183` and Pull Request run `52020605070`; both completed successfully with 194/194 domain tests, TypeScript typecheck and production build.

Not implemented by this slice: real owner login/session/MFA/CSRF, production HTTP endpoints, UI slider, cross-process remote policy service, credential broker, PEP wiring for every adapter, cryptographic audit anchoring, OS/device permission synchronization, or Android companion execution. Do not describe the complete 0–100 phone-control architecture as delivered.
