# Toloou Store — Owner-Facing Capability Catalog

## Purpose

Toloou Store is the private, owner-facing catalog and management surface for capabilities that can be added to the Toloou platform. It is a required product area in the Toloou Android app. It is not a public marketplace by default and does not imply public distribution, third-party sales or a dependency on an external store.

The Store is the product experience; the Capability Hub is the backend supply and lifecycle plane.

## Explicit system boundaries

| System | Responsibility | Must not be confused with |
|---|---|---|
| Toloou Store | Discover, evaluate, compare and manage capability packages | Runtime provisioning engine |
| Capability Hub | Resolve, validate, provision, test, activate, update, revoke and roll back packages | Owner-facing catalog UI |
| Secret Vault | Store and broker secrets with least privilege and rotation | Store credentials or agent memory |
| Agent repository/workspace | Isolated code, files and work history for one agent/project | Shared package catalog |
| Project Forge / Delivery Vault | Integrate projects, run QA, create previews and preserve immutable delivery artifacts | Capability Store |

## Catalog scope

The catalog may include specialist agents, profiles and role packs; skills, instructions and knowledge packs; tools, connectors, API integrations and service adapters; workflow templates, node/integration packs and reusable automations; test/debug/security tools and labs; development environments, libraries, templates and UI modules; and approved internal services.

The catalog must support search, category filters, compatibility filters, version history, installed/available views, update notices, health status and dependency impact.

## Package detail and trust metadata

Every package listing should disclose purpose, capabilities and limitations; publisher/source, package identity, version and changelog; supported Toloou/API/runtime and Android versions; dependencies and reverse dependencies; requested permissions, scopes, device/account/data access and why each is needed; required external accounts and connection state; resource and cost estimates, quotas and operational constraints; license, provenance, signature and integrity status; sandbox/test results, security findings and reviewer status; health, last validation, compatibility and rollback version.

Unknown or untrusted packages begin quarantined. No package may silently gain permissions or raw Vault access by being installed.

## Owner-controlled lifecycle

1. Discover and inspect the listing.
2. Evaluate source, compatibility, dependencies, permissions, cost, license and risk.
3. Install into isolated Development/Staging or a package sandbox.
4. Connect required accounts separately and grant explicit least-privilege scopes.
5. Run manifest, contract, integration, security and health tests.
6. Obtain independent review where required by risk policy.
7. Activate or promote internally to Stable under the owner's predeclared policy.
8. Monitor health, versions, dependency changes and security advisories.
9. Update, replace, disable, uninstall or roll back with dependency and data-migration checks.

Uninstall must calculate reverse dependencies, active executions, retained data and migration needs. Unsafe removal must be blocked or require a compatible replacement/backup plan.

## Android-first product requirement

The owner must be able to browse and manage the Store from the Toloou Android app. The app should expose catalog browsing, package details, permission review, install/update status, activation controls, health, history and rollback. Heavy package resolution, build and testing can execute on backend workers; the app remains the control and observability surface.

The Store and Hub must use stable, versioned contracts so adding a package does not require unrelated core changes where compatibility permits. This supports the broader measurable goal of delivering approximately 98% of capability changes without updating the core, but it is not a guarantee.

## Security and governance

- Store is private and owner-controlled.
- Installation is not authorization to access external accounts, devices or data.
- Secrets remain in the Secret Vault and are injected by a credential broker only at execution time.
- Package code is untrusted until validated and sandboxed.
- Package cannot change owner identity, policy root, Vault ownership, audit integrity or emergency stop.
- All install, permission, activation, update, disable, uninstall and rollback actions are audited.
- No public publishing or distribution is assumed.

## Acceptance criteria

- A package can be discovered and inspected without installation.
- Compatibility, dependencies, permissions, cost and provenance are visible before install.
- Untrusted/incompatible packages are quarantined or rejected.
- Permission grants are separate from package installation.
- A package can be installed in staging, tested, activated, monitored, updated and rolled back.
- Unsafe uninstall is blocked with a clear dependency explanation.
- Store state and controls are accessible from the Android app.
- Store, Hub, Vault, agent repos and Project Forge remain separate services/bounded contexts.

## Status

Architecture/product specification only. Store UI, catalog service, package registry, lifecycle orchestration and backend integration remain unimplemented until code, acceptance tests and CI evidence demonstrate them.
