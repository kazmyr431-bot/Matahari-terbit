# Durable Scheduler Configuration and Owner Control

## Status
Substep 5A completed and CI-verified on commit `ede6f5cfcf4a3c5d0a672f6978554fcc949213eb`.

- Push CI: https://github.com/kazmyr431-bot/Matahari-terbit/actions/runs/51844612133
- Pull Request CI: https://github.com/kazmyr431-bot/Matahari-terbit/actions/runs/51844618681

## Scope
This delivery creates the durable configuration boundary for the independent scheduler. It is intentionally not a running scheduler daemon.

- `ScheduledWorkflow` pins a project, workflow and immutable workflow version, input, interval, next due instant, enabled flag and revision.
- Interval cadence is represented as elapsed milliseconds; `nextRunAt` is stored as an ISO-8601 UTC instant. The timezone field is retained as schedule metadata for calendar-based schedule types that may be added later; this interval implementation does not calculate wall-clock calendar recurrences.
- `SchedulerControlState` exposes the owner's global enabled switch and manual/automatic mode.
- A fresh database defaults to `enabled=false` and `mode=manual`. Saving a schedule never starts it.
- SQLite uses a versioned schema, WAL, synchronous FULL, bounded busy timeout and compare-and-swap revisions.
- Schedule definitions and control state are stored separately from workflow execution snapshots.

## Store contract
`src/scheduler/scheduler-store.ts` defines CRUD, list and revision-checked updates. `src/storage/sqlite-scheduler-store.ts` implements the file-backed Node.js adapter.

## Safety boundaries
- The store does not run timers, wake a brain, execute a workflow or call external services.
- A future dispatcher must atomically claim each due occurrence and derive a stable idempotency key before creating an execution.
- An occurrence must not be dispatched when global scheduler control is disabled, the mode is manual, or the schedule is disabled.
- A process restart preserves configuration, but does not itself guarantee dispatch or recovery.
- External side effects are not exactly-once; ambiguous outcomes require reconciliation.

## Acceptance for 5A
- Persist schedules and global owner control across close/reopen.
- Reject invalid interval/timezone data.
- Detect stale writes across independent SQLite connections.
- Keep the initial scheduler disabled and manual.

## Next
Substep 5B will add a deterministic scheduler tick/occurrence planner and atomic due-occurrence claiming. A long-running daemon, heartbeat, watchdog and brain wake-up remain later deliveries.
