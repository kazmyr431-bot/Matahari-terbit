# Agreement Coverage Index — 2026-12-26

This index reconciles the user/assistant agreements recorded during the 26 December 2026 evening sessions with the repository. It is an index, not a second capability specification. The canonical product inventory remains `CAPABILITIES.md`; implementation truth remains the code, tests and CI evidence referenced there.

## Reconciliation rules

- A requirement is recorded once in its canonical product area. Other documents may define implementation contracts, dependencies, security boundaries or acceptance tests, but must link back rather than create a competing capability.
- A repeated discussion or a more precise acceptance criterion is treated as a refinement of the existing requirement, not a new feature.
- “Documented”, “designed”, “partially implemented” and “implemented + CI-verified” are distinct states. A design document or dashboard mock is never implementation evidence.
- The current implementation status and evidence must be checked in `CAPABILITIES.md` against the exact commit and CI run before being reported.
- This index does not authorize public release, spending, external access or bypassing owner policy.

## Agreement coverage map

| Agreed capability area | Canonical inventory in `CAPABILITIES.md` | Architecture / execution reference | Reconciliation result |
|---|---|---|---|
| Independent body, replaceable online/local/offline brains, per-agent model choice and routing | §§1–3, 461–478 | `AUTONOMOUS_BODY_AND_OWNER_CONTROL.md`; `BRAIN_ROUTING_AND_FAILOVER.md` | Covered; runtime routing/failover remains separate from design. |
| Multiple agents with independent identity, memory, profile, permissions, budgets and tools | §§3–4 | `AGENT_DEVELOPMENT_WORKSPACES.md` | Covered; provisioning breadth remains staged work. |
| Per-agent 0–100% delegated authority, granular capability matrix and maximum practical Android/device control | §3 and §7 | `AGENT_PERMISSION_MODEL.md` | Architecture specified; O2-8a currently provides six presets and an in-memory evaluator only. Numeric slider, durable policy, full enforcement and Android device integration remain unimplemented. |
| Per-agent repository/workspace, Linux, graphical virtual PC, virtual Android, browser isolation and on-demand provisioning | §§4, 26, 31.2 | `AGENT_DEVELOPMENT_WORKSPACES.md` | Covered; virtual PC and device-lab realism have explicit limits and physical-device test needs. |
| Shared browser for authorized agents, with isolated profiles/cookies/sessions | §§4, 10, 26 | `AGENT_DEVELOPMENT_WORKSPACES.md` | Covered; shared service does not mean shared credentials or sessions. |
| Pinned mission/specification, durable queue, idle continuation, parallel projects and checkpointed execution | §§5, 21, 24 | `AUTONOMOUS_BODY_AND_OWNER_CONTROL.md`; `SCHEDULER_AND_WAKEUP.md` | Covered; autonomous end-to-end operation is not yet complete. |
| Customer discovery, qualification, estimation, proposals, negotiation, contracts, execution, QA, delivery and support | §§11, 27, 33–35 | `PLATFORM_OPERATIONS_AND_OWNER_WORKBENCH.md` | Covered at requirement level; CRM/contracts/SLA are tracked as integration work. |
| Operations manager, internal component scanner, external authorized asset scanner, event alerts and reassignment | §§6, 16, 33 | `PLATFORM_OPERATIONS_AND_OWNER_WORKBENCH.md`; resilience roadmap | Covered; unknown health must not be shown as healthy. |
| Android control through multiple permitted adapters, background work and companion bridge; target ~95% of defined operations | §§7, 31, 31.3 | `AUTONOMOUS_BODY_AND_OWNER_CONTROL.md` | Covered; measured device/API/operation matrix required. No root requirement; OS authentication is not bypassed. |
| Calls, SMS/messages, unified inbox and virtual/cloud phone numbers | §§8–9 | `PLATFORM_OPERATIONS_AND_OWNER_WORKBENCH.md` | Covered; country/provider capability and legal consent remain explicit constraints. |
| Social publishing, media generation, comments/DMs, campaigns, analytics, leads and ROI | §§12, 34, 31.9 | `PLATFORM_OPERATIONS_AND_OWNER_WORKBENCH.md` | Covered; official APIs, platform rules and owner scopes apply. |
| Workflow engine and full n8n capability parity inside the Toloou Android app | §§13, 30, 36 | `N8N_MOBILE_REFERENCE_AND_ROADMAP.md`; `N8N_REFERENCE_AUDIT.md`; workflow architecture docs | Covered as a product goal; no separate n8n installation and no copied n8n code. Full parity is not implemented. |
| Project Forge, central project workbench, Delivery Vault, immutable artifacts, virtual-device QA and rollback | §§14, 14.1, 27, 31.4 | `AGENT_DEVELOPMENT_WORKSPACES.md`; `PLATFORM_OPERATIONS_AND_OWNER_WORKBENCH.md` | Covered; distinct from each agent's own repository and from Toloou Store. |
| Pinned action/cost/decision receipts with rationale, authorization, amount, evidence and rollback | §§20, 28, 31.5 | `PLATFORM_OPERATIONS_AND_OWNER_WORKBENCH.md` | Covered; a receipt is audit evidence, never spending authorization. |
| Group rooms for owner/agents/projects/operations and bridge from an external assistant/current chat when a real authorized connector exists | §§25, 29, 31.6 | `PLATFORM_OPERATIONS_AND_OWNER_WORKBENCH.md` | Covered; no unsupported direct ChatGPT endpoint is assumed. |
| Capability Hub, private Store, Secret Vault, package lifecycle, signed manifests and modular install/upgrade/rollback | §§12, 15, 37, 39 | `CAPABILITY_HUB_AND_SECRET_VAULT.md`; `TOLOOU_STORE_AND_CAPABILITY_CATALOG.md` | Covered as separate layers: Store UI/catalog, Hub provisioning, Vault secrets, agent repos, Project Forge. |
| Private Stable/Development environments and ~98% change-without-core-release KPI | §§15, 37 | `CAPABILITY_HUB_AND_SECRET_VAULT.md`; `GOVERNANCE_AND_EXECUTION.md` | Covered; 98% is a measured target, not a guarantee. |
| Internal/external security testing, active defense at owner-controlled boundaries, audit, privacy and safe recovery | §§16–18, 21, 35 | `AUTONOMOUS_BODY_AND_OWNER_CONTROL.md`; `PLATFORM_OPERATIONS_AND_OWNER_WORKBENCH.md` | Covered; no hack-back or unauthorized third-party access. |
| Agent feedback/grievance journal, independent review and owner-controlled manager succession | §12.4, §§3, 35 | `CAPABILITY_HUB_AND_SECRET_VAULT.md`; governance rules | Covered; agent votes/coalitions cannot seize owner authority or remove a manager unilaterally. |
| Two independent watchdogs **per managed server**, offline coordinator, 20-day unattended target, Wake Controller and separate recovery/power path | §§21, 24, 32, 31.1 | `AUTONOMOUS_OPERATIONS_AND_RESILIENCE_ROADMAP.md`; `SCHEDULER_AND_WAKEUP.md`; `WATCHDOG_PROTOCOL_AND_FAILURE_DOMAINS.md` | Clarified per-server pair; O2-7b topology/heartbeat protocol and durable SQLite topology/sequence registry are implemented and CI-verified (138 tests, typecheck and build). Independent guard processes, cryptographic transport authentication, notifications/audit integration and multi-host/power recovery remain unimplemented. |
| Intentional timed rest: all operational monitors/guards/repairers inactive; only minimal Wake Controller remains | §§21, 24, 31.1 | `AUTONOMOUS_OPERATIONS_AND_RESILIENCE_ROADMAP.md` | Covered; intentional stop/rest must never be mistaken for failure. |
| Automatic online-to-offline brain failover and stable automatic return to online after repair | §§2, 461+, 40 (failover section) | `BRAIN_ROUTING_AND_FAILOVER.md` | Covered; checkpoint, idempotency, hysteresis, audit, safe hand-back and shared offline-instance protection are required; runtime not implemented. |
| Toloou is owner-private; no public release as default; modular additions should avoid unnecessary core releases | §§1, 37 | `GOVERNANCE_AND_EXECUTION.md` | Covered; internal promotion is not public release. |
| Backup/restore, resource budgets, IAM/MFA, token expiry/revocation, consent/retention, SBOM/provenance and accessibility/performance testing | §§18, 20, 35 | `CAPABILITY_HUB_AND_SECRET_VAULT.md`; `PLATFORM_OPERATIONS_AND_OWNER_WORKBENCH.md` | Covered as cross-cutting requirements; implementation is staged. |

