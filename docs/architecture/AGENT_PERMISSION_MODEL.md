# Agent Permission Profiles and 0–100% Device Control Architecture

## Status and scope

This is the canonical product architecture for per-agent authority and phone/device control. O2-8a implemented only the first deterministic, in-memory policy-evaluation slice. This document specifies the intended complete architecture; it does not claim that persistent policy storage, the owner UI, all enforcement adapters or full Android control are already implemented.

## Core product decision: independently configurable 0–100% authority

Every agent receives its own owner-controlled authority setting from **0% to 100%**. The owner can set a percentage for each agent and can further override individual capabilities, resources, projects and devices. The percentage is a convenient autonomy preset, not a replacement for explicit permissions or the capability matrix.

- **0% — Disabled / no operational authority:** the agent cannot operate tools or devices; it may only be visible as an identity or receive a task without executing it.
- **1–19% — Minimal:** narrowly scoped read-only access to explicitly assigned information.
- **20–39% — Limited:** read-only work plus selected navigation and low-risk actions.
- **40–59% — Standard:** ordinary execution in its isolated workspace and explicitly assigned project resources.
- **60–79% — Expanded:** broader project execution and selected write/device capabilities.
- **80–99% — Autonomous:** high autonomy across the capabilities individually delegated by the owner, including bounded routine actions without repeated prompts.
- **100% — Full owner-delegated operational control:** the agent may use **all capabilities that the owner has explicitly delegated and that the device, OS, connected services and applicable policies actually expose**, with the broadest configured autonomy and no unnecessary per-action confirmation for pre-authorized routine work. This is the maximum agent setting; it is not ownership of the device and does not override the owner's emergency stop, OS security, third-party authorization, law, policy root or explicit denies.

The six existing named profiles remain convenient presets and map approximately to the ranges above: Minimal (1–19), Limited (20–39), Standard (40–59), Expanded (60–79), Autonomous (80–99), Owner-delegated (100). The owner may choose any integer from 0 through 100; the named profiles do not restrict the slider to six steps.

**Important distinction:** 100% means maximum practical control within the full set of supported and owner-authorized operations. It must not be marketed as guaranteed literal control over every Android function. Some operations are inaccessible to ordinary apps, require OS-mediated confirmation, require a default-handler role or special permission, or are blocked by device policy. Toloou must show those gaps clearly rather than pretending they can be bypassed.

## Authority model and precedence

The effective decision is computed per action, not from the percentage alone. The authorization input includes trusted agent identity, owner-selected percentage, capability, project, resource/device, explicit grant and deny, expiry, risk class, budget, Android permission/role state, connector scope and current owner-control state.

Precedence, from strongest to weakest:

1. Owner emergency stop, global/device pause and explicit owner revocation.
2. Immutable platform/security boundaries and applicable law/service-provider restrictions.
3. Explicit deny and quarantine.
4. Required approval gates for sensitive or irreversible actions.
5. Exact owner-issued grants, including resource, purpose, duration and budget limits.
6. Percentage-derived profile defaults.
7. Default deny when information is missing, stale, malformed or unavailable.

A higher percentage never silently creates a missing Android permission, special role, credential, service scope or owner grant. Agents cannot raise their own percentage, grant themselves capabilities, approve their own requests, modify policy roots, disable audit or weaken the owner's stop controls. Delegation to a child agent cannot exceed the delegating agent's effective authority.

## Capability matrix

The owner UI must expose separate on/off and scope controls for each capability family; percentage is only the broad autonomy preset.

| Capability family | Granular controls |
|---|---|
| Screen and UI | observe screen, accessibility tree, tap, swipe, type, launch/switch apps, interact with notifications |
| Apps and settings | open/close supported apps, change permitted settings, manage supported app workflows |
| Files and media | browse/read/create/edit/delete selected files, import/export, photos and media access |
| Communications | read/send SMS, call history, initiate/answer calls where supported, contacts, email and messaging connectors |
| Sensors and capture | camera, microphone, location, clipboard and nearby-device access, each separately granted |
| Network | Wi-Fi/mobile status where exposed, tethering/hotspot controls where officially supported, approved network requests |
| Device administration | battery/status information, app management and other settings only where Android exposes an authorized API/role |
| Online accounts | browser sessions, social accounts, publishing, comments and messages, each bound to a separate connector/account scope |
| Development | terminal, Git, repositories, build tools, CI, isolated Linux/VM/container and test devices |
| Money and commitments | quotes, purchases, payments, contracts and external commitments with separate risk, budget and approval policies |
| Agent/platform administration | create/manage agents, projects, workflows and modules; policy, vault, audit and owner-root controls remain separately protected |

