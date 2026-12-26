# Platform Operations, Shared Browser, Project Forge and Device Automation

## Status
This is an architecture specification, not proof of implementation. Every capability remains planned until code, acceptance tests and CI evidence are linked from CAPABILITIES.md. Toloou is independent; n8n is a reference for workflow patterns only, never a runtime dependency or code source.

## 1. Twenty-day unattended operation and independent watchdogs
Separate failure domains:
- Primary Operations Manager: mission coordination and agent lifecycle.
- Watchdog A: minimal supervisor outside the manager process.
- Watchdog B: independently deployed verifier/recovery coordinator.
- Offline Coordinator: pre-installed local model/runtime, bounded tools and local policy snapshot for approved work during provider/network outages.
- Wake Controller: minimal always-on wake/rest controller.
- Recovery host/power path: a second powered host or supported hardware management/power mechanism.

A 20-day unattended objective requires an independently powered recovery path. If the phone/server itself is powered off, software on that same device cannot run or turn itself on. Depending on hardware, use a second always-on host, supported Wake-on-LAN/firmware facility, managed power controller or device-management feature. Validate the actual hardware/network combination.

Recovery protocol:
1. Correlate OS service state, process identity, supervisor heartbeat, host reachability, resource pressure and synthetic end-to-end checks.
2. Treat heartbeat expiry as suspected failure, never proof of death. Confirm with an independent OS/service-manager observer.
3. Restart confirmed-dead processes through host adapters with durable idempotency keys, exponential backoff, jitter and restart budgets.
4. For hung processes, request graceful cancellation, preserve evidence, then use OS-level termination only for Toloou-owned isolated process boundaries.
5. Require a fresh process instance and readiness checks before dispatching work.
6. Resume from durable checkpoints; reconcile ambiguous external side effects rather than blindly replaying them.
7. If the host is off/unreachable, use the independent recovery host/power path or report that it is not configured.
8. Test 20-day operation with fault injection for manager/watchdog/model crash, network, disk, clock, battery, power and host failures.

The target is continuous operation for at least 20 days without routine owner intervention, measured by SLOs and soak tests. No software can guarantee uptime if all power, network and independent recovery paths fail.

## 2. Shared browser for all agents
- Central browser fleet with on-demand headless or visible sessions.
- Isolated profile, cookies, storage, downloads and credentials per agent/project.
- Explicit, temporary, audited session sharing; human handoff to the exact live session.
- Navigation, forms, upload/download, screenshots, accessibility inspection, traces and developer tools through a provider-neutral API.
- Credentials injected from a vault only into authorized sessions; no cross-agent leakage.
- Browser engine/automation adapter is replaceable; no single engine is mandatory.

## 3. Central Project Forge and Delivery Vault
A platform-level workshop and warehouse, separate from each agent's private repository.

Intake and planning:
- Accept brief, customer files, references, requirements, constraints, budget and acceptance criteria.
- Produce specification, architecture outline, risk register, milestones, dependency graph and test strategy.
- Provision agent/project repositories, templates and Linux/desktop/browser/mobile test environments.

Build and integration:
- Coordinate multiple agent repositories and branches.
- Provide reusable templates, components, design systems, libraries, skills, workflow packs, test fixtures and deployment recipes.
- Run reproducible lint, typecheck, unit/integration/e2e, security, dependency, license, accessibility and performance checks.
- Bind immutable artifacts to source commit, toolchain, build and test evidence; support staging and rollback.

Visual review before release:
- Full virtual PC/desktop with interactive browser and GUI applications.
- Android virtual devices with selectable OS/API, screen sizes, density, locale, network and device profiles.
- Execute the exact candidate website/app before publishing or installation.
- Capture page-by-page screenshots/video, console/network errors, crashes, accessibility issues, broken controls and test coverage.
- Use physical-device lab when emulator behavior is insufficient.
- Owner can interact with the actual candidate build and approve, request changes or reject it.

Finished-project warehouse:
- Searchable catalog of websites, mobile/desktop apps, APIs, automation packs and other deliverables.
- Immutable versions, source links, artifacts, preview, docs, provenance, SBOM, release status and rollback.
- Promote only after acceptance criteria, tests, visual/security review and artifact provenance pass; agent self-report is insufficient.
- Encrypted backups, retention, restore drills, quotas, ownership and customer isolation.

## 4. Pinned action receipts and decision ledger
Every consequential action creates a durable, pinnable receipt linked to mission, agent, project and audit event. Examples: spending $100, changing account settings, sending a customer commitment, deploying a site or changing a phone setting.

