# Watchdog Protocol and Per-Server Failure Domains

## Status

The first executable O2-7b protocol and durable registry slice is implemented in `src/scheduler/watchdog-protocol.ts` and `src/storage/watchdog-registry-store.ts`, with tests in `tests/watchdog-protocol.test.mjs` and `tests/watchdog-registry-store.test.mjs`.

- Protocol-only commit: `d9ea8fc534f78cb3c6d3415083ab6a1747738f98`; Push `52004728545` and PR `52004733584` — success.
- Protocol + durable SQLite registry commit: `d2d68207b6df99a28a7a6a89923a0c95865a3528`; Push `52004933243` and PR `52004936418` — success.
- Full registry test suite: Push `52004955314` and PR `52004960101` — success; 138 passed, 0 failed; TypeScript typecheck and production build passed.

This is **not** a deployment of two running watchdog services. It is a pure, fail-closed topology and heartbeat protocol that later host adapters, durable storage and the wake controller can consume. Heartbeat sequence watermarks are supplied by the caller and must be persisted by the future receiver/store integration before production use.

## Reference review and selected pattern

### Reference A — Kubernetes node heartbeats and leases

Kubernetes documents a per-node Lease used as a lightweight heartbeat, separate from full Node status updates. The control plane's node controller marks an unreachable node `Unknown` before later eviction; lease/heartbeat expiry is not treated as instantaneous proof that the host is dead.

References:
- https://kubernetes.io/docs/concepts/architecture/leases/
- https://kubernetes.io/docs/concepts/architecture/nodes/
- https://kubernetes.io/docs/reference/node/node-status/

**Adopted:** one independently identified heartbeat stream per guard instance; monotonic sequence number; explicit freshness window; unknown/stale is a distinct observation, not a dead-process conclusion; pair status is computed per managed server.

**Not copied:** Kubernetes API objects, control-plane code or its eviction behavior. Toloou has its own TypeScript contracts and will later bind them to its own durable receiver and host adapters.

### Reference B — AWS Well-Architected fault isolation and failure management

AWS Well-Architected describes fault isolation as limiting a failure to a defined boundary, recommends multiple independent isolation boundaries, and requires recovery/failover to be tested. Its failure-management guidance warns against overly sensitive failover decisions and calls for monitoring both the recovery resource and recovery progress.

References:
- https://docs.aws.amazon.com/wellarchitected/latest/framework/rel10.html
- https://docs.aws.amazon.com/wellarchitected/latest/framework/rel-failmgmt.html
- https://docs.aws.amazon.com/wellarchitected/latest/framework/rel_withstand_component_failures_failover2good.html

**Adopted:** declare process, host, credential, network-path and power failure domains; explicitly report shared domains; distinguish healthy, degraded, unknown and failure-suspected states; never authorize recovery solely from heartbeat observations.

**Not copied:** AWS service architecture, proprietary implementations or cloud-specific APIs. Toloou's topology assessment is provider-neutral and includes physical power and owner-rest constraints.

### Supporting existing host boundary — systemd

The already implemented O2-7a Linux adapter uses systemd for OS-level process observation and allowlisted service start. It remains a host-level confirmation layer; it is not one of the independent watchdog pair members by itself.

Reference: https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html

## Protocol design

### Per-server guard pair

Every managed server must register at least:
1. one `model_guard` (offline-capable analysis/diagnostic role); and
2. one `robot_service_guard` (bounded host/service observation and permitted control role).

The pair is per managed server, not two guards for the whole deployment. Each registration has a unique server ID, guard ID, process incarnation ID and declared failure-domain identity.

### Declared failure domains

Each manager/guard declares five identities:
- `processId`
- `hostId`
- `credentialDomainId`
- `networkPathId`
- `powerDomainId`

The topology is `ready` only when both guard roles are enabled, identities are unique, and neither guard shares any of these declared domains with the manager or the other guard. Missing roles are `incomplete`; co-location/shared domains are `degraded`; duplicate identities/roles are `invalid`. This makes a false claim of independence visible rather than silently accepting two processes on one host as two independent watchdogs.

### Heartbeat identity and freshness

A heartbeat carries server ID, guard ID, process incarnation ID, role, monotonic sequence, canonical UTC observation time, health state and an authentication result from the trusted transport adapter. The protocol:
- accepts only the exact registered server/guard/instance/role tuple;
- rejects unauthenticated or malformed messages;
- rejects replay/out-of-order sequence numbers using receiver-side watermarks;
- marks stale or future timestamps unknown;
- returns accepted sequence values for the caller to persist atomically.

The `authenticated` flag is trusted adapter output, not a self-asserted security credential. The production transport must authenticate the sender and protect the message in transit. `SqliteWatchdogRegistryStore` now persists topology revisions, accepted heartbeats and monotonic sequence watermarks atomically. It rejects stale/future, unauthenticated, mismatched-incarnation and replayed messages. It does not implement cryptographic transport authentication; only a trusted adapter may set `authenticated: true`.

### Pair evaluation and owner control

- Two fresh healthy observations yield `healthy`.
- One unhealthy and one healthy yields `degraded`.
- Two fresh unhealthy observations yield `failure_suspected`, not proof of process death.
- Missing, stale, replayed, unauthenticated, conflicting or unknown observations yield `unknown`.
- A topology that is not fully isolated yields `topology_degraded`; health conclusions are withheld.
- `scheduled_rest` and `stopped` suppress evaluation before heartbeat processing.
- Every outcome returns `recoveryAuthorization: none`. No watchdog report can restart a process, override owner rest, replay work or authorize external side effects.

A future recovery controller must separately check owner policy, use a trusted host/service-manager observation for the exact process incarnation, apply durable backoff/restart budgets, reconcile in-flight work and audit the action. The current systemd adapter and worker recovery supervisor remain distinct from this pure protocol.

## Implementation and tests

Files:
- `src/scheduler/watchdog-protocol.ts`
- `src/storage/watchdog-registry-store.ts`
- `tests/watchdog-protocol.test.mjs`
- `tests/watchdog-registry-store.test.mjs`

The SQLite registry uses WAL and FULL synchronous mode, compare-and-swap topology revisions, per-server heartbeat rows, atomic sequence watermark updates and identity-bound heartbeat acceptance. Replacing a guard incarnation clears only that guard's old sequence watermark; unchanged guard instances retain their anti-replay watermark.

The test matrix covers:
- ready topology and missing per-server guard role;
- shared process, host, credential, network and power domains;
- duplicate guard/instance/role identities;
- authenticated fresh pair health;
- two unhealthy observations versus a single unhealthy observation;
- missing, stale, future and unauthenticated heartbeats;
- replay/out-of-order sequence rejection;
- scheduled rest and stopped suppression;
- refusal to infer health from a degraded topology;
- invalid input and bounds.

## Remaining O2-7b work

This slice does not yet:
- provision or run guard processes on separate hosts;
- authenticate messages cryptographically or establish transport channels;
- persist guard process lifecycle state beyond the declared topology and latest accepted heartbeat;
- send notifications or create audit events;
- integrate a full external recovery host/power controller;
- implement durable restart backoff/crash-loop protection (O2-7c);
- implement a real independent watchdog daemon or multi-host recovery.

Those are explicit follow-on items. No 20-day availability claim is made.
