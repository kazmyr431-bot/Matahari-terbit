# معماری مغزهای اصلی/جایگزین و failover طلوع

## هدف و مرز مسئولیت

مغز (مدل یا provider) یک وابستگی قابل‌تعویض است، نه مدیر چرخه‌عمر خودش. هیچ مأموریت، checkpoint، صف یا سیاستی نباید فقط در حافظهٔ مغز آنلاین نگهداری شود. مدیر اجرای طلوع و supervisor مستقل باید بتوانند بدون پاسخ‌گویی مغز، وضعیت را حفظ و مغز جایگزین را انتخاب کنند.

## اجزای پیشنهادی

- **Brain Router:** انتخاب provider/model بر اساس قابلیت، زبان، هزینه، latency، حریم خصوصی، بودجه و policy.
- **Primary Brain:** مغز آنلاین ترجیحی برای عامل/مأموریت.
- **Fallback Brain:** یک یا چند مغز جایگزین از پیش پیکربندی‌شده؛ می‌تواند مدل محلی/آفلاین روی میزبان کاربر باشد.
- **Provider Adapters:** رابط یکسان برای مدل‌های API، محلی و خودمیزبانی‌شده؛ تفاوت APIها پشت adapter پنهان می‌شود.
- **Health Monitor:** probe و heartbeat مستقل برای تشخیص timeout، خطای اتصال، rate limit، quota exhaustion و خرابی provider.
- **Execution Supervisor:** مالک وضعیت مأموریت، checkpoint، retry، انتخاب جایگزین و بازگرداندن کنترل؛ مستقل از فرایند مغز.
- **Policy & Data Gate:** تعیین اینکه کدام داده و ابزار مجاز است به مغز جایگزین برسد. جایگزینی نباید محرمانگی را تضعیف کند.

## رفتار failover

1. درخواست به مغز اصلی با deadline و شناسهٔ درخواست یکتا ارسال می‌شود.
2. خطاهای گذرا با timeout و retry محدود و backoff کنترل می‌شوند؛ خطاهای دائمی مانند لغو دسترسی یا ناسازگاری مدل بی‌نهایت retry نمی‌شوند.
3. اگر سلامت مغز اصلی از آستانهٔ policy عبور کرد، supervisor اجرای فعلی را در امن‌ترین مرز متوقف می‌کند و آخرین checkpoint تأییدشده را می‌خواند.
4. router مغز جایگزین واجد شرایط را انتخاب می‌کند؛ ابتدا سیاست داده/حریم خصوصی، سپس سازگاری ابزار و قالب خروجی، بودجه و کیفیت بررسی می‌شوند.
5. زمینهٔ لازم، خلاصهٔ مأموریت، وضعیت workflow و شناسه‌های همبستگی به مغز جایگزین تحویل می‌شود؛ کلیدها و اسرار provider قبلی منتقل نمی‌شوند.
6. ادامه از checkpoint با همان execution ID و کلید idempotency انجام می‌شود تا درخواست/عملیات قبلی بی‌دلیل تکرار نشود.
7. نتیجه، علت failover، مغز قبلی/جدید، زمان، هزینه و تصمیم policy در audit ثبت می‌شود.
8. پس از بازیابی مغز اصلی، بازگشت خودکار فقط طبق policy و ترجیحاً در مرز یک گام انجام می‌شود؛ از جابه‌جایی مکرر بین دو مغز جلوگیری می‌شود.

## حالت آفلاین