For every row the owner can inspect: requested, granted, effective, unavailable, denied, OS-blocked or awaiting approval. The UI must explain *why* a capability is unavailable and the legitimate route to enable it, where one exists.

## Reference architecture

1. **Owner Control Plane:** authenticated owner UI/API for setting 0–100%, per-capability grants, explicit denies, expiry, budget, project/device scope, pause, revoke and emergency stop.
2. **Policy Store:** durable, versioned storage for owner-issued profiles and grants. Writes use optimistic concurrency/revision checks; revocation is immediate for subsequent actions.
3. **Policy Decision Point (PDP):** deterministic service computes the effective decision from trusted runtime identity and current policy. Model output is untrusted input, never an authorization claim.
4. **Policy Enforcement Points (PEPs):** mandatory checks immediately before every tool call, browser action, connector request, file operation, terminal command and device action. No adapter may be called around the PEP.
5. **Capability Adapters:** isolated adapters for Android Accessibility, public Android APIs, intents, ADB/Shizuku where deliberately configured, browser, connector, files, terminal and virtual devices. Each adapter reports its real supported-operation matrix and platform prerequisites.
6. **Credential Broker:** issues short-lived, narrowly scoped credentials to adapters; agents do not receive vault master secrets.
7. **Audit Ledger:** append-only records of grant changes, authorization decisions, approvals, action receipts, failures and revocations. Audit integrity cannot be modified by an agent.
8. **Device Companion:** receives authenticated, scoped commands, checks local grant and OS permission state, executes only supported actions and returns verifiable results. It cannot elevate authority or conceal actions.
9. **Health and Recovery:** durable mission/checkpoint handling, supported Android background APIs and a separate always-on host for continuity when the phone is unavailable.

The control plane, PDP, audit and emergency stop must remain independent of the connected AI model. A model outage must not erase permissions or remove the owner's ability to stop agents.

## Android: maximum practical non-root control and truthful limits

The product goal is the widest reliable control available on the owner's device without requiring root. The implementation should combine supported Android APIs, Accessibility where appropriate, intents/deep links, companion services and explicitly configured ADB/Shizuku bridges when supported. Adapter choice must be based on a tested device/API/operation matrix, not promises of universal control.

- Request runtime permissions and special access through official Android flows; explain the purpose before prompting.
- Use WorkManager for deferrable durable work and eligible foreground services for user-noticeable ongoing work.
- Persist missions/checkpoints outside the UI process and resume/reconcile when Android next allows execution.
- Respect default SMS/dialer/assistant roles, notification visibility, background-start restrictions, battery policy, app sandboxing and manufacturer-specific limits.
- If an operation requires a system confirmation, show it and wait; do not simulate owner consent.
- Do not bypass lock-screen authentication, exploit vulnerabilities, hide execution, suppress required notifications, evade force-stop, silently re-enable revoked permissions or prevent the owner/OS from stopping the app.
- Force-stop, permission revocation, OS termination and device power-off cannot be defeated by an app-level agent. An independent always-on host is required for continuity while the phone is unavailable or powered off.

The owner can choose 100% delegated authority, but cannot make unsupported OS operations available merely by moving the slider to 100%. The app must distinguish a Toloou policy denial from an Android/platform limitation and show the appropriate supported remedy.

## Routine autonomy versus sensitive actions

At 80–100%, agents should perform pre-authorized routine work without asking the owner repeatedly. The owner can configure bounded standing delegation by action class, allowed targets, recipients, time window, rate, budget and rollback/reconciliation policy.

Actions such as payments, purchases, contract acceptance, public publishing, bulk messaging, destructive deletion, credential administration and changes to security policy require separate explicit grants and risk/approval rules. A standing delegation may cover a bounded routine class only when the owner deliberately configures it. No percentage grants owner identity, master secrets, policy-root mutation, audit deletion or removal of the emergency stop.

## Revocation, pause and failure behaviour

- Owner pause/stop/revoke takes precedence over agent autonomy and must be reachable independently of the model.
- Revocation increments policy revision, blocks subsequent actions and invalidates active delegated sessions/credentials where supported.
- A policy-store/PDP outage, stale revision, invalid identity or malformed request fails closed for sensitive operations.
- A long-running action checks cancellation/revocation at safe boundaries; external side effects use idempotency/reconciliation where possible.
- Every action produces an auditable decision and result; a requested action is never reported as successful without adapter evidence.

## Required owner experience

