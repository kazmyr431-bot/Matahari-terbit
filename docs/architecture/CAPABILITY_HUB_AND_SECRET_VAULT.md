# Capability Hub and Secret Vault Architecture

## Purpose
The Capability Hub is one of Toloou's core platform pillars and the central capability supply plane. It is not merely a project archive. It discovers, validates, provisions, versions and revokes the tools, connectors, skills, environments and services agents need. It is independent from agent repositories and from the secret vault.

The Hub must let agents discover, request, install, test, replace, upgrade, disable and remove capabilities through stable contracts and isolated lifecycle stages, without requiring unrelated core subsystems to be rewritten. Compatibility is established by contract and integration evidence, not assumed.

## Plane separation
- **Capability control plane:** catalog, manifests, policy checks, package lifecycle, dependency graph and entitlement decisions.
- **Execution plane:** isolated tool/connector processes and ephemeral environments.
- **Secret plane:** separate vault/KMS boundary and credential broker. No direct reads from agents, prompts, memory, project warehouse or ordinary logs.
- **Project plane:** central integration, review, preview and immutable delivery warehouse.
- **Governance plane:** agent feedback, performance review, complaint handling and owner-controlled succession process.

## Capability package contract
Every package must declare:
- immutable package ID, publisher identity, semantic version and signature;
- purpose, supported operations, input/output schemas and API contract version;
- requested permissions, secret scopes, network destinations and filesystem scopes;
- dependencies, compatibility matrix, resource quotas and estimated cost;
- sandbox profile, health checks, contract tests, integration tests and threat model;
- install, upgrade, migration, disable, uninstall and rollback procedures.

Unsigned or untrusted packages enter quarantine. Validate signature/provenance, dependency and license scans, malware checks, permission diff, sandbox behavior and independent review before promotion. A package being available in the catalog does not grant it to an agent.

## Discovery and provisioning lifecycle
1. Agent describes the task and missing capability.
2. Hub searches installed and approved packages, connectors, reusable skills and available lab resources.
3. Policy evaluates agent identity, mission, project, owner permissions, risk, budget and requested scopes.
4. If absent, Hub proposes a connector/package build or owner-approved installation.
5. Package is installed in isolated staging; contract/integration/security tests run.
6. A narrowly scoped, time-limited entitlement is issued to the requesting agent.
7. Runtime broker launches the capability and returns only the minimum required result.
8. Health, cost, usage and audit metadata are recorded; secret values are redacted.
9. Revocation disables future calls, expires credentials and terminates owned sessions according to policy.

Installing a connector and authorizing access to a specific account/data set are distinct approvals. For example, adding a GitHub connector does not automatically grant repository write access.

## Secret Vault — separate confidential room
- Deploy behind a distinct security boundary and identity policy, preferably separate service/process and storage account; keys protected by KMS/HSM or equivalent owner-controlled key boundary.
- Encrypt at rest and in transit; envelope encryption; rotation, expiry, revocation, backup and recovery drills.
- Credential broker issues short-lived, audience-bound credentials or performs signing/API calls without exposing raw values to agents.
- Secret references are opaque IDs. Agents receive operation results, not secret values.
- Redact secrets from logs, traces, prompts, screenshots, crash dumps, artifacts and telemetry.
- Audit who/what requested which secret scope, for which mission, when, and with what outcome; never audit the secret value.
- Owner recovery and break-glass access require strong authentication, explicit audit and notification.

## Agent feedback and manager succession ledger
- Append-only entries support criticism, grievances, incident reports, performance reviews, evidence, responses and proposals to replace an agent or manager.
- Each entry records author identity (or protected reporter token), timestamp, subject, mission, evidence references, conflict-of-interest declarations, review state and resolution.
- Agents may criticize leadership without retaliation. The system must not suppress criticism merely because it challenges the manager.
- A manager cannot erase complaints, rewrite audit history, revoke the reporter's unrelated access or unilaterally appoint itself permanent successor.
- Succession is governed by a written, predeclared owner policy: verifiable evidence thresholds, independent reviewers, conflict-of-interest checks, a response opportunity for the manager under review, reasoned decision records and an append-only audit trail.
- Secret ballots, majority votes, agent coalitions or a single agent's decision never independently authorize removal, suspension or replacement of the manager. A vote or coalition proposal is advisory evidence/input only, not a source of authority.
- Explicit owner confirmation is required for a manager change. The only exception is a narrowly scoped emergency succession procedure that the owner explicitly approved in advance, with defined triggers, limits, duration and subsequent review.
- No complaint or succession workflow may transfer owner identity, policy-root authority, Secret Vault ownership, audit integrity or emergency-stop control.

## Modular add/remove lifecycle
- Capabilities are isolated packages with stable, versioned APIs and explicit dependency declarations.
- Use semantic versioning, compatibility checks, schema migrations, feature flags, contract tests, integration tests and resource/network isolation.
- Before uninstall, compute reverse dependencies, active sessions, stored data and migration/backup needs. Refuse unsafe removal or stage a compatible replacement.
- Use canary rollout, health gates, rollback and immutable release records.
- The design goal is that adding/removing one capability does not require editing unrelated subsystems. This is guaranteed only where contracts and dependencies remain compatible; test evidence is required.

## Private self-evolution and internal dual environments

Toloou is a private, owner-controlled project. Public releases, public distribution and commercial product publishing are not assumed or required. Stable and Development are internal environments owned by the user.

