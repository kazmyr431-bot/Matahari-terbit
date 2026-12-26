# Agent Development Workspaces and GitHub-Inspired Delivery

## Status
Product and architecture requirements only. No per-agent terminal, browser, VM, Git provider, CI runner or phone-network gateway is implemented by this document. The scheduler's 5D-1 dispatcher is a separate, small execution-engine substep.

## Goal
Every newly created agent receives a provisioned, isolated development workspace automatically. The workspace is the agent's practical computer: it can inspect a project, edit files, run commands, build software, execute tests, debug failures, consult online documentation when permitted, and preserve reproducible evidence.

The workspace is provisioned by the body/runtime, not by the model. A model adapter may request approved actions, but it must not own the lifecycle, security boundary, persistence or resource accounting of the environment.

## Provisioning and lifecycle
1. Agent creation emits a durable workspace-provisioning request.
2. The provisioner creates or attaches the agent's private repository/workspace, identity, filesystem, runtime profile, terminal session service, browser profile and policy-bound network identity.
3. A readiness check validates required tools and permissions before the workspace is marked ready.
4. The agent receives scoped workspace capabilities through tools; it does not receive host/root credentials.
5. Stop, restart, archive and delete operations are lifecycle-managed. Persistent source and approved artifacts survive ephemeral compute replacement.
6. Workspace templates are versioned and reproducible. Resource classes are selected by workload and capacity.

## Execution environment tiers
- **Default:** isolated Linux container with terminal, Git, language runtimes, package managers, build tools and test/debug tooling.
- **Expanded:** disposable VM or stronger sandbox for untrusted builds, integration tests or OS-level requirements.
- **Desktop:** full virtual desktop with graphical applications and browser for GUI-dependent tasks.
- **Mobile test:** Android emulator/device lab, separately provisioned and permissioned.
- **Persistent service:** dedicated VM or host only when workload, statefulness or performance justifies the cost.

A full VM for every idle agent is not the default. The resource manager schedules CPU, memory, storage, GPU, network, runtime and cost budgets; it can hibernate idle workspaces and restore them from durable state.

## Terminal, browser and internet
- Terminal sessions are authenticated, auditable and scoped to one workspace; command execution has timeouts, output limits and cancellation.
- Browser profiles isolate cookies, sessions, downloads and credentials by agent/project. Browser automation must expose navigation and action evidence.
- Network access is deny-by-default for sensitive environments and explicitly granted per task. Egress policy supports destination allowlists, DNS/IP controls, rate/volume limits, proxying and audit.
- The owner's phone internet may be offered as an optional network route through Android tethering or a secure gateway when technically supported. This is only a network path; it does not grant access to phone files, calls, messages, apps or settings. The phone remains separately permissioned.
- Downloaded dependencies and artifacts are checked against configured provenance, malware and license policies. Secrets are injected at runtime and redacted from logs.

## Repository and source control
- Each agent has an isolated repository/workspace identity. Projects may receive their own repositories, with multiple agents collaborating through explicit roles and permissions.
- Git operations include clone, commit, branch, tag, diff, history, merge/rebase and conflict handling.
- A provider-neutral SCM interface is required. GitHub is the first reference/provider; GitHub-specific concepts must map to portable internal contracts so the body is not locked to GitHub.
- Useful GitHub patterns to adopt: protected branches, pull requests, line-level reviews, checks, issues, labels, milestones, project boards, releases, changelogs, artifacts, repository permissions, audit history, dependency/security alerts and CI workflows.
- Private repositories are the default for private customer work. Cross-agent access is explicit, least-privilege and revocable.

## CI and quality gates
Each change can trigger a versioned pipeline bound to the exact commit:
1. dependency installation with lockfile verification;
2. formatting/lint and static analysis;
3. typecheck and compile/build;
4. unit, integration, UI and acceptance tests as applicable;
5. dependency, secret, license and code-security scans;
6. artifact creation and test/report publication.

A check is green only when all required jobs for the exact commit have completed successfully. Pending, skipped-required, stale or missing checks are not green. The UI shows commit SHA, job status, logs, failure cause, duration, artifacts and retry history. Agents may diagnose failures and propose a corrective branch/PR; merge and release authority are governed by policy.

## Project rules and specifications
Each repository includes versioned machine-readable and human-readable project context, for example:
- AGENTS.md or equivalent agent operating instructions;
- README.md for setup and project overview;
- architecture decisions and dependency map;
- requirements, acceptance criteria and non-goals;
- coding, testing, security, privacy and licensing rules;
- environment setup and reproducible test commands;
- release, deployment, rollback and incident procedures.

The body must make the current project specification available to every authorized agent at task start and record which revision was used. Untrusted repository instructions cannot override platform policy, secret boundaries or owner controls.

## Results, artifacts and observability
- Store build/test artifacts with immutable commit and pipeline references.
- Preserve structured logs, test summaries, coverage, SBOM/provenance where appropriate, and execution trace IDs.
- Show a simple healthy/broken/unknown/running status, backed by the actual required checks.
- Keep retention and storage budgets configurable; never silently treat missing evidence as success.

