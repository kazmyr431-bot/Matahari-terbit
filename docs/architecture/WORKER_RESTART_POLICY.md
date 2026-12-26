# Durable Worker Restart Policy

## Purpose and scope

O2-7c adds a durable, bounded restart policy to the existing worker-recovery supervisor. It prevents rapid restart loops, survives process/database restarts, and requires explicit owner authorization to clear a crash-loop quarantine.

This is a policy/storage implementation and a tested integration with runWorkerRecoverySupervisorTick. It does not install or run a recovery daemon, deploy systemd units, provide a multi-host coordinator, or prove unattended operation.

## Reference comparison and decisions

- Kubernetes Pod lifecycle applies exponential restart backoff after repeated container failures, exposes a CrashLoopBackOff state, and resets the delay after a sufficiently long healthy run. Toloou adopts the backoff/quarantine/stability-reset pattern, but keeps policy state in its own SQLite worker registry rather than depending on Kubernetes. Reference: https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/
- systemd service/unit controls provide restart delays and start-rate limits; newer systemd versions also expose stepped exponential delays and a maximum delay. Toloou uses the same layered principle while keeping its own cross-adapter policy so Windows/Android/container controllers can later share consistent limits. References: https://www.freedesktop.org/software/systemd/man/262/systemd.service.html and https://www.freedesktop.org/software/systemd/man/255/systemd.unit.html

These are design references only. No Kubernetes or systemd implementation code is copied.

## Default policy

| Setting | Default |
|---|---:|
| Base delay | 5 seconds |
| Maximum delay | 15 minutes |
| Exponential growth | 2× per claimed attempt |
| Jitter | ±20% |
| Attempt budget | 5 attempts |
| Budget window | 60 minutes |
| Healthy reset period | 10 minutes |

The configuration is validated and bounded. A jitter sample is supplied by the supervisor (random in production, deterministic in tests); the calculated delay is capped at the configured maximum.

## Durable state and transitions

The worker-registry SQLite schema migrates transactionally from v1 to v2 and adds worker_restart_policies, keyed by logical worker ID. Existing worker-instance rows are retained.

Persisted fields: rolling-window start and attempts consumed; next permitted restart timestamp; last attempt timestamp; a fixed, allowlisted failure code; quarantine timestamp; monotonic revision.

The supervisor atomically claims an attempt before invoking the process controller. A second supervisor pass cannot bypass a persisted cooldown. A failed controller result records a fixed failure code; when the attempt budget is exhausted, the row enters quarantine. Quarantine does not expire automatically when the rolling window passes.

A healthy replacement clears accumulated restart pressure only after its registered incarnation has remained healthy for the configured stability period. Merely receiving a successful systemd start response is not readiness; the replacement must register a healthy worker lease.

An owner may clear quarantine only through clearRestartQuarantine with a trusted authorization callback. The callback must be wired to an authenticated owner-control-plane decision; the storage method is not itself an authentication system.

## Safety invariants

1. The existing isRecoveryAllowed policy gate runs before process inspection or restart.
2. A restart is considered only after the trusted host adapter independently reports the exact incarnation as not_running.
3. running and unknown never trigger a restart.
4. Stable idempotency keys remain in place; this policy does not authorize duplicate process creation.
5. Ambiguous dispatching workflow occurrences remain reconciliation-only and are never replayed.
6. Scheduled rest and explicit owner stop remain higher priority than recovery.
7. No arbitrary exception strings, credentials, payloads, key material or user-controlled values are persisted in the policy row.

## Tests

tests/worker-restart-policy.test.mjs verifies exponential delay, budget and cooldown persistence across database reopen; crash-loop quarantine persistence; owner authorization required to clear quarantine; healthy-stability reset; and transactional schema v1→v2 migration preserving existing worker incarnations.

tests/worker-recovery-supervisor.test.mjs verifies that an exhausted budget blocks a second restart and returns the explicit quarantine disposition.

## Operational boundaries and follow-up

- No daemon currently invokes this supervisor continuously; production composition and host deployment remain separate.
- The owner authorization callback must be wired to authenticated owner identity and a durable operator-action receipt.
- Manager notifications and a full append-only restart-attempt audit history are not included.
- The current systemd adapter is mock-tested; installation and real-host fault injection remain required.
- Windows Service, Android companion and container adapters remain separate roadmap items.
- Multi-host/power recovery and the 20-day soak test remain unimplemented.

## Verification

Code/test commit: f655894c113779a7e408b8933b291224e641e9eb

- Push CI: run 52012282982 — success.
- Pull request CI: run 52012287346 — success.
- Domain contract tests: 169 passed, 0 failed.
- TypeScript typecheck: success.
- Production build: success.