## Duplicate and overlap handling

The inventory contains some historical addenda that refine an earlier canonical area:

- §§26–35 are the canonical topical entries for shared browser, Project Forge/Delivery Vault, receipts, group bridge, workflow, Android, watchdogs, customer scanner, social operations and additional cross-cutting controls.
- The unnumbered dated appendix (“پیوست تکمیلی توافق‌های ۲۶ دسامبر ۲۰۲۶”, criteria 1–10) supplies more precise acceptance criteria for those same topics. It is a refinement/history record, not ten new independent capabilities. Do not create another copy of these features.
- The full n8n parity section expands the workflow goal; it does not create a second workflow engine.
- The 98% Stable/Development section refines controlled self-evolution and modularity; it does not create a second self-evolution subsystem.
- Store (§39) and brain failover (§40) are separate requirements and are not synonyms for Capability Hub or ordinary model routing.

## Explicit gap closed by this reconciliation

The prior wording “two independent watchdogs” could be read as two for the entire Toloou deployment. The agreed requirement is now explicit: **every managed server gets at least one independent pair** (model/analysis guard + robot/service guard), with separate failure-domain analysis. The roadmap and governance rule have been updated to match. This is a requirement clarification only; it does not claim those guards are implemented.

## Status snapshot

The agreement-reconciliation documentation commit `2cd9b084d38dac4eca4d9b944811a51bc1d77e1e` was verified by Push run #401 (`52002807485`) and PR run #402 (`52002813188`), both success. The first O2-7b protocol slice passed on commit `d9ea8fc534f78cb3c6d3415083ab6a1747738f98` (Push `52004728545`, PR `52004733584`). The durable SQLite registry and complete test suite passed on commit `d2d68207b6df99a28a7a6a89923a0c95865a3528` (Push `52004955314`, PR `52004960101`): 138 tests, typecheck and production build succeeded. PR #1 remains open and Draft, and has not been merged.

