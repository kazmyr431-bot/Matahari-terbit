# Durable Scheduler, Occurrences and Wake-up

## Status
- Substep 5A (durable schedule/control configuration): completed and CI-verified.
- Substep 5B (deterministic interval planning and atomic due-occurrence claims): implementation added; CI verification pending until the branch checks finish.

## 5A — Durable configuration
- `ScheduledWorkflow` pins project, workflow, immutable workflow version, JSON input, interval and next UTC due instant.
- Interval cadence is elapsed milliseconds. `timezone` is metadata only; no calendar wall-clock recurrence is calculated.
- Global control stores enabled + manual/automatic mode. A fresh database defaults to disabled/manual.
- SQLite uses WAL, synchronous FULL, versioned migrations and optimistic revisions.

## 5B — Deterministic planning and atomic claims
- `planIntervalOccurrence` is a pure function: it uses the stored `nextRunAt` cursor and supplied UTC `now`; it reads no system clock.
- One scheduler tick claims at most one occurrence per schedule. A late schedule advances by exactly one interval from its previous scheduled instant, so missed intervals are caught up gradually rather than emitted as a burst.
- The occurrence pins project/workflow/version/input and derives a stable occurrence ID and idempotency key from the scheduled instant.
- Claiming and advancing the schedule cursor happen in one SQLite `BEGIN IMMEDIATE` transaction. The unique occurrence ID prevents duplicate claims across connections.
- Claims have bounded leases. An expired lease can be reclaimed by another worker with the same occurrence/idempotency key and an incremented attempt counter.
- No claim is created or reclaimed unless global control is enabled and mode is automatic. Schedule enabled status is also required.
- Existing 5A databases migrate from schema v1 to v2 without recreating schedule/control tables.

## Boundaries and safety
- Claiming is not dispatch: no workflow is executed and no brain is woken by this substep.
- The current claim record is leased and reassignable after expiry; a later dispatcher must settle/reconcile outcomes before treating external work as complete.
- Stable idempotency keys help prevent duplicate effects but cannot guarantee exactly-once behavior in external systems.
- No long-running timer daemon, heartbeat, watchdog, worker pool, manual trigger API or calendar recurrence is included.
- The brain is intended to direct ordinary operations through scoped tools and policy; the owner retains final authority over policy, budgets, permissions, approvals and emergency stop.

## Acceptance
- Pure deterministic due-time planning.
- Global disabled/manual controls block claims.
- Atomic schedule cursor advancement + unique occurrence insert.
- Independent connections cannot claim the same occurrence twice.
- Lease expiry reclaims the same occurrence identity and idempotency key.
- Workflow version and input are pinned in the occurrence snapshot.

## Next
Substep 5C should add a durable dispatcher boundary and occurrence settlement/reconciliation before a long-running scheduler daemon or brain wake-up is introduced.
