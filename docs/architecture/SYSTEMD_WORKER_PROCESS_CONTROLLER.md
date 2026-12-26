# Linux systemd Worker Process Controller

## Status

Implemented as the Linux host adapter for O2-7a. The adapter code and mocked contract tests are present and CI-verified on commit `b16a24df8c03e0a456f22844957c996845f46a15`.

- Push CI: https://github.com/kazmyr431-bot/Matahari-terbit/actions/runs/51997361922 — success.
- Pull-request CI: https://github.com/kazmyr431-bot/Matahari-terbit/actions/runs/51997364004 — success.
- Domain test suite: 118 tests passed.
- TypeScript typecheck and production build: passed.

This does not claim that a real Toloou service unit has been installed or exercised on the owner's host.

## Reference review and decision

### systemd

Official systemd service documentation describes a host-level service manager that owns the service process lifecycle, exposes unit state and the main PID, and performs service start/stop operations. Its execution environment provides `INVOCATION_ID`: a random 128-bit identifier for each service activation, shared with processes in that activation.

References:
- https://www.freedesktop.org/software/systemd/man/254/systemd.service.html
- https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html

This is the preferred Linux host boundary because it remains outside the Toloou worker process and can observe the service independently.

### PM2

PM2 is a Node.js-oriented daemon process manager with a process list, start/stop/restart commands, process monitoring and saved process-list resurrection.

Reference:
- https://doc.pm2.io/en/runtime/guide/process-management/

PM2 remains a useful secondary pattern for Node.js deployments, but it is not selected as the primary Linux host authority: a separate host service manager gives Toloou a stronger recovery boundary if the PM2 daemon itself becomes unavailable.

No source code was copied from either project.

## Implementation

File: `src/scheduler/systemd-worker-process-controller.ts`

- Maps logical worker IDs to an explicit allowlist of systemd `.service` units.
- Uses Node `execFile` with argument arrays; commands do not pass through a shell.
- Supports system service manager and user service manager mode.
- Bounds command timeouts, startup wait, polling interval and worker lease duration.
- Reads `LoadState`, `ActiveState`, `SubState`, `MainPID`, `InvocationID` and `ExecMainStartTimestamp`.
- Returns `running` only for a loaded, active service with a positive main PID.
- Returns `not_running` only for a loaded, inactive/failed service with MainPID zero.
- Treats missing units, transitional states, malformed metadata and command errors as unknown/failure; it never guesses that an unknown process is dead.
- Starts an allowlisted inactive unit with `systemctl start`. It deliberately does not use `systemctl restart`, because a repeated start must not terminate a replacement that another recovery attempt already started.
- Waits for an active process with a fresh systemd invocation ID before reporting a started process.

## Worker identity and readiness handshake

The managed scheduler loop now uses `process.env.INVOCATION_ID` as its worker registry incarnation when no explicit `workerInstanceId` is supplied. Outside systemd, it retains the random UUID fallback.

The recovery supervisor does not retire the previous worker record merely because systemd reports a process active. It first requires the replacement process to register that exact invocation ID and obtain a healthy lease. Until then, the result is `replacement_starting`; the old record remains available for diagnosis. Once the new incarnation is healthy, the old record is retired.

This distinction prevents a process launch from being misreported as application readiness.

## Security and recovery boundaries

- Only explicitly mapped worker IDs can address a service unit.
- Unit names are validated; arbitrary shell fragments or caller-supplied commands are not accepted.
- The adapter does not invoke sudo, install units, change system policy or grant privileges. The host must be provisioned by the owner with the minimum required systemd permissions.
- A missing/unloaded service is not automatically created.
- Heartbeat expiry alone never authorizes restart.
- An ambiguous workflow dispatch is still reconciliation-only; worker restart never replays it.
- The owner scheduled-rest/stopped policy gate runs before process inspection or restart.
- The recovery key is stable per worker incarnation. Idempotency is reinforced by checking the host state and using the non-disruptive systemd start operation rather than a blind restart.

## Tests

File: `tests/systemd-worker-process-controller.test.mjs`

The mocked command boundary covers:
- active, inactive and unknown state classification;
- transitional and malformed process metadata;
- allowlisted start and fresh invocation identity;
- user-manager argument scoping;
- refusing active, missing, unknown and unallowlisted units;
- recovery-key and unit validation;
- start permission failure without false recovery.

Supervisor tests also verify that the old incarnation remains active in the registry until the replacement registers a healthy lease.

## Limitations and next work

- The adapter is Linux/systemd-specific. Windows Service Control Manager, Android companion/service lifecycle and container orchestrator adapters remain future work.
- No real systemd service has yet been installed or exercised on the owner's host; CI uses a deterministic mocked command runner.
- Deployment must configure the worker service so the process receives systemd's `INVOCATION_ID`; otherwise the registry's random UUID fallback will not match the host invocation and recovery will remain safely incomplete.
- This adapter does not implement durable restart backoff, restart budgets, crash-loop quarantine, hung-process diagnosis, host-level watchdog topology or multi-host/power recovery.
- A running process may still be unhealthy or hung. This adapter reports process state, not application health; independent health probes and a separately reviewed hung-process policy are still required.
- PM2 may be added as an optional adapter only if a deployment needs it; it must not replace the independent host watchdog.