### Two internal source/runtime environments

- **Stable/Production** continues serving active missions and projects.
- **Development/Staging** is an isolated working copy/runtime where Toloou inspects and changes its source, builds candidates, runs tests and receives independent review.
- Both environments must remain connected to one versioned source lineage with traceable commits, immutable baselines and explicit promotion records. They must not become two unmanaged forks with silent drift.
- A candidate is promoted internally only after policy checks, contract/integration/security tests, independent review, backup and a verified rollback path. Promotion is an internal cutover for the owner's private environment, not a public release.

### Target for capability growth without core releases

The architectural target is that approximately 98% of capability additions and changes can be delivered without publishing/updating the core runtime. This is a measurable target, not a guaranteed result.

The Capability Hub is the default path for low-risk, modular changes:
- skills and instructions;
- connectors and API integrations;
- tools and workflow packages;
- specialist agents and agent profiles;
- test environments and reusable development tools;
- independent UI modules and screens, loaded through stable UI extension contracts.

These packages must have versioned contracts, dependency declarations, least-privilege scopes, sandboxing where applicable, contract/integration/security tests, health gates, audit records and rollback. UI modules may extend approved navigation, views and forms but cannot replace owner identity, policy root, Vault ownership, audit integrity or emergency stop.

### High-risk core and infrastructure changes

Changes to the runtime kernel, scheduler trust boundary, storage protocol, permission model, secret boundary, audit integrity or host infrastructure must use the Development environment. The self-evolution engine must:
1. identify and explain the need;
2. inspect impact, dependencies and threat model;
3. build a candidate in an isolated development workspace;
4. run unit, contract, integration, security, recovery and compatibility tests;
5. obtain an independent reviewer result;
6. create a backup and verify rollback;
7. promote internally only under the owner's predeclared policy and required approvals;
8. monitor the new internal state and roll back on failed health gates.

The self-evolution engine and release controller must be outside the package they are evaluating. A capability cannot approve, sign or grant permissions to itself.

### Measurement

Track a rolling ratio:
- numerator: capability changes activated through Hub/UI modules without changing the core runtime;
- denominator: all accepted capability changes in the same period.

Report the ratio alongside risk class, failed attempts, rollback rate, security findings and excluded core changes. Do not count a core change as a Hub-only change merely because it was wrapped in a package.

## Phone-control capability request
An agent assigned to owner-phone operations requests a capability by purpose and exact operation. Hub verifies device ownership, Android version, supported APIs, policy and owner authorization, then provisions the appropriate adapter. It cannot grant an OS permission that Android does not expose. Device unlock must use the official system authentication UI and owner presence/approval; credentials must not be extracted, guessed, stored or bypassed.

## Acceptance criteria
- A new connector can be installed in staging without editing unrelated agent or scheduler code.
- Agent receives only explicitly granted operations and cannot read raw vault values.
- Secret rotation/revocation takes effect without rebuilding agent packages.
- Untrusted package remains quarantined and cannot access production credentials.
- Removing a capability detects reverse dependencies and safely blocks or migrates them.
- Agent criticism remains append-only and cannot be erased by the manager under review.
- Manager succession cannot change owner identity, policy root, vault ownership or audit integrity.
- Every install, entitlement, execution, secret broker call and revocation has an auditable record.

## Status
Architecture specification only. Implementation requires separate milestones for catalog/manifest, package sandbox, connector SDK, vault/broker, governance ledger, lab provisioning and modular lifecycle.

## Toloou Store — owner-facing catalog

The Toloou Store is the private owner-facing product surface for discovering and managing capabilities. It is related to, but not interchangeable with, the Capability Hub.

- **Store:** catalog, search, category pages, package detail, compatibility/cost/permission comparison, install/enable/disable/update/replace/uninstall/rollback UX inside the Toloou Android app.
- **Capability Hub:** backend supply plane that resolves packages, validates manifests and dependencies, provisions sandboxes/connectors/tools, runs lifecycle checks and activates or revokes capabilities.
- **Secret Vault:** separate secret boundary; Store and Hub display requested scopes and connection status, never raw secret values.
- **Agent repositories:** isolated source/workspaces belonging to individual agents/projects; not a package catalog.
- **Project Forge / Delivery Vault:** central project integration, QA, preview and immutable delivery artifacts; not the Store.

### Store package contract
Every listing must expose purpose, publisher/source, version, compatibility, dependencies, permissions/scopes, required accounts, cost/resource estimate, license/provenance/signature, sandbox/test status, health, limitations, changelog and rollback target. Installation never silently grants account/device/data permissions.

Unknown or untrusted packages begin quarantined. No package may silently gain permissions or raw Vault access by being installed.

### Owner-controlled lifecycle
Discover and inspect; evaluate source/compatibility/dependencies/permissions/cost/license/risk; install in isolated Development/Staging; connect accounts and grant scopes separately; run manifest/contract/integration/security/health tests; obtain independent review as required; promote internally to Stable under owner policy; monitor; update/replace/disable/uninstall/rollback with dependency and migration checks.

The Store is private and owner-controlled. Public distribution and third-party marketplace behavior are not assumed. The Android app is the management surface; heavy provisioning and testing may execute on backend workers.

**Status:** Product/architecture requirement. Store UI, catalog API and lifecycle runtime remain unimplemented until code and CI evidence exist.