No capability in this index is promoted to “implemented” by being listed here. Use the exact code/test/CI evidence in `CAPABILITIES.md` for implementation status.

## O2-7b1 implementation update — pending CI

The first cryptographic heartbeat-authentication slice adds Ed25519 signing/verification with identity-bound payloads, key IDs, nonce, bounded validity and fail-closed key resolution in `src/scheduler/watchdog-authentication.ts`, with tests in `tests/watchdog-authentication.test.mjs`. Research and explicit limitations are recorded in `docs/architecture/WATCHDOG_AUTHENTICATION_TRANSPORT.md`. At this documentation update the code is committed but CI has not yet been observed; do not mark it CI-verified until both Push and PR workflows pass. Vault/keystore provisioning, TLS/mTLS, receiver integration, audit/notifications and guard daemons remain unimplemented.

O2-7b1 Ed25519 heartbeat signing/verification is now CI-verified on commit `ceeb8f3e1a6cdfaedee2a28a196eeb0ecd02c1ad`: Push #453 (`52005766000`) and PR #454 (`52005770933`) both succeeded with 149/149 domain tests, typecheck and production build. The scope is the signed-message library only; no deployed TLS/mTLS, Vault provisioning, receiver integration, audit/notifications or guard daemon is implied.

## O2-7b2 — authenticated watchdog ingress (CI pending)

The new receiver in `src/scheduler/watchdog-heartbeat-receiver.ts` verifies the signed Ed25519 envelope before deriving the internal authenticated flag and submitting it to the existing SQLite registry. The registry enforces topology/incarnation, freshness and monotonic sequence checks. Tests are in `tests/watchdog-heartbeat-receiver.test.mjs`; design/research/limitations are in `docs/architecture/WATCHDOG_AUTHENTICATED_INGRESS.md`. Do not mark CI-verified until Push and PR checks for the final code commit both pass. No TLS/mTLS deployment, Vault adapter, atomic security audit ledger, daemon deployment or recovery authority is implied.


## O2-8b implementation status — 2026-12-27

The per-agent 0–100 authority requirement now has an initial durable backend policy slice: numeric tier mapping, hard 0% deny, owner-scoped SQLite profiles, revision-checked grant/revoke/deny/percentage mutations and append-only audit triggers. See `src/security/agent-permission-authority.ts`, `tests/agent-permission-authority.test.mjs` and `docs/architecture/AGENT_AUTHORITY_STORE.md`.

This is not yet a production owner-authentication/control-plane API, UI slider, universal PEP enforcement, credential broker or Android device-control implementation. The trusted owner context is an input contract for future server-side authentication middleware; it is not self-authenticating. Final CI status must be taken from the Push and PR runs for the final O2-8b documentation commit, not inferred from an earlier implementation commit.


O2-8b final CI evidence: code commit `54649e93a2c99b464952bc4da28e0115f9a9919b` passed Push run `52020598183` and PR run `52020605070`, both with 194/194 domain tests, TypeScript typecheck and production build. Subsequent commits in this documentation reconciliation update only the evidence/status text; their CI must be checked separately before claiming the final branch head is green.