Receipt fields: what/when/who; reason and objective; amount/currency/vendor/budget line; authority and approval reference; affected resources and before/after state; evidence such as invoice/message/screenshot/commit/test/provider transaction; outcome, follow-up and rollback/compensation plan. Entries are append-only; corrections supersede rather than erase. Pinning a receipt does not itself authorize spending.

## 5. Group rooms and external assistant bridge
- Owner room for owner and selected agents; project rooms; operations/incident room.
- Threads, files, mentions, task assignment, voice/text, handoffs, scoped context and pinned decisions.
- An external assistant can join only through a real authenticated API/connector/bot identity with scoped room context, clear identity, audit and immediate revocation.
- A ChatGPT conversation cannot be inserted into a Toloou group merely by naming it; a real supported bridge is required.

## 6. Independent workflow platform with n8n-inspired breadth
Toloou's workflow engine is a first-class product subsystem, not a thin scheduler and not an n8n dependency. Target capability matrix:
- visual editor, node catalog, typed ports/data schemas, reusable subflows and templates;
- integrations, custom nodes, SDK and connector lifecycle;
- event/webhook/polling/schedule/manual/message triggers;
- branching, loops, fan-out/fan-in, parallel execution, joins and human tasks;
- durable queues, workers, concurrency/rate limits, retry/backoff, timeout, cancellation and dead-letter;
- idempotency, compensation/saga, checkpoints and reconciliation;
- secret vault, scoped permissions and environment separation;
- draft/publish/version/rollback and dev/staging/prod promotion;
- per-node history, redacted input/output, logs, traces, metrics and safe replay;
- AI nodes/tools with policy, model selection and cost accounting;
- test fixtures, simulation, validation, dependency visualization and CI.
Feature parity is a roadmap target, not a claim of current parity.

## 7. Advanced multi-path Android control
Target approximately 95% practical coverage of supported owner workflows, measured across device models, Android versions and permissions. This is not a promise to bypass OS security or every vendor restriction.

Replaceable adapters:
1. Official Android APIs and intents/deep links.
2. Accessibility service for visible UI and accessibility-tree interaction.
3. Companion device service for background jobs, notifications and approved telemetry.
4. Supported UI automation/instrumentation.
5. ADB for development/test devices and explicitly enabled debugging.
6. Shizuku where installed, granted and compatible.
7. Optional root adapter only on a device the owner knowingly chooses to root; root is not required.

Support durable command queue, background execution where Android permits, reconnect, battery/network-aware scheduling, screen/app state, notifications, approved settings, files, screenshots and verified receipts. Detect Doze, OEM task killers, permission revocation and OS-version differences; select another path or report the exact blocker.

Lock screen boundary: request the OS-supported authentication flow and owner-approved biometric/device credential prompt; lock through supported APIs where available. Never extract, guess, store or bypass PIN/password/biometric. Unlock requires the supported OS authentication and owner presence/approval. Test on physical devices; emulator alone is insufficient.

## 8. Social media as a business operation
Account/brand portfolio, permissions and token health; content strategy and campaigns; video/image/text/audio/subtitles/thumbnail production; rights and brand assets; scheduling and verified publishing; unified comments/mentions/DMs with response SLAs and escalation; analytics, attribution, A/B tests and ROI; authorized paid campaigns and budgets; supported account-setting changes only with explicit scope; anti-spam, disclosure, copyright and platform-policy controls; lead generation linked to CRM/contracts/delivery.

## 9. Event-driven scanner and customer inbox
Monitor managers, watchdogs, offline model, agents, credits/budgets, projects, workflows, workers, queues, browser sessions, repos/CI, virtual devices, real phones, servers, networks and social accounts. Prefer push/webhooks; use bounded polling and synthetic checks as fallback. Authorized customer inbox connectors classify sender/channel/customer/project and alert rapidly. Correlate messages with contracts, commitments and deadlines. Show source, freshness and confidence; missing telemetry is unknown, never healthy. Scanner itself needs independent health checks and durable event storage.

## 10. Additional capabilities recommended
- IAM, MFA/passkeys, owner/agent/service identities, short-lived tokens and revocation.
- Secrets vault, key rotation, encrypted off-host backup and restore drills.
- CRM, contracts, SLA/support cases, incident/runbook/postmortem.
- Canary/staged releases, health gates and rollback.
- Data classification, retention, consent, export and deletion.
- Artifact signing, provenance, SBOM and license compliance.
- Accessibility, localization, visual regression, performance and device compatibility.
- Signed plugin/connector packages with permission manifests, sandbox and revocation.

