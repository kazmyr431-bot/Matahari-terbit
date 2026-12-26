## Status
- Substeps 5A, 5B, 5C, 5D-1, 5D-2 and 5D-3: completed and CI-verified.
- O2-1 (bounded one-shot worker-pool batch): completed and CI-verified.
- O2-2 (lifecycle-managed serialized loop): completed and CI-verified.
- O2-3a (durable occurrence lease-renewal primitive): completed and CI-verified.
- O2-3b (periodic worker heartbeat): completed and CI-verified.
- O2-3c (cooperative cancellation on deterministic lease conflict): completed and CI-verified.
- O2-4a/4b (expired lease inventory and pure assessment): completed and CI-verified.
- O2-5 (durable global concurrency/backpressure): completed and CI-verified.
- O2-6b (durable worker registry/lifecycle): completed and CI-verified.
- O2-6c (worker recovery supervisor coordinator contract): completed and CI-verified on commit 4295cef29b3673aad1c30903d1feceadac25c32f (Push #320 / PR #321); docs synchronized on 26f7bd56759f0516608a5d21666786b314f0e4d2 (Push #323 / PR #324).
- O2-7 (independent manager watchdog and host-level recovery): planned; not implemented.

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

## 5C — Durable dispatch boundary and reconciliation
- A claimed occurrence must cross an explicit durable claimed-to-dispatching transition before a dispatcher may invoke the workflow executor.
- Only the current lease owner may begin dispatch or settle the occurrence; dispatch start requires automatic mode to remain enabled and the lease to remain valid.
- Settlement records succeeded or failed. If the executor outcome is uncertain, it records reconciliation_required; uncertain work is never treated as safe to replay.
- An expired claim that never crossed the dispatch boundary may be reclaimed with the same occurrence/idempotency identity.
- An expired dispatching lease is quarantined as reconciliation_required, not handed to another worker.
- Unresolved claimed, dispatching or reconciliation-required work blocks a later occurrence for the same schedule, preventing overlap.
- Existing schema-v2 databases migrate to schema v3 by adding occurrence state and schedule ownership columns; existing occurrence rows default to claimed and their schedule IDs are recovered from the stored snapshots.

## Boundaries and safety
- Claiming is not dispatch: no workflow is executed and no brain is woken by this substep.
- A claim is reassignable only before the durable dispatch boundary. Once dispatch starts, an expired lease is ambiguous and requires reconciliation.
- Stable idempotency keys help prevent duplicate effects but cannot guarantee exactly-once behavior in external systems.
- O2-1 adds a one-shot bounded worker-pool batch; it does not provide a long-running timer daemon, heartbeat, watchdog, manual trigger API or calendar recurrence.
- The brain is intended to direct ordinary operations through scoped tools and policy; the owner retains final authority over policy, budgets, permissions, approvals and emergency stop.

## Acceptance
- Pure deterministic due-time planning.
- Global disabled/manual controls block claims.
- Atomic schedule cursor advancement + unique occurrence insert.
- Independent connections cannot claim the same occurrence twice.
- Lease expiry reclaims the same occurrence identity and idempotency key.
- Workflow version and input are pinned in the occurrence snapshot.
- Only the lease owner can cross the dispatch boundary and settle.
- Expired dispatching work is quarantined, never automatically replayed.
- Unresolved work prevents overlapping occurrences for the same schedule.

## 5D-1 — Bounded dispatcher adapter (completed and CI-verified)
- `dispatchSchedulerOccurrence` crosses the existing durable dispatch boundary and hands the pinned project/workflow/version/input to `executeDurableWorkflow`.
- The scheduler occurrence id determines a stable execution ID; the occurrence idempotency key is passed to the execution store/runner.
- The actual execution ID returned by the durable runner is persisted on the occurrence. SQLite schema v4 adds the nullable execution reference while preserving earlier occurrence snapshots.
- Terminal runner success settles the occurrence as succeeded; terminal failure/cancellation settles it as failed.
- Any uncertain runner outcome is quarantined as reconciliation_required. The dispatcher does not automatically invoke the runner a second time.
- This is a bounded callable adapter, not a daemon, worker pool, automatic recovery loop or brain wake-up service.

## Boundaries and safety (5D-1)
- The workflow definition resolver must return the exact pinned workflow id and immutable version id; mismatches are rejected before runner execution.
- The dispatcher relies on the durable execution store's atomic scoped idempotency key and stable execution ID.
- If the runner outcome is ambiguous, operator/owner reconciliation remains necessary; no exactly-once guarantee is made for external side effects.
- Explicit reconciliation actions, execution-reference repair after process interruption, and durable scheduler-to-runner recovery remain follow-up work.

## 5D-2 — Read-only reconciliation inspection (completed and CI-verified)
- `ExecutionStore.findByIdempotencyKey(projectId, workflowId, key)` provides a scoped lookup across terminal and non-terminal records; SQLite enforces uniqueness for that scope.
- `inspectSchedulerReconciliation` inspects quarantined occurrences, preferring the persisted execution reference and falling back to the scoped idempotency key when the reference was lost between runner creation and scheduler persistence.
- A candidate is accepted only when project, workflow, immutable workflow version, idempotency key and JSON input all match the pinned occurrence.
- Results distinguish matched terminal, matched in-progress, missing execution and mismatched execution; recommendations are advisory.
- Inspection is read-only: it never settles scheduler rows, resumes a runner, retries a handler or assumes an external side effect did not occur.

## Boundaries and safety (5D-2)
- Missing or mismatched execution records require manual review before any retry; absence from the execution store is not proof that an external side effect did not occur.
- Terminal matches may be used by a later explicit, lease-independent owner-authorized settlement step; this substep does not mutate occurrence state.
- In-memory execution lookup is process-local and not suitable for production recovery; durable reconciliation requires the SQLite or another durable adapter.


## 5D-3 — Owner-authorized reconciliation settlement (implemented; CI-verified)

- `settleVerifiedSchedulerReconciliation` is an explicit operation; the read-only inspector remains read-only.
- Settlement is allowed only for a `reconciliation_required` occurrence with a matching terminal execution. Project, workflow, immutable version, scoped idempotency key and JSON input must match; an existing execution reference must also match.
- Terminal execution must include a valid `finishedAt` not later than the settlement timestamp. `succeeded` maps to occurrence `succeeded`; `failed` and `cancelled` map to `failed`.
- The policy gate requires an owner actor and the exact `scheduler:reconcile:settle` scope for the occurrence resource. Missing scope, non-terminal work, mismatched data and stale/concurrent settlement are rejected.
- SQLite schema v5 adds `scheduler_reconciliation_audit`. The occurrence state update and immutable audit insert run in one transaction; uniqueness constraints prevent a second audit settlement for the same occurrence.
- Settlement never resumes a workflow, retries a handler, or infers that a missing execution proves no external side effect occurred.
- Tests cover a verified terminal match, missing owner scope, durable audit retrieval and competing settlement attempts.

### Authentication boundary

The current repository does not yet contain a server authentication/session layer or an owner-facing API route. Therefore the `ownerId` and granted scopes passed to this operation must come from a trusted server-side identity/policy context; they must never be accepted directly from browser input or model output. This substep enforces policy claims and transactional integrity, but does not itself authenticate the human owner. Wiring trusted claims into a protected backend endpoint is a later backend/authentication task.

## Next
The scheduler/worker foundation through O2-6c is complete and CI-verified. The next reliability package is O2-7: independent watchdogs, host-specific service adapters, durable restart/backoff, hung-process handling, offline coordinator and external power recovery. This is planned, not already implemented.

## Current heartbeat and recovery semantics
- Worker lease renewal and heartbeat are implemented; heartbeat expiry is only a suspicion signal.
- A trusted host-specific process controller must independently inspect process state before restart. O2-6c defines the adapter contract but does not ship Linux/Windows/Android/container adapters.
- A process reported running or unknown is not restarted. A confirmed dead process may be restarted with an idempotency key; the replacement registers a new process instance.
- Durable restart backoff, crash-loop quarantine, hung-process termination and multi-host/hardware recovery remain O2-7 work.
- Non-cooperative handlers require OS-managed child processes/containers; supervisor termination is scoped to Toloou-owned process boundaries, followed by evidence preservation and side-effect reconciliation.
- If the whole host is powered off, recovery requires a second host or independent hardware/power-management path; same-device software cannot execute while powered off.
