# Agent Permission Profiles and Device Authority

## Status
O2-8a is the first executable policy-engine slice. It does not yet persist profiles, expose the Android owner UI, broker real credentials or connect every tool/device adapter to enforcement. Those are separate integration tasks.

## Product decision
Every agent has an independent owner-controlled profile, configurable from very limited to broad delegated autonomy. The owner can add or deny individual capabilities per project/resource, set expiry and inspect effective access. New agents default to Minimal. Explicit deny overrides profile defaults and grants.

| Level | Intended access |
|---|---|
| Minimal | Read-only assigned workspace/browser data |
| Limited | Minimal plus browser navigation and read-only internet |
| Standard | Normal project work inside isolated workspace |
| Expanded | Project work plus selected internet-write and phone read scopes |
| Autonomous | Broad routine task execution with separately granted device/messaging/social scopes |
| Owner-delegated | Broadest ordinary agent autonomy within explicit delegated scopes; never owner/root authority |

Profiles are convenience presets, not a single unrestricted root switch. Exact resource scopes, project membership, expiry, OS permission state and risk approval still apply.

## Enforcement model
- A policy enforcement point checks every tool call, connector action, file access, browser action and device operation immediately before execution.
- Identity comes from trusted runtime context, never model-supplied claims.
- Authorization combines profile, agent identity, project membership, permission, resource ID, explicit grants/denies, expiry and platform permission state.
- Unknown, malformed, expired or unavailable policy denies sensitive actions.
- Only the owner control plane issues grants. An agent/model cannot edit its own profile, approve its own request or alter policy, secrets, audit or owner-control roots.
- Explicit deny wins. A denied action returns a structured reason; it cannot silently retry with a more privileged identity.
- Permission changes increment a version, are audited and revoke active delegated credentials/sessions where supported.

## Android phone boundary and background continuity
Toloou should expose the widest legitimate non-root functionality: separate scopes for contacts, SMS, calls, media, camera, microphone, location, notifications and settings. Android app-level permissions are prerequisites only; each agent also needs its own Toloou grant.

Android runtime prompts, special access, default-handler requirements, foreground-service rules, background-start limits, battery policies and OS revocation remain authoritative. Toloou cannot promise to bypass Android force-stop, permission revocation, user/OS termination or device power-off. Instead it must:
- use WorkManager for deferrable durable jobs and eligible foreground services for user-noticeable ongoing work;
- persist missions/checkpoints independently from the UI process;
- resume/reconcile work when Android next permits execution;
- explain battery/background settings and their trade-offs;
- use a separate always-on host for continuity while the phone is powered off or unavailable;
- never hide execution, suppress required notifications, evade user controls or silently re-enable revoked permissions.

The owner and OS retain the ability to pause, stop and revoke access. Agent autonomy must never remove the owner's emergency stop.

## Sensitive actions
SMS sending, call initiation, camera/microphone/location access, social publishing, email sending, payments, secrets and privileged administration require the matching scope plus request-bound approval or a separately configured, explicit and audited bounded standing delegation where appropriate. Finance payments, policy mutation, secret administration, audit deletion and owner-control operations are never granted by an agent level.

Broad autonomy may pre-authorize bounded routine classes with destination, budget, time window, rate, recipient/resource allowlist and reconciliation policy. No standing grant can authorize an agent to rewrite the policy root or disable owner controls.

## Required owner UI
Per agent: current level; effective permissions; project/resource scope; device permission status and grant source; reason for allow/deny; expiry, last use/change and grantor; pending approvals; pause/revoke/quarantine/stop controls; audit history.

## Acceptance tests
- New agents default to Minimal; all six profiles behave as documented.
- Owner grants are resource-scoped and expire; explicit denies override all grants.
- Agent/project isolation holds at every level.
- Android device scopes fail closed unless the OS permission is currently granted.
- Sensitive actions require exact request-bound approval.
- Model output cannot alter trusted identity, profile, approval or policy.
- Policy outage/malformed data denies sensitive operations.
- Revocation blocks subsequent actions and invalidates delegated credentials.
- Background execution never bypasses Android user/OS termination controls.

## Independent design references
- OWASP Authorization Cheat Sheet: least privilege, deny-by-default, per-request checks, object-level scopes and authorization tests. https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html
- Android Developers, Request runtime permissions: Android may revoke permissions and terminate the app process. https://developer.android.com/training/permissions/requesting
- Android Developers, Background tasks: use supported background-work APIs and respect execution limits. https://developer.android.com/develop/background-work/background-tasks

These sources inform trust boundaries and test criteria; no source code or UI is copied.


## CI evidence
Implementation commit e0028de062f60f0da3b3ee7e8ecc8420effe654f passed:
- Push run 52017857914: success; 184 domain tests passed, 0 failed; TypeScript typecheck and production build succeeded.
- Pull Request run 52017864027: success; 184 domain tests passed, 0 failed; TypeScript typecheck and production build succeeded.

The evidence verifies the deterministic in-memory policy engine and its tests only. It does not claim persistent grants, authenticated owner UI, full tool enforcement, Android native integration or live-device background reliability.