For each agent, provide:
- A 0–100% slider and exact numeric entry, with 0%, 50% and 100% clearly explained.
- Named presets as shortcuts, plus custom percentage.
- Per-capability toggles and scopes for each device, project, account and resource.
- Separate allow/deny rules, expiry, budget, rate and standing-delegation limits.
- A live effective-access view with grant source, OS prerequisites, reason for denial and last use.
- Pending approval inbox, action receipts, audit history and policy revision.
- Immediate pause, revoke, quarantine and emergency stop.
- A preview/dry-run showing what the selected percentage would permit before saving.

## Acceptance tests for the complete architecture

- Every integer from 0 to 100 produces deterministic, documented baseline behaviour; 0 executes no tools and 100 reaches only the maximum owner-delegated scope.
- Per-agent settings are independent; one agent cannot inherit another's grants or raise its own level.
- A percentage change cannot bypass explicit deny, missing owner grant, project/resource isolation, budget, approval or platform permissions.
- Every tool/connector/file/browser/terminal/device path is enforced by a PEP; tests prove there is no unguarded adapter route.
- Android operations are checked against actual runtime permission, special role, device API and adapter support.
- Unsupported or OS-blocked operations are reported distinctly and never falsely marked successful.
- Owner stop/revoke blocks the next action even at 100%; agents cannot disable or override it.
- Policy outage, stale revision, malformed request and unknown identity fail closed.
- Bounded standing delegation enforces target, time, rate, budget and action class.
- Revocation invalidates sessions/credentials and is recorded in append-only audit.
- Background work uses supported APIs and never evades user/OS termination controls.
- Physical-device tests cover a documented matrix of Android versions, manufacturers, permissions and operations before any coverage percentage is claimed.

## Current implementation status

O2-8a implemented six named profile presets and a deterministic in-memory evaluator in `src/security/agent-permissions.ts`, with tests in `tests/agent-permissions.test.mjs`. It is **not** yet a 0–100 slider, durable owner-controlled permission service, complete PEP wiring or Android device-control implementation.

Remaining implementation slices include: numeric authority model and capability matrix; SQLite durable policy/grant store; authenticated owner grant/revoke control plane; complete enforcement wiring; credential broker and audit integration; owner UI; Android companion adapters; device/API compatibility tests and background/recovery validation.

## Independent design references

- OWASP Authorization Cheat Sheet: least privilege, deny-by-default, per-request checks, object-level scopes and authorization tests. https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html
- Android Developers, Request runtime permissions: Android may revoke permissions and terminate the app process. https://developer.android.com/training/permissions/requesting
- Android Developers, Background tasks: use supported background-work APIs and respect execution limits. https://developer.android.com/develop/background-work/background-tasks

These references inform security boundaries and test criteria; no source code or UI is copied.

## O2-8a CI evidence

Implementation commit `e0028de062f60f0da3b3ee7e8ecc8420effe654f` passed:
- Push run `52017857914`: success; 184 domain tests passed, 0 failed; TypeScript typecheck and production build succeeded.
- Pull Request run `52017864027`: success; 184 domain tests passed, 0 failed; TypeScript typecheck and production build succeeded.

This evidence verifies the original deterministic in-memory policy engine and its tests only. It does not verify the 0–100% architecture, persistent grants, authenticated owner UI, full tool enforcement, Android native integration or live-device background reliability.


## O2-8b implementation update — numeric authority and durable owner policy

The numeric authority model now has an initial backend implementation in `src/security/agent-permission-authority.ts`:
- Every integer 0–100 maps to the documented tier; 0% is a hard execution deny, including when a profile contains a grant.
- The SQLite store persists owner-scoped profiles, revisions and policy audit events; mutations use optimistic compare-and-swap and atomic transactions.
- Owner-only reads/mutations require a `VerifiedOwnerContext` supplied by trusted server-side authentication middleware. This library does not authenticate sessions itself.
- Scoped grant, revoke, explicit deny and access percentage changes are recorded with the profile revision. SQLite triggers reject audit row updates/deletes at the application database layer.
- The existing evaluator now rejects grants whose `grantedAt` is later than the action's evaluation time.

Tests are in `tests/agent-permission-authority.test.mjs` and `tests/agent-permissions.test.mjs`. Full implementation boundaries and SQLite deployment constraints are in `docs/architecture/AGENT_AUTHORITY_STORE.md`.

**Scope warning:** This is a durable policy-domain library, not a deployed owner-authentication service or UI. No claim is made that every runtime tool/connector/device operation is already enforced through a PEP. Login/session/MFA/CSRF, UI slider, complete adapter enforcement, credential broker, cryptographic audit anchoring and Android companion/device integration remain future work. CI verification succeeded on final code commit `54649e93a2c99b464952bc4da28e0115f9a9919b`: Push run `52020598183` and PR run `52020605070` both passed 194/194 domain tests, TypeScript typecheck and production build.