- «آفلاین» باید به معنی مدل محلی/خودمیزبانی‌شده‌ای باشد که از قبل روی دستگاه یا سرور در دسترس است؛ اگر هیچ runtime یا مدل محلی نصب/آماده نباشد، طلوع نمی‌تواند از هیچ، مغز آفلاین ایجاد کند.
- برای failover آفلاین باید مدل، runtime، منابع CPU/GPU/RAM، نسخه، سلامت، ظرفیت و adapter آن از قبل ثبت و آزمایش شده باشند.
- اگر مدل محلی توانایی یا context window کافی نداشته باشد، مأموریت باید امن متوقف/صف شود یا به مسیر مجاز محدودتر برود؛ نباید بی‌صدا کیفیت یا سیاست را نادیده بگیرد.
- در قطع اینترنت، ابزارهای نیازمند شبکه همچنان ممکن است غیرقابل‌دسترس باشند؛ جایگزینی مغز به معنی آنلاین‌شدن ابزارها نیست.

## کنترل انسانی و ایمنی

- کاربر می‌تواند failover خودکار را روشن/خاموش کند، مغز اصلی و ترتیب جایگزین‌ها را تعیین کند و برای هر عامل policy جدا داشته باشد.
- محدودیت هزینه، داده، کشور/میزبان، مدل‌های مجاز، ابزارهای مجاز و سطح کیفیت برای هر مغز اعمال می‌شود.
- اگر جایگزین نیازمند ارسال داده به مقصدی با سطح حریم خصوصی پایین‌تر باشد، failover باید رد شود یا تأیید انسانی بخواهد.
- تغییر مغز وسط عملیات دارای side effect فقط پس از checkpoint امن و با idempotency معتبر انجام می‌شود؛ در غیر این صورت اجرای مأموریت متوقف و برای بررسی علامت‌گذاری می‌شود.
- مغز جایگزین نباید بتواند مجوزها، audit یا policy را تغییر دهد.

## وابستگی‌ها و ترتیب پیاده‌سازی

1. تثبیت قرارداد execution/checkpoint و storage پایدار (مرحلهٔ ۴).
2. supervisor مستقل، heartbeat و wake/sleep (مرحلهٔ ۵).
3. صف پایدار و workerها (مرحلهٔ ۶).
4. قرارداد Brain Provider/Adapter و router با health/capability metadata.
5. failover بین providerهای آنلاین و سپس مدل محلی آفلاین، با تست قطع شبکه و provider.
6. اتصال عامل‌ها و workflow به brain router و داشبورد کنترل انسانی.

## معیارهای پذیرش آینده

- قطع یا timeout مغز اصلی باعث گم‌شدن مأموریت نشود.
- مغز محلی از پیش آماده‌شده بدون دخالت دستی جایگزین شود، اگر policy و منابع اجازه دهند.
- عدم تکرار عملیات دارای side effect با checkpoint و idempotency اثبات شود.
- مغز جایگزین به داده/ابزار غیرمجاز دسترسی نگیرد.
- نبود مدل محلی، کمبود منابع یا ناسازگاری قابلیت به‌صورت شفاف گزارش شود.
- audit قابل‌ردیابی و امکان خاموش‌کردن failover خودکار وجود داشته باشد.

## وضعیت

این سند طراحی معماری است؛ هیچ brain router، provider adapter، health monitor یا failover اجرایی با ایجاد آن پیاده‌سازی نشده است.
## حالت ویژه: عملیات خصوصی با مغز آفلاین و بازگشت امن مالک