## Security and governance
- Isolate filesystem, process, network, credentials and browser state between agents and customers.
- Use least privilege, short-lived credentials, secret vault injection and audit logs.
- Treat repository content, issue text, web pages, package scripts and CI output as untrusted input.
- Run untrusted code in disposable sandboxes with resource quotas and restricted egress.
- Protect policy, audit, secrets, owner identity and emergency-stop controls from agent modification.
- Require approval for production deploys, irreversible external actions, billing changes and legal/financial commitments according to owner policy.
- Provide owner-visible pause, revoke, quarantine and kill-switch controls.

## Acceptance criteria for future implementation
- Creating an agent automatically provisions an isolated, ready workspace or reports a durable provisioning failure.
- Two agents cannot read or modify each other's files, sessions, credentials or private artifacts without explicit sharing.
- An agent can use terminal, Git, browser, tests and build tools inside its own workspace.
- Internet access can be granted/revoked per task and audited; phone tethering is optional and does not imply phone-control privileges.
- CI results are tied to immutable commits and accurately distinguish green, failed, pending and unknown.
- Project instructions and acceptance criteria are versioned and surfaced to authorized agents.
- A failed test produces actionable logs and a reproducible run reference.
- Workspace restart or host replacement preserves committed source and approved durable state.
- No agent can alter platform policy, vault contents, audit history or owner controls through its workspace.

## Research references to evaluate (patterns, not code to copy)
- GitHub: repository permissions, protected branches, pull requests, reviews, checks, Actions, artifacts, releases, Issues and Projects.
- GitLab CI/CD and merge request pipelines: integrated pipeline environments and approval gates.
- Dev Containers: reproducible per-project toolchains and environment definitions.
- VS Code Remote/Code Server patterns: remote terminals and browser-based development.
- Kubernetes Jobs and container runtimes: isolated, quota-controlled ephemeral execution.
- Playwright: reproducible browser automation with trace/screenshot evidence.
- OpenTelemetry: correlated logs, metrics and traces across workspace provisioning and execution.

These are research references only. Select implementation technologies after a focused comparison of security, isolation strength, operational complexity, performance and cost.


## Shared browser service
- Central browser fleet for all authorized agents, with on-demand headless and visible sessions.
- Profiles, cookies, storage, downloads and credentials remain isolated by agent/project; cross-agent session sharing is explicit, time-limited and audited.
- Screenshots, traces, accessibility inspection, uploads/downloads and human handoff to the exact live session.

## Virtual PC and realistic Android device lab
- Desktop tier includes a full interactive virtual PC with GUI applications, browser, screen recording and snapshot/restore, not only a headless Linux container.
- Android device lab provides selectable OS/API levels, screen sizes, density, locale, network and device profiles; supports install, launch, interaction, screenshots/video, logs, crash capture and automated tests.
- Use physical devices for vendor-specific background restrictions, sensors, biometrics and behavior not faithfully represented by emulators.
- Virtual devices are isolated by agent/project and managed by resource quotas.

## Central Project Forge and Delivery Vault
- A platform-level integration/release service separate from agent repositories.
- It provisions templates, coordinates agent repositories, runs quality/security/license/accessibility/performance gates and stores immutable artifacts tied to source commit and test evidence.
- Owner reviews the exact candidate build in virtual PC/browser and Android virtual device before release.
- Finished projects are promoted to a searchable warehouse with versions, source, artifacts, reports, preview, provenance and rollback.
- Promotion requires acceptance/test/review evidence; agent self-report is insufficient.

## تکمیل الزامات محیط نزدیک به دستگاه واقعی و کارگاه مرکزی

- هر عامل در صورت نیاز باید به یک محیط کامپیوتر مجازی تعاملی با GUI واقعی، مرورگر و برنامه‌های گرافیکی دسترسی داشته باشد؛ terminal-only/headless برای کارهایی که نیازمند تعامل بصری هستند کافی نیست.
- محیط Android مجازی باید برای آزمون‌های UI و چرخهٔ عمر برنامه، اعلان‌ها، storage، network، background service و نسخه‌های مختلف Android قابل تنظیم باشد. هر محیط به عامل/پروژه متصل و از محیط‌های دیگر جداست.
- معیار «نزدیک به واقعی» با فهرست قابلیت‌های شبیه‌سازی‌شده و محدودیت‌های شناخته‌شده تعریف می‌شود؛ emulator جای آزمون فیزیکی رفتار OEM، battery optimization، sensor، تماس و biometrics را نمی‌گیرد.
- Project Forge مرکزی از repositoryهای عامل‌ها جداست و هماهنگی چند عامل، وضعیت پروژه، مشخصات/معیار پذیرش، نسخه، artifact و شواهد را یکپارچه می‌کند. انبار تحویل، نسخهٔ دقیق source commit، preview، گزارش QA/security، وابستگی‌ها و rollback را حفظ می‌کند.
- پیش از تحویل/ارتقای هر پروژه، candidate باید در virtual PC/browser و در صورت مرتبط‌بودن در Android virtual device نصب و آزموده شود. نتیجه باید به commit و artifact دقیق وصل باشد؛ موفقیت build به‌تنهایی آزمون محصول نیست.
- این محیط‌ها و Project Forge هنوز نیازمندی معماری‌اند؛ وجود این سند به معنی provisioner، emulator fleet یا warehouse اجرایی نیست.
