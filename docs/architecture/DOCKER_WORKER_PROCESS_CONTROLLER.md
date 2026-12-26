# Docker Worker Process Controller

## Scope

O2-7d1 adds a host adapter for an already-provisioned Docker container. It implements the existing `WorkerProcessController` contract and shares the durable restart policy owned by the worker registry/supervisor.

This adapter does not create, remove, stop, rebuild, or reconfigure containers. It never installs Docker, changes daemon settings, deploys images, or alters restart policies. It only inspects an explicitly allowlisted container and issues `docker start` after proving that the exact prior container incarnation is exited.

## Identity and safety

- Each logical worker maps to one explicit container name/ID; arbitrary user/model input is never passed through as a container target.
- Commands use `execFile` with argument arrays, bounded timeouts and no shell.
- Only `State.Running=true` is considered running.
- `not_running` requires Docker to report `Status=exited` and a `StartedAt` timestamp matching the prior registered incarnation. Missing, malformed, created, paused, dead, restarting or replaced state is unknown/refused.
- Recovery rechecks the exact exited incarnation immediately before `docker start`; it does not use `docker restart`.
- The returned incarnation is the normalized new `State.StartedAt`. A successful Docker start is not application readiness; the worker must still register a fresh healthy lease.
- Restart budgets, cooldown, quarantine, owner authorization and recovery policy remain in the existing supervisor/storage layer.

## Reference comparison

- Docker documents daemon-managed restart policies, attempt limits and restart backoff. Toloou deliberately does not duplicate or silently modify those policies; the adapter performs a single explicit start while Toloou retains its durable cross-host budget. https://docs.docker.com/engine/containers/start-containers-automatically/ and https://docs.docker.com/reference/cli/docker/container/run/
- Windows Service Control Manager provides the OS-level service lifecycle/status/control boundary that a future Windows adapter must use rather than infer state from heartbeat alone. https://learn.microsoft.com/en-us/windows/win32/services/service-control-manager
- Android background execution is constrained by WorkManager/foreground-service lifecycle rules and background-start restrictions. An Android companion adapter must be native, user-visible where required, non-root, and fail closed when the OS disallows background starts; a Node.js host adapter must not pretend to control an Android app process. https://developer.android.com/develop/background-work/background-tasks and https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start

No Docker, Windows, or Android implementation code is copied. The platform documentation is used only to define lifecycle and trust boundaries.

## Verification and limits

Tests in `tests/docker-worker-process-controller.test.mjs` cover state classification, malformed/stale identity, allowlist enforcement, exact-incarnation checks, start-only behavior, bounded command calls and failure handling.

CI verifies the adapter contract and mock command boundary only. Docker Engine installation, daemon permissions, actual container runtime fault injection, Windows SCM, Android companion implementation, native-device testing, production supervisor composition and multi-host/power recovery remain unverified and are not claimed complete.


## CI evidence

Implementation commit: `b9cc7b58cda686dd7b0d44574ab37b94fbcbb29a`.

- Push CI run `52016023278`: success.
- Pull Request CI run `52016027437`: success.
- Domain tests: 175 passed, 0 failed.
- TypeScript typecheck: success.
- Production build: success.

These runs verify the code and mocked command boundary only; no live Docker host was available to this CI job.