- مأموریت‌ها باید privacy tier داشته باشند. دادهٔ خام Private / Local-only فقط به مدل محلی/آفلاین و ابزارهای محلی مجاز تحویل می‌شود.
- مدل بزرگ آنلاین فقط می‌تواند راهنمایی عمومی یا زمینهٔ پالایش‌شده و غیرقابل‌بازشناسایی ارائه کند؛ دادهٔ خصوصی خام، فایل، transcript، secret یا شناسهٔ قابل‌بازشناسایی نباید برای راهنمایی به آن ارسال شود.
- اگر مغز اصلی آنلاین خراب شد، Health Monitor و Agent Manager مستقل از آن، checkpoint را بازیابی و مدل آفلاین از پیش نصب‌شده را برای کارهای محلی مجاز فعال می‌کنند.
- مدل آفلاین تا بازگشت مالک می‌تواند فقط کارهای مجاز و کم‌ریسک را ادامه دهد؛ گام‌های نیازمند اختیار مالک در صف انتظار می‌مانند. اگر منابع یا توان مدل کافی نیست، توقف امن الزامی است.
- بازگشت مغز اصلی یا اتصال provider جدید با احراز هویت مالک و کلید/توکن یک‌بارمصرف، کوتاه‌عمر و محدود به scope انجام می‌شود. این کلید هرگز master key نیست و در prompt، log، memory یا repository ذخیره نمی‌شود.
- مغز آفلاین و Agent Manager حق تولید، جعل، تمدید یا ارتقای مجوز مالک را ندارند. policy، vault، audit و kill switch مستقل از مدل می‌مانند.
- جزئیات چرخهٔ مأموریت بلندمدت، privacy tier و کنترل مالک در docs/architecture/AUTONOMOUS_BODY_AND_OWNER_CONTROL.md نگهداری می‌شود.

## Online recovery and automatic hand-back

The online provider is the preferred primary brain. Offline takeover is automatic when the independent supervisor determines that the online brain is unavailable for a policy-defined failure condition. The owner should not need to manually switch models for ordinary outages.

### Failure detection and takeover
- Detect provider outage, network loss, runtime/process stop, repeated deadline timeout, quota/credit exhaustion, authentication or credential failure, invalid/unhealthy responses, and failed provider health checks. Distinguish a provider failure from a single task-level model error.
- Use bounded probes, failure thresholds and a short circuit state to avoid switching on one transient error. Preserve a durable failure reason and correlation ID.
- Verify that the preinstalled offline model and runtime are ready, healthy, compatible with the task and have sufficient CPU/GPU/RAM and disk capacity.
- At a safe execution boundary, persist checkpoint and hand over the same mission/execution identity, task context, tool contract and idempotency keys. Never pass online provider secrets to the local model.
- If a task has an unresolved external side effect, stop at reconciliation rather than replaying it. If offline policy, privacy, capability or resource checks fail, enter degraded/blocked and notify the owner; do not pretend takeover succeeded.
- After takeover, the offline brain is the active authority for that execution. The old online brain must not continue issuing commands for the same execution (except an explicitly isolated shadow/reviewer role).

### Repair verification and automatic return
- A repairer or provider recovery event may report that the online model has been repaired, but that report alone is not sufficient to switch back.
- The supervisor performs authenticated health probes, a lightweight inference test and a configurable stability window with hysteresis/cooldown. It verifies credentials, quota, latency and task/tool compatibility.
- Once online health is stable, the supervisor schedules hand-back at a safe checkpoint boundary, reconciles in-flight work, and returns the same execution to the online brain.
- After successful hand-back, stop/disable the offline model instance that was serving as fallback and release its reserved resources. Do not shut down a shared offline runtime if it is serving other independent agents/missions.
- Record the failback reason, old/new brain, health evidence, checkpoint, resource transition and any incomplete work in audit; notify the owner without requiring a manual model switch.
- If online health fails during hand-back, abort the transition and return to offline-primary with cooldown; prevent rapid oscillation.

### Explicit state machine
online_primary -> switching_to_offline -> offline_primary -> checking_online_recovery -> switching_to_online -> online_primary

Failure to prepare fallback or complete a safe transition enters degraded/blocked with a durable reason. Each transition is idempotent and tied to a mission/execution ID.

### Acceptance tests
- Provider/network/process/timeout/quota/credential failure triggers automatic offline takeover when policy and resources permit.
- Offline fallback preserves checkpoint and does not duplicate completed steps or ambiguous external side effects.
- Recovery probes reject a false-positive repair and wait for the stability window.
- Stable online recovery causes automatic hand-back and stops only the fallback instance no longer needed.
- A failed hand-back returns safely to offline-primary without oscillation.
- Shared offline runtime remains running if another mission still depends on it.

**Status:** Architecture requirement only. No runtime implementation is implied by this document.