## 11. Non-negotiable engineering truths
- Maximum autonomy applies within owner-controlled and explicitly authorized boundaries; it cannot override physical power, hardware failure, Android authentication, third-party authorization or law.
- A powered-off device cannot run its own wake code.
- Heartbeat is a liveness hint; independent OS/host observation confirms process state.
- Non-cooperative handlers require process isolation and host supervision; never claim safe forced termination outside an owned process boundary.
- Defend owned assets; do not hack back into third-party infrastructure.
- Model is not the root of trust. Policy, identity, vault, audit, watchdog and emergency stop remain outside model control.


## 12. Capability Hub — نه صرفاً انبار پروژه

مرکز مرکزی باید یک سکوی modular capability باشد که نیازهای هر عامل را از ابزارهای نصب‌شده، connectorها، مهارت‌ها، محیط‌های مجازی و سرویس‌های قابل اتصال تأمین کند. این مرکز از repoهای عامل‌ها جداست و شامل این بخش‌هاست:

1. **Capability Catalog / Marketplace:** کاتالوگ قابل جست‌وجوی connector، API، Git provider، مرورگر، Linux/PC/Android lab، ابزار تست/debug/security، رسانه، شبکه اجتماعی، CRM، database، backup، skill، template و deployment pack. هر بسته manifest امضاشده، نسخه، مجوزهای درخواستی، dependency، سازگاری، هزینه، sandbox و health check دارد.
2. **Connector Factory:** adapter استاندارد برای سرویس‌هایی که طلوع مستقیماً ندارد؛ مانند GitHub، ایمیل، پیام‌رسان، CRM یا cloud. نصب connector و اعطای دسترسی به داده/حساب دو مرحلهٔ مستقل‌اند. provider-specific implementation پشت API پایدار پنهان می‌شود.
3. **Private Secret Vault:** اتاق محرمانه‌ای جدا از این Hub و از تمام repoها و حافظه‌ها. اسرار با encryption/KMS، rotation، expiry و revocation نگهداری می‌شوند. عامل secret خام نمی‌بیند؛ credential broker آن را فقط هنگام اجرای ابزار مجاز تزریق می‌کند. logها فقط شناسه و audit event را ثبت می‌کنند، نه مقدار secret.
4. **Lab & Workbench:** محیط‌های Linux، PC/desktop مجازی، مرورگر قابل مشاهده، Android emulator و device lab؛ snapshot/restore، تست UI، debug، شبکه، log، visual/accessibility/performance/security test.
5. **Agent Feedback & Governance Ledger:** دفترچهٔ append-only برای نقد مدیر/عامل، گزارش مشکل، پیشنهاد جایگزینی، ارزیابی، شواهد، پاسخ و تصمیم. عامل حق نقد آزاد دارد؛ عزل مدیر فقط با فرایند مستقل و معیارهای ازپیش‌تعریف‌شده و تأیید مالک/جانشینی که مالک قبلاً تصویب کرده است.
6. **Project Warehouse:** انبار artifactهای نهایی با source commit، نسخه، provenance، SBOM، گزارش تست، preview، مجوز، اسناد و rollback؛ جدا از repoهای خصوصی عامل‌ها.

### Modular lifecycle
- هر capability یک package مستقل با manifest و API/contract نسخه‌دار باشد.
- dependency graph، semantic versioning، compatibility checks، migrations، feature flags، resource quotas و sandboxing اجباری‌اند.
- نصب/ارتقا/حذف ابتدا در staging و با contract/integration tests بررسی شود؛ حذف باید مصرف‌کنندگان را شناسایی و جایگزین/migration لازم را اجرا کند.
- rollout مرحله‌ای، health gate، canary و rollback فراهم شود.
- هدف این است که افزودن یا حذف یک capability نیازمند تغییر بخش‌های نامرتبط نباشد؛ این استقلال با قراردادهای پایدار و تست اثبات می‌شود، نه با فرض.

### Special device capability requests
عامل کنترل گوشی می‌تواند capability لازم را درخواست کند، اما Hub فقط مسیرهای رسمی و مجاز Android را فعال می‌کند. Unlock از مسیر رسمی احراز هویت سیستم‌عامل و با حضور/تأیید مالک انجام می‌شود؛ PIN/password/biometric استخراج، ذخیره یا دور زده نمی‌شود.
