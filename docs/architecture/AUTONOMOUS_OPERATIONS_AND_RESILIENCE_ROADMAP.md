# نقشهٔ راه عملیات خودگردان، تاب‌آوری و چرخهٔ بیداری طلوع

## وضعیت و دامنه

این سند نقشهٔ معماری و ترتیب وابستگی‌ها را تعریف می‌کند؛ نوشتن آن به معنی پیاده‌سازی اجزا نیست. وضعیت اجرایی فقط وقتی «تکمیل‌شده» می‌شود که کد، آزمون‌های پذیرش و CI موفق برای همان دامنه وجود داشته باشد.

هدف، اجرای مأموریت‌های چندساعته و چندروزه با دخالت روزمرهٔ حداقلی مالک است. بدن طلوع باید مستقل از session و دسترس‌پذیری هر مدل کار کند؛ مغز متصل‌شده مدیر عملیاتی اصلی در محدودهٔ سیاست‌هاست. policy engine، ثبت وقایع، کنترل منابع و توقف اضطراری نباید به همان مغز وابسته باشند.

## واژگان و وضعیت‌های عملیاتی

وضعیت عملیاتی هر میزبان/عامل/سرویس باید صریح و پایدار باشد:
- `active`: آمادهٔ کار.
- `busy`: در حال اجرای کار.
- `waiting`: منتظر ورودی، منبع، تأیید یا وابستگی.
- `scheduled_rest`: استراحت عمدی با زمان پایان ثبت‌شده.
- `stopped`: توقف صریح و بدون زمان بیداری خودکار.
- `faulted`: خرابی ناخواستهٔ تشخیص‌داده‌شده.
- `recovering`: بازیابی کنترل‌شده.

تغییر وضعیت باید actor، علت، زمان، نسخهٔ سیاست و correlation ID داشته باشد. «عدم پاسخ» به‌تنهایی علت خرابی را ثابت نمی‌کند؛ ابتدا باید توقف عمدی، محدودیت شبکه/برق و وضعیت میزبان بررسی شود.

## اجزای منطقی و مرز اعتماد

### ۱. مدیر عملیات و مغز اصلی
- مغز متصل‌شده برنامه‌ریز و مدیر روزمرهٔ مأموریت‌ها، اولویت‌ها، عامل‌ها و تحویل کار است.
- بدن، صف، وضعیت مأموریت و checkpoint را مستقل از session مدل نگه می‌دارد.
- فراخوانی مدل کوتاه، محدود به timeout و بودجه است؛ یک درخواست بازِ چندروزه مجاز نیست.
- مغز فقط از ابزارهای scope‌شده استفاده می‌کند و نمی‌تواند policy، audit، سقف بودجه یا kill switch را تغییر دهد.

### ۲. مدیر مدل‌ها
- registry مدل‌ها و providerها، قابلیت‌ها، سطح حریم خصوصی و مسیر مجاز داده را نگه می‌دارد.
- سلامت، دسترس‌پذیری، latency، خطا، quota، اعتبار و هزینهٔ تخمینی را پایش می‌کند.
- انتخاب جایگزین بر اساس policy، توانایی، privacy tier، بودجه و رضایت مالک انجام می‌شود؛ failover به مدل آنلاین مجازتر، خودکار و ضمنی نیست.
- آستانهٔ هشدار، cooldown، محدودیت retry و رفتار هنگام اتمام اعتبار باید پیکربندی‌پذیر باشد.
- اعتبار/موجودی provider فقط در صورت وجود API معتبر یا دادهٔ قابل‌اعتماد «شناخته‌شده» محسوب می‌شود؛ در غیر این صورت وضعیت unknown ثبت می‌شود.

### ۳. هماهنگ‌کنندهٔ آفلاین
- مدل محلی از پیش نصب‌شده می‌تواند در قطع اینترنت پیام‌رسانی عملیاتی و هماهنگی محدود را انجام دهد.
- فقط به داده و ابزارهای Local-only و مجاز دسترسی دارد؛ نباید با دورزدن سیاست، دادهٔ خصوصی را به مسیر آنلاین بفرستد.
- رویدادهایی مانند خاموشی مغز اصلی، اتمام quota، صف کارهای معطل و نیاز به مداخله را ثبت و در صورت امکان اعلان می‌کند.
- اگر مدل محلی نیز در دسترس نباشد، منطق پایهٔ بدن و ثبت رویداد باید بدون مدل ادامه یابد.

### ۴. دو نگهبان مستقل
- **برای هر سرور تحت مدیریت حداقل یک جفت نگهبان مستقل لازم است:** یک نگهبان مدل/تحلیل و یک نگهبان ربات/سرویس. این جفت به‌ازای هر سرور تکرار می‌شود و منظور دو نگهبان سراسری برای همهٔ سرورها نیست. در صورت نیاز مقیاس‌پذیری، هر نقش می‌تواند بیش از یک نمونه داشته باشد.
- اعضای هر جفت باید تا حد امکان حساب/credential، process، مسیر پایش و failure-domain مستقل داشته باشند؛ اگر میزبان، برق یا شبکه مشترک است، آن وابستگی به‌عنوان single point of failure ثبت شود.
- نگهبان مدل از مسیر مدل/ارزیاب مستقل برای تشخیص سلامت و ارزیابی شواهد استفاده می‌کند.
- نگهبان ربات از health probeها، heartbeat، process/service status و سیگنال‌های میزبان استفاده می‌کند.
- آن‌ها یافته‌ها را با شناسهٔ رخداد مشترک تبادل می‌کنند، اما شکست یکی نباید دیگری را بی‌صدا کند.
- هیچ‌کدام مجاز نیستند policy یا شواهد خود را پاک کنند یا بدون مجوز به داده/ابزارهای مالک دسترسی پیدا کنند.
- اگر هر دو به یک میزبان، برق، شبکه یا credential مشترک وابسته باشند، استقلال واقعی ندارند؛ وابستگی‌های مشترک باید در threat model آشکار شوند.

### ۵. تعمیرکار
- تعمیرکار پس از تشخیص و طبقه‌بندی رخداد فعال می‌شود؛ تعمیرکار نباید تنها داور تغییر خودش باشد.
- تشخیص، پیشنهاد، اقدام، تست پس از تعمیر و نتیجه هر کدام جداگانه ثبت می‌شوند.
- تغییرات کد/پیکربندی ابتدا در sandbox یا محیط جایگزین آزمایش می‌شوند.
- بازبینی مستقل، معیار پذیرش، backup و rollback پیش از انتشار لازم است.
- دسترسی ممتاز، تغییر policy، تغییر credential، هزینهٔ جدید یا حذف دادهٔ حیاتی نیازمند approval صریح مالک است.

### ۶. Wake Controller
- کنترل‌گر بیدارباش کوچک، مستقل و حداقلی است؛ وظیفه‌اش فقط نگهداری زمان پایان استراحت و فعال‌سازی مجدد اجزای تعیین‌شده در زمان مقرر است.
- در طول استراحت زمان‌دار، خودش health monitoring، بررسی صف، تحلیل خرابی یا تعمیر انجام نمی‌دهد.
- باید حتی‌الامکان روی مسیر/میزبان مستقلی از اجزای خاموش‌شده اجرا شود.
- اگر گوشی/میزبان خاموش، بدون برق یا فاقد مسیر شبکه باشد، نرم‌افزار روی همان دستگاه نمی‌تواند آن را روشن کند. بیداری در این وضعیت به میزبان مستقل، سخت‌افزار wake-capable یا مسیر انرژی/شبکهٔ مستقل نیاز دارد.

## قانون قطعی استراحت زمان‌دار مالک

وقتی مالک دستور می‌دهد «تا زمان مشخص هیچ کاری نکنید»:
1. دستور با زمان پایان مطلق، منطقهٔ زمانی نمایشی، actor، scope و شناسهٔ audit پایدار ثبت می‌شود.
2. مغز اصلی، هماهنگ‌کنندهٔ آفلاین، نگهبان مدل و نگهبان ربات تا زمان مقرر خاموش/غیرفعال می‌شوند؛ هیچ‌کدام پایش یا نظارت عملیاتی انجام نمی‌دهند.
3. تعمیرکار نیز در این بازه فعال نمی‌شود. رخداد خرابی احتمالی در طول استراحت بررسی عملیاتی نمی‌شود.
4. فقط Wake Controller حداقلی باقی می‌ماند؛ هیچ worker، heartbeat monitor یا مدل دیگری نباید پنهانی نقش نگهبان را ادامه دهد.
5. در زمان مقرر، Wake Controller ابتدا نگهبان مدل و نگهبان ربات را فعال می‌کند.
6. دو نگهبان وضعیت میزبان و مغز اصلی را بررسی می‌کنند. اگر مغز آماده بود، عملیات مجاز از سر گرفته می‌شود؛ اگر پاسخ نداد، رخداد ثبت و escalation/اعلان انجام می‌شود و تعمیرکار طبق policy فعال می‌شود.
7. دستور استراحت بر schedule عادی، پایش خرابی و تعمیر خودکار غالب است. پس از پایان زمان استراحت، رخدادهای معوق ارزیابی می‌شوند.
8. دستور «توقف کامل» بدون زمان پایان با استراحت زمان‌دار متفاوت است و نباید خودکار بیدار شود، مگر مالک صریحاً زمان/شرط بیداری تعریف کرده باشد.

ثبت وقایع باید زمان دستور، زمان پایان برنامه‌ریزی‌شده، تلاش بیدارباش، وضعیت هر جزء، نتیجهٔ بررسی دو نگهبان، علت عدم پاسخ، زمان فعال‌شدن تعمیرکار و زمان ازسرگیری را نگه دارد.

## داده، حریم خصوصی و اختیار

- داده‌ها حداقل به سه سطح تقسیم می‌شوند: Local-only، Sanitized advisory و Online-eligible.
- دادهٔ خام خصوصی فقط در مسیر محلی و مجاز می‌ماند؛ انتقال sanitized نیز نیازمند سیاست و مجوز است.
- کلیدها در secret store نگهداری می‌شوند و در prompt، memory، log یا repository قرار نمی‌گیرند.
- عملیات مالی، قرارداد الزام‌آور، ارسال عمومی، دسترسی ممتاز و تغییر سیاست بر اساس سقف اختیار و approval gate کنترل می‌شوند.
- مالک باید بتواند وضعیت، مجوز، بودجه، schedule، حالت خودکار/دستی، pause، stop و kill switch را مشاهده و کنترل کند.
- هر اقدام باید هویت عامل، ابزار، هدف، scope، ورودی/خروجی حساسِ پالایش‌شده، نتیجه و شناسهٔ سیاست را ثبت کند.

## ترتیب اجرای مرحله‌ای و وابستگی‌ها

| مرحله | خروجی مستقل | وابستگی/معیار پذیرش | وضعیت |
|---|---|---|---|
| O0 | قراردادهای نسخه‌دار health، event/audit، وضعیت عملیاتی و policy decision | قراردادهای TypeScript و تست‌های امنیتی/انتقال حالت پیاده‌سازی شدند؛ CI Push #194 و PR #195 سبز روی `b38539554a753b692ce2a490aa7ec63c925e7c79` | تکمیل‌شده (قرارداد پایه؛ نه سرویس‌های اجرایی) |
| O1 | تکمیل reconciliation مجاز occurrence در ۵د-۳ | settlement فقط برای نتیجهٔ terminal تطبیق‌یافته، policy scope مالک، audit اتمیک و concurrency test | تکمیل‌شده (policy-scoped؛ CI سبز) |
| O2 | scheduler daemon و worker pool محدود | lease، heartbeat، backpressure، graceful shutdown، نظارت worker و restart recovery بدون replay مبهم | O2-1 تا O2-6c و O2-7a (Linux systemd adapter) تکمیل و CI سبز؛ watchdog مستقل، backoff پایدار، تشخیص hung process، adapterهای Windows/Android/container و recovery چندمیزبانه/برق باقی‌اند |
| O3 | مدیر عملیات مستقل از session مغز | mission supervisor، durable queue، checkpoint، timeout و بازیابی مأموریت | برنامه‌ریزی‌شده |
| O4 | مدیر مدل‌ها و مسیریابی/failover | quota/health/latency/cost، privacy policy، circuit breaker و تست قطع provider | برنامه‌ریزی‌شده |
| O5 | هماهنگ‌کنندهٔ آفلاین | مدل محلی از پیش آماده، محدودیت Local-only، تست قطع کامل اینترنت | برنامه‌ریزی‌شده |
| O6 | دو نگهبان مستقل | مسیرهای پایش و مجوز جدا، correlation، تشخیص false positive و خرابی مشترک | برنامه‌ریزی‌شده |
| O7 | Wake Controller و استراحت زمان‌دار | خاموشی واقعی همهٔ ناظران در بازه؛ wake ابتدا دو نگهبان؛ تست ساعت/برق/شبکه | برنامه‌ریزی‌شده |
| O8 | تعمیرکار ایزوله و مستقل | تشخیص، sandbox، reviewer مستقل، تست پس از تعمیر و rollback | برنامه‌ریزی‌شده |
| O9 | self-development کنترل‌شده | پیشنهاد تا انتشار مرحله‌ای، provenance، approval و rollback | برنامه‌ریزی‌شده |
| O10 | تاب‌آوری چندمیزبانه و هزینه | آزمون خرابی میزبان، backup/restore، capacity و هزینهٔ واقعی | برنامه‌ریزی‌شده |

ترتیب فوق یک زنجیرهٔ وابستگی است، نه تعهد به پیاده‌سازی همهٔ اجزا در یک مرحله. هر مرحله باید به زیرگام‌های کوچک‌تر شکسته شود و تنها پس از آزمون و CI موفق تکمیل اعلام گردد.

## معیارهای پذیرش سراسری

- restart فرایند یا میزبان نباید مأموریت durable را بی‌ردپا حذف کند.
- نتیجهٔ نامعلوم side effect خارجی هرگز به‌صورت خودکار و کورکورانه replay نشود؛ idempotency و reconciliation لازم است و exactly-once وعده داده نمی‌شود.
- خرابی یک نگهبان نباید دیگری را از کار بیندازد یا مخفی کند.
- آزمون استراحت ثابت کند که در بازهٔ تعیین‌شده هیچ نگهبان، مدل یا تعمیرکاری پایش انجام نداده است و فقط Wake Controller فعال مانده است.
- تست بیدارباش باید روشن‌سازی دو نگهبان، ارزیابی مغز، escalation و تعمیر کنترل‌شده را پوشش دهد.
- آزمون‌های قطع برق/شبکه محدودیت واقعی میزبان را ثبت کنند؛ نرم‌افزار خاموش‌کنندهٔ خودش را قادر به روشن‌کردن همان سخت‌افزار فرض نکند.
- تمام اقدامات خودکار در محدودهٔ policy، بودجه و مجوز بمانند و شواهد قابل ممیزی داشته باشند.

## ارتباط با اسناد دیگر

- قابلیت‌های محصول و وضعیت شواهد: `CAPABILITIES.md`
- قوانین همکاری و ترتیب اجرا: `GOVERNANCE_AND_EXECUTION.md`
- زمان‌بندی و بیدارباش پایه: `SCHEDULER_AND_WAKEUP.md`
- مسیریابی و failover مغز: `BRAIN_ROUTING_AND_FAILOVER.md`
- بدن مستقل و کنترل مالک: `AUTONOMOUS_BODY_AND_OWNER_CONTROL.md`
- مرجع workflow و سازگاری موبایل: `N8N_MOBILE_REFERENCE_AND_ROADMAP.md`

## وضعیت فعلی پیاده‌سازی

در زمان نگارش این نقشه:
- زیرگام‌های scheduler تا ۵د-۲ دارای کد و CI موفق روی commit `739b915fa1b20e2233ef765dde84b4c52da21a04` هستند.
- O0 قرارداد پایه در `src/operations/operational-contracts.ts` و `tests/operational-contracts.test.mjs` پیاده‌سازی شده؛ Domain contract tests، TypeScript typecheck و production build در هر دو CI Push #194 و PR #195 روی commit `b38539554a753b692ce2a490aa7ec63c925e7c79` موفق‌اند. این milestone به معنی وجود health monitor، audit persistence یا policy service اجرایی نیست.
- ۵د-۳ settlement policy-scoped پیاده‌سازی و در CI تأیید شده است: فقط execution نهایی با project/workflow/version/idempotency/input منطبق پذیرفته می‌شود؛ policy scope مالک بررسی و تغییر وضعیت + audit در یک تراکنش اتمیک ثبت می‌شوند. این milestone احراز هویت، endpoint سرور یا اتصال claimهای واقعی حساب مالک را فراهم نمی‌کند؛ فراخوان باید از مسیر سرور مورداعتماد و پس از احراز هویت انجام شود.
- O2-1 تا O2-5 و O2-6a/O2-6b شامل worker pool، حلقهٔ مدیریت‌شده، heartbeat اجرای occurrence، backpressure محلی SQLite، inventory و assessment lease منقضی، و registry پایدار process incarnation، پیاده‌سازی و در CI تأیید شده‌اند. process supervisor، بازیابی خودکار process پس از restart و هماهنگی چندمیزبانه هنوز باقی‌اند. supervisor مأموریت، مدیر مدل‌ها، هماهنگ‌کنندهٔ آفلاین، دو نگهبان، Wake Controller و تعمیرکار نیز هنوز قابلیت اجرایی تکمیل‌شده نیستند.


## جزئیات زیرگام‌های O2

- **O2-1 — batch محدود:** `runSchedulerWorkerPoolTick` claimها را تا سقف concurrency می‌گیرد و از dispatcher پایدار استفاده می‌کند؛ یک فراخوانی یک‌باره است و daemon نیست. تکمیل و CI-تأییدشده روی commit `d669700e729d350f1af7890811cec19a8a1c5748` (Push #214 و PR #215).
- **O2-2 — حلقهٔ lifecycle-managed (تکمیل و CI-تأییدشده):** `startManagedSchedulerLoop` نخستین tick را اجرا می‌کند، tickها را بدون هم‌پوشانی و با فاصله پس از پایان هر tick زمان‌بندی می‌کند، خطای گذرا را گزارش می‌دهد و در `stop()` زمان‌بندی بعدی را متوقف کرده و منتظر tick جاری می‌ماند. Domain tests، typecheck و build در Push #228 و PR #229 روی commit `7058d35ea92af45c136bb0c2f88532e157bfee40` موفق شدند.
- مرز O2-2: لغو اجباری handler یا side effect انجام نمی‌دهد؛ توقف آن graceful است. heartbeat در O2-3، backpressure محلی SQLite در O2-5 تکمیل شده‌اند؛ supervisor فرایند و بازیابی پس از restart هنوز زیرگام‌های بعدی‌اند.

- **O2-3a — primitive تمدید lease (تکمیل و CI تأییدشده):** عملیات اتمیک و owner-scoped برای تمدید lease مربوط به occurrence فعال در وضعیت‌های `claimed` و `dispatching`. lease منقضی، worker اشتباه و occurrence نهایی قابل تمدید نیستند.
- **O2-3b — heartbeat در worker pool (تکمیل و CI تأییدشده):** هر dispatch فعال یک heartbeat زمان‌بندی‌شده با فاصلهٔ پیش‌فرض یک‌سوم lease دارد؛ تمدیدها برای هر occurrence مستقل‌اند، هم‌پوشانی heartbeat یک occurrence جلوگیری می‌شود و در پایان dispatch timer پاک و تمدید در حال اجرا await می‌شود. شکست تمدید به‌صورت `heartbeatError` گزارش می‌شود، اما dispatch را به replay خودکار یا وضعیت terminal ساختگی تبدیل نمی‌کند.
- شواهد CI: Push #242 و PR #243 روی commit `103be688fbe83ad23fc0771de9a03e170c5d08a6`؛ Domain tests، typecheck و build همگی موفق.
- مرز O2-3b: heartbeat فقط تا زمانی که tick و dispatch زنده‌اند اجرا می‌شود؛ هنوز process supervisor، تشخیص قطعی مرگ worker، backpressure سراسری، restart recovery و هماهنگی چندمیزبانه وجود ندارد. شکست heartbeat به معنی توقف اجباری handler نیست؛ نتیجهٔ نامعلوم همچنان تابع قواعد quarantine و reconciliation است.


- **O2-3c — واکنش به رد قطعی تمدید lease (تکمیل و CI تأییدشده):** خطای `SchedulerStoreConflictError` از خطای موقت ذخیره‌سازی تفکیک می‌شود. رد قطعی تمدید، `AbortSignal` را به durable dispatcher و handlerهای workflow منتقل می‌کند تا اجرای cooperative متوقف و وضعیت اجرای آن `cancelled` ثبت شود؛ خطای موقت فقط گزارش می‌شود و به‌تنهایی موجب لغو کار نمی‌شود.
- مرز O2-3c: لغو فقط cooperative است؛ handler یا side effect خارجی که به AbortSignal واکنش نشان ندهد، به‌زور متوقف نمی‌شود. نتیجهٔ مبهم همچنان نیازمند reconciliation است؛ heartbeat به‌تنهایی process supervisor یا بازیابی پس از crash نیست. Domain tests، TypeScript typecheck و production build در Push #246 و PR #247 روی commit `e9bc628229bef67a1a3d723dbb56e7e1542ecbb8` موفق شدند.


- **O2-4a — فهرست‌برداری فقط‌خواندنی leaseهای منقضی (تکمیل و CI تأییدشده):** متد listExpiredOccurrences در مرز SchedulerStore و adapter SQLite، occurrenceهای فعال claimed و dispatching با lease منقضی‌شده را بر اساس زمان انقضا مرتب و با limit برمی‌گرداند. این عملیات هیچ stateای را تغییر نمی‌دهد و برای ساخت مرحله‌ای worker supervisor/health inspector دادهٔ مشاهده‌ای فراهم می‌کند.
- شواهد CI: Domain contract tests، TypeScript typecheck و production build در Push #260 و PR #261 روی commit `4c0016efaa039119ae5735a1d0abaee23c8c5c5f` موفق شدند.
- مرز O2-4a: lease منقضی فقط نشان‌دهندهٔ از دست رفتن تمدید در مهلت است، نه اثبات مرگ فرایند یا نبود side effect. reclaim کردن claim و quarantine کردن dispatch مبهم همچنان فقط از مسیر قواعد اتمیک موجود انجام می‌شود؛ این زیرگام به‌تنهایی supervisor یا recovery نیست.

- **O2-4b — ارزیابی خالص مسیر رسیدگی به lease منقضی (تکمیل و CI تأییدشده):** تابع `assessExpiredOccurrence` موردهای `claimed` را فقط نامزد بازیابی از مسیر claim اتمیک و موردهای `dispatching` را نامزد reconciliation طبقه‌بندی می‌کند. این تابع pure است، ورودی را تغییر نمی‌دهد و timestamp/وضعیت را اعتبارسنجی می‌کند. Domain contract tests، TypeScript typecheck و production build در هر دو CI Push #270 و PR #271 روی commit `2c1b7d06d0a29b6853d3c0f6e14d0f62bb1f5369` موفق شدند.
- مرز O2-4b: ارزیابی بر اساس snapshot است و اثبات مرگ worker نیست؛ هر اقدام باید با دادهٔ تازه و شرط اتمیک در store انجام شود. برای `dispatching` هیچ replay خودکاری مجاز نیست.

## زیرگام O2-5 — Backpressure سراسری و سقف پایدار اجرای هم‌زمان

- [x] افزودن تنظیم پایدار `maxActiveOccurrences` به کنترل scheduler با مقدار پیش‌فرض ۳۲ و بازهٔ معتبر ۱ تا ۱۰۲۴.
- [x] حفظ سازگاری snapshotهای قدیمی SQLite؛ در صورت نبود فیلد جدید، مقدار پیش‌فرض امن هنگام خواندن اعمال می‌شود.
- [x] محاسبه و اعمال ظرفیت کل در همان تراکنش اتمیک `claimDueOccurrences`؛ تمام workerهای متصل به همان فایل SQLite از یک سقف مشترک پیروی می‌کنند.
- [x] احتساب وضعیت‌های `claimed`، `dispatching` و `reconciliation_required` در بودجهٔ ظرفیت؛ بازیابی claim منقضی ظرفیت تازه مصرف نمی‌کند و dispatch مبهم تا reconciliation ظرفیت را اشغال نگه می‌دارد.
- [x] افزودن تست‌های چند اتصال برای سقف مشترک، بازیابی claim، آزادشدن ظرفیت پس از settlement، quarantine dispatch مبهم، سازگاری دادهٔ قدیمی و اعتبارسنجی مقدار.
- وضعیت: تکمیل‌شده و CI تأییدشده؛ commit `ba53be22e3ef99ec2418f3c3aee9fa414489e1ec`، Push #292 و PR #293 هر دو موفق شدند. Domain contract tests، TypeScript typecheck و production build در CI همان commit سبز است.
- محدودیت: سقف فقط برای workerهایی سراسری است که از همان فایل SQLite محلی و تراکنش‌های آن استفاده می‌کنند؛ اشتراک فایل SQLite روی filesystem شبکه‌ای یا چند میزبان پشتیبانی/تضمین نمی‌شود. این قابلیت rate limit زمانی، quota منابع CPU/RAM، سقف backlog یا محدودیت per-project/per-provider نیست.
- امنیت: تغییر این سقف باید از مسیر server-side مورداعتماد و با مجوز مالک انجام شود؛ این زیرگام endpoint احراز هویت یا پنل مدیریتی اضافه نمی‌کند.
- الگوهای بررسی‌شده: [BullMQ Global Concurrency](https://docs.bullmq.io/guide/queues/global-concurrency) سقف مشترک بین workerها را از concurrency محلی جدا می‌کند؛ [Temporal Task Queues](https://docs.temporal.io/task-queue) دریافت task را به ظرفیت آزاد worker پیوند می‌دهد؛ [SQLite Isolation](https://www.sqlite.org/isolation.html) تراکنش‌های serializable و تک‌نویسنده را توضیح می‌دهد و [SQLite WAL](https://www.sqlite.org/wal.html) تصریح می‌کند WAL برای چند میزبان/فایل‌سیستم شبکه‌ای مناسب نیست. طراحی طلوع این الگوها را با قرارداد مستقل و تراکنش SQLite خود پیاده می‌کند و کدی از پروژه‌ها کپی نشده است.



## زیرگام O2-6a — بازرسی supervisor برای leaseهای منقضی (فقط‌خواندنی)

- [x] افزودن `inspectExpiredSchedulerLeases` در `src/scheduler/expired-lease-supervisor.ts`؛ این تابع inventory پایدار O2-4a را با طبقه‌بندی خالص O2-4b ترکیب می‌کند.
- [x] ارائهٔ گزارش محدود با شمار نامزدهای `claim_recovery_candidate` و `dispatch_reconciliation_candidate`، جزئیات occurrence و خلاصهٔ هر worker شامل تعداد و قدیمی‌ترین انقضای lease.
- [x] اعتبارسنجی timestamp canonical UTC و limit در بازهٔ ۱ تا ۱۰٬۰۰۰؛ خروجی workerها بر اساس شناسه مرتب می‌شود.
- [x] تست‌های گزارش خالی، گروه‌بندی چند worker، تفکیک مسیرها، انتقال limit و ورودی نامعتبر اضافه شدند.
- وضعیت: تکمیل و CI تأییدشده؛ commit `4697a5b41a0bfe0e3d6e8a809028cebd64a5cc40`، Push #297 و PR #298 هر دو موفق شدند؛ Domain tests، TypeScript typecheck و production build سبز هستند.
- مرز ایمنی: inspection فقط‌خواندنی است؛ نه مرگ process را اثبات می‌کند و نه state را تغییر می‌دهد. reclaim فقط از claim اتمیک، و dispatch مبهم فقط از reconciliation موجود قابل پیگیری است؛ replay کورکورانه ممنوع است.
- محدودیت: هنوز worker registry/heartbeat مستقل، process supervisor، توقف/راه‌اندازی مجدد process، تشخیص میزبان خاموش یا recovery پس از restart پیاده‌سازی نشده است.


## زیرگام O2-6b — ثبت پایدار حضور و چرخهٔ عمر Worker

- [x] `WorkerRegistryStore` مستقل از occurrence leaseها تعریف شد؛ هر worker process با `workerId` منطقی و `instanceId` یکتای incarnation ثبت می‌شود.
- [x] adapter `SqliteWorkerRegistryStore` با جدول مستقل، WAL، durability و index انقضای lease افزوده شد؛ دادهٔ worker با schema زمان‌بند موجود تداخل نسخه ندارد.
- [x] heartbeat فقط وقتی پذیرفته می‌شود که instance در حالت active و lease قبلی هنوز معتبر باشد؛ process با lease منقضی نمی‌تواند همان incarnation را زنده‌سازی کند و باید با instanceId تازه ثبت شود.
- [x] وضعیت‌های active → stopping → stopped یک‌طرفه‌اند؛ توقف، lease را در همان زمان پایان می‌دهد.
- [x] گزارش سلامت صرفاً مشاهده‌ای است: active با lease معتبر = healthy؛ active با lease منقضی = suspected_unavailable؛ توقف‌ها جدا نمایش داده می‌شوند.
- [x] حلقهٔ مدیریت‌شده به‌صورت اختیاری registry را در startup ثبت می‌کند، مستقل از tickها heartbeat می‌فرستد و در shutdown ابتدا stopping، سپس پس از پایان tick جاری stopped ثبت می‌کند.
- وضعیت: تکمیل و CI تأییدشده؛ commit `9a51daf41d4d5a49b4a9adaf214517a2f742b112`، Push #301 و PR #302 هر دو موفق شدند؛ Domain tests، TypeScript typecheck و production build در هر دو اجرا سبز هستند.
- مرز: این capability worker registry/heartbeat و graceful lifecycle است، نه process supervisor. عدم heartbeat علت قطعی مرگ نیست؛ هیچ kill/restart خودکار یا replay رخ نمی‌دهد.
- محدودیت deployment: SQLite محلی برای یک میزبان مناسب است؛ این زیرگام ادعای worker registry توزیع‌شده، HA چندمیزبانه یا جایگزینی Redis/PostgreSQL را ندارد.
- الگوی مرجع n8n: queue mode در n8n نقش main را از workerهای اجرا جدا می‌کند، امکان افزودن/حذف worker دارد و برای worker health endpointهای `/healthz` و `/healthz/readiness` را مستند کرده است. طلوع همین تفکیک control/execution و health visibility را با registry پایدار و heartbeat lease-based مستقل طراحی می‌کند؛ نه کد n8n را کپی می‌کند و نه فناوری Redis را بدون نیازسنجی تحمیل می‌کند. مرجع: https://docs.n8n.io/hosting/scaling/queue-mode/ (بخش Worker server و View running workers).


## زیرگام O2-6c — هماهنگ‌کنندهٔ بازیابی کنترل‌شدهٔ Worker

### تصمیم طراحی

- registry و lease فقط سیگنال حضور هستند؛ انقضای heartbeat هرگز به‌تنهایی مجوز restart یا اثبات مرگ process نیست.
- `runWorkerRecoverySupervisorTick` یک گذر محدود و غیرهم‌پوشان است که registry، inventory occurrenceهای منقضی و یک host-specific `WorkerProcessController` را هماهنگ می‌کند.
- `WorkerProcessController.inspect` فقط در صورت مشاهدهٔ مستقل process manager/OS مجاز است `not_running` برگرداند. پاسخ `running` یا `unknown` fail-closed است و restart نمی‌کند.
- قبل از هر بررسی/اقدام، callback سیاست مورداعتماد `isRecoveryAllowed` بررسی می‌شود. scheduled_rest و stopped باید از این مسیر false بدهند؛ در این حالت حتی process inspection هم انجام نمی‌شود.
- restart با کلید پایدار `worker-recovery:{workerId}:{instanceId}` درخواست می‌شود تا retry پس از crash ناظر، process تکراری نسازد. adapter میزبان موظف است این کلید را idempotent نگه دارد.
- process تازه خودش در startup یک `instanceId` نو در registry ثبت می‌کند؛ supervisor فقط پس از پاسخ موفق restart، incarnation قبلی را stopped می‌کند.
- وجود incarnation سالم جایگزین برای همان worker منطقی، restart اضافی را مسدود می‌کند.

### مرز اجرای مأموریت و side effect

- restart worker به معنی replay کردن اجرای قبلی نیست.
- occurrenceهای claimed فقط از مسیر claim اتمیک scheduler و پس از انقضای lease قابل دریافت مجدد هستند.
- occurrenceهای dispatching مبهم فقط از مسیر reconciliation موجود پیگیری می‌شوند؛ این supervisor نه settle می‌کند و نه dispatch را دوباره اجرا می‌کند.
- خطای host adapter، پاسخ نامعتبر یا خطای registry باید به‌صورت نتیجهٔ جدا گزارش شود؛ وضعیت موفقیت ساختگی ممنوع است.

### محدودیت و کار بعدی

این زیرگام قرارداد و هماهنگ‌کنندهٔ قابل‌آزمون است؛ هنوز adapter واقعی برای systemd، Windows Service، Android service یا container orchestrator نصب/پیاده‌سازی نشده است. process زنده اما hung، مانیتورینگ سلامت میزبان، backoff پایدار و recovery چندمیزبانه در گام‌های بعدی باقی می‌مانند. هیچ restart واقعی میزبان با تست mock ادعا نمی‌شود.

**وضعیت:** تکمیل و CI تأییدشده؛ commit `4295cef29b3673aad1c30903d1feceadac25c32f`، Push #320 و PR #321 هر دو موفق شدند؛ Domain contract tests (۱۱۰ تست)، TypeScript typecheck و production build سبز هستند.


## O2-7 — Independent watchdog and host-level recovery

Reference decisions and the first executable protocol slice are documented in `docs/architecture/WATCHDOG_PROTOCOL_AND_FAILURE_DOMAINS.md`.

Goal: make the Operations Manager recoverable during long owner absences, with a 20-day unattended availability target. O2-7 is a multi-part stage; completion of one adapter does not mean the whole watchdog/recovery capability is complete.

1. **O2-7a — Linux systemd worker adapter (implemented; CI-verified):** allowlisted service mapping, OS-level state inspection, safe start-only recovery, systemd invocation identity and healthy replacement registration handshake. Design: `docs/architecture/SYSTEMD_WORKER_PROCESS_CONTROLLER.md`. Commit `b16a24df8c03e0a456f22844957c996845f46a15`; Push run ID `51997361922` and PR run ID `51997364004` (both success; 118 domain tests, typecheck and production build).
2. **O2-7b — independent watchdog protocol and failure-domain topology (protocol + durable registry implemented; CI-verified):** `src/scheduler/watchdog-protocol.ts` defines per-server model + robot/service guard roles, explicit process/host/credential/network/power domains, topology assessment, authenticated/fresh heartbeat identity, sequence-watermark replay checks, owner-rest/stopped suppression and fail-closed pair states. `src/storage/watchdog-registry-store.ts` persists topology revisions and latest accepted heartbeats/sequence watermarks atomically in SQLite (WAL/FULL), with compare-and-swap updates and per-server isolation. Tests: `tests/watchdog-protocol.test.mjs` and `tests/watchdog-registry-store.test.mjs`. Design/reference comparison: `docs/architecture/WATCHDOG_PROTOCOL_AND_FAILURE_DOMAINS.md`. Commit `d2d68207b6df99a28a7a6a89923a0c95865a3528`; Push run `52004933243` and PR run `52004936418` both success for implementation/typecheck/build; after the full registry tests were added, Push run `52004955314` and PR run `52004960101` both success with 138 domain tests, typecheck and production build. No guard daemons, cryptographic transport, notifications or multi-host provisioning are claimed.
3. **O2-7c — durable restart policy (implemented; CI-verified):** SQLite-persisted exponential backoff with bounded jitter, per-worker attempt budget, persisted cooldown, crash-loop quarantine, owner-authorized clear and healthy-stability reset. Code/test commit `f655894c113779a7e408b8933b291224e641e9eb`; Push run `52012282982` and PR run `52012287346` both succeeded (169/169 domain tests, TypeScript typecheck and production build). This verifies the policy library and recovery-supervisor integration under tests, not a deployed autonomous daemon.
4. **O2-7d — additional host adapters (partially implemented):** O2-7d1 adds a Docker Engine adapter for pre-provisioned containers with exact-incarnation fencing and start-only recovery; implementation and tests are CI-verified on commit `b9cc7b58cda686dd7b0d44574ab37b94fbcbb29a` (Push `52016023278`, PR `52016027437`; 175/175 tests, typecheck and build all passed). Windows Service Control Manager and native non-root Android companion adapters remain planned, each requiring platform-specific implementation and tests. See `docs/architecture/DOCKER_WORKER_PROCESS_CONTROLLER.md`. Each adapter needs its own reference comparison and platform-specific tests.
5. **O2-7e — hung-process and host health handling (planned):** distinguish process-alive from application-healthy; terminate only Toloou-owned isolated process boundaries under policy, preserve evidence and reconcile side effects.
6. **O2-7f — offline coordinator/model runtime (planned):** local-only access, health and capability benchmarks, and graceful degradation.
7. **O2-7g — multi-host and power recovery (planned):** second-host/hardware recovery for full host power-off; same-device software cannot power itself on.
8. **O2-7h — fault injection and 20-day soak tests (planned):** process, host, network, power, storage, model and watchdog failures.

Acceptance: OS-level observation confirms manager restart; duplicate restart is prevented; hung process is isolated; replacement passes readiness; in-flight work is reconciled; host-off recovery succeeds only where independent hardware/host exists; every action is audited. All items remain planned until code and CI evidence exist.

## تکمیل الزام کارکرد ۲۰روزه و نگهبان مستقل (۲۶ دسامبر ۲۰۲۶)

این تکمیل، پروفایل پذیرش کلان را دقیق می‌کند و وضعیت اجزای اجرایی فعلی را تغییر نمی‌دهد:

- هدف عملیاتی، ۲۰ روز کارکرد بدون حضور مالک است؛ مدیر اصلی باید در برابر توقف ناخواسته پایش شود و در صورت مجازبودن از طریق service manager/host controller قابل بازیابی باشد.
- **برای هر سرور تحت مدیریت یک جفت نگهبان مستقل (مدل + ربات/سرویس) provision می‌شود**؛ تعداد دو، حداقلِ هر سرور است و نباید به‌اشتباه دو نگهبان برای کل شبکه تفسیر شود. مدل آفلاین محلی از پیش آماده نیز نقش هماهنگ‌کننده/تحلیل‌گر مستقل خود را دارد.
- معماری باید نگهبان رباتی مستقل و مدل آفلاین محلی از پیش آماده داشته باشد. زمان‌بند و نگهبان نباید در همان process مدیر یا صرفاً روی گوشی شخصی مالک قرار گیرند. مدل آفلاین نقش تحلیل/تشخیص محلی دارد؛ نگهبان ربات نقش پایش و کنترل عملیاتی محدود و مجاز را دارد.
- جداسازی failure-domain باید صریح باشد: process، credential، میزبان، شبکه و منبع برق مشترک ثبت شوند. اگر دو نگهبان ظاهراً مستقل‌اند اما هر دو به یک میزبان/برق/شبکه وابسته‌اند، این وابستگی باید به‌عنوان single point of failure گزارش شود.
- تشخیص not_running فقط از adapter مورداعتماد سیستم‌عامل/مدیر سرویس پذیرفته می‌شود؛ heartbeat منقضی یا عدم پاسخ صرفاً suspected/unknown است. فرایند hung یا وضعیت نامعلوم نباید با restart کور یا replay اجرای مبهم مدیریت شود.
- بازیابی باید کلید idempotent، backoff پایدار، سقف restart، crash-loop protection، checkpoint، reconciliation، ثبت شواهد و اعلان خارج از میزبان را داشته باشد.
- این هدف نباید به روشن‌بودن گوشی مالک وابسته باشد. برای میزبان خاموش/بی‌برق، نیاز به میزبان دوم روشن یا سخت‌افزار/مسیر برق و wake مستقل وجود دارد؛ هیچ ادعای روشن‌کردن همان سخت‌افزار از طریق نرم‌افزار داخل آن پذیرفته نیست.
- دستور مالک برای scheduled_rest یا stopped بر بازیابی خودکار مقدم است. نگهبان‌ها حق ندارند توقف/استراحت عمدی را دور بزنند. در بازهٔ استراحت فقط Wake Controller حداقلی طبق قرارداد موجود فعال می‌ماند.
- پذیرش ۲۰روزه نیازمند آزمون ترکیبی شبیه‌سازی‌شده و soak test واقعی است: توقف manager، خرابی guard، قطع شبکه/برق، میزبان خاموش، بازگشت میزبان، اعلان، بازیابی checkpoint، جلوگیری از تکرار side effect و رعایت استراحت زمان‌دار.

**وضعیت:** نیازمندی/معیار پذیرش؛ O6 تا O10 همچنان برنامه‌ریزی‌شده‌اند و هیچ‌کدام صرفاً با این متن تکمیل‌شده محسوب نمی‌شوند.

### O2-7b1 — cryptographic heartbeat authentication
- Added `src/scheduler/watchdog-authentication.ts`: Ed25519 signing and verification for a versioned, identity-bound heartbeat envelope; fixed algorithm, random nonce, bounded validity, key ID and fail-closed key resolution.
- Added `tests/watchdog-authentication.test.mjs` for valid/tampered signatures, key mismatch/revocation, rotation overlap, expiry, future issue time, malformed input and key-service outage.
- Research/design: `docs/architecture/WATCHDOG_AUTHENTICATION_TRANSPORT.md` (IETF RFC 9421 and OWASP secret/key management guidance).
- **Status: implemented in code, pending CI.** This is message authentication only. TLS/mTLS, Vault/OS-keystore provisioning, durable receiver integration, audit/notifications, independent guard processes and multi-host provisioning remain open. Signatures do not encrypt traffic; recovery remains unauthorized by heartbeat evidence alone.

**O2-7b1 verification:** commit `ceeb8f3e1a6cdfaedee2a28a196eeb0ecd02c1ad`; Push run #453 (`52005766000`) and PR run #454 (`52005770933`) both succeeded. Domain contract tests: 149 passed, 0 failed; TypeScript typecheck and production build passed. This verifies the Ed25519 signing/verification library and tests only; Vault/keystore, TLS/mTLS, receiver-to-SQLite integration, audit/notifications and running guard daemons remain unimplemented.

### O2-7b2 — authenticated heartbeat ingress
- Added `src/scheduler/watchdog-heartbeat-receiver.ts`: a single trusted application ingress verifies the Ed25519 envelope and key resolver result before deriving `authenticated: true`, then submits to the existing SQLite registry for registered topology/incarnation, freshness and monotonic sequence enforcement.
- Added `tests/watchdog-heartbeat-receiver.test.mjs` for valid ingress, replay, tampering, unknown/revoked keys, unregistered identities, expiry, stale observations and registry failure.
- Research and boundaries: `docs/architecture/WATCHDOG_AUTHENTICATED_INGRESS.md` (IETF RFC 9421, OWASP Secrets Management, HashiCorp Vault AppRole guidance).
- **Status: implemented and CI-verified** on code/test commit `b8678cc256cb3ce0cb50472696c9478bf3e33b6c` (Push `52007722555`, PR `52007726292`). Not a network listener; TLS/mTLS, Vault/OS-keystore provisioning, guard daemons and multi-host recovery remain open. Verified heartbeat is observation only, not restart authority.


### O2-7b3 — atomic accepted-heartbeat security audit

The authenticated heartbeat receiver now supplies an audit event identity and the verified key ID/nonce to the SQLite registry. The registry writes the accepted heartbeat and its audit row inside the same transaction; any audit constraint/write failure rolls the heartbeat and sequence watermark back. Schema version 1 migrates transactionally to version 2 without discarding topology or heartbeat state.

The audit record stores only safe correlation metadata and a SHA-256 digest of the nonce; it never stores the raw nonce, signature envelope or key material. Reads are bounded to 1,000 rows. Only authenticated accepted heartbeats are persisted in this ledger. Rejected authentication attempts remain outside this durable table until a separate bounded/rate-limited sink is implemented, to avoid unauthenticated write amplification.

**Status:** implemented and CI-verified. Code/test commit `b8678cc256cb3ce0cb50472696c9478bf3e33b6c` passed Push run `52007722555` and PR run `52007726292`; documentation head `98bed48b4dfd0182d683fc94289d3008344dc410` passed Push run `52007785385` and PR run `52007788516`. Domain contract tests: 159 passed, 0 failed; TypeScript typecheck and production build passed. The append-only event table has no retention/archival or tamper-evident export policy yet, so disk budgeting and lifecycle controls remain required before high-volume deployment. This step does not deploy TLS/mTLS, Vault/OS-keystore, guard daemons, cross-host recovery or the 20-day operational target.

Design references: SQLite transaction and atomic-commit documentation; OWASP Logging Cheat Sheet. Full detail: `docs/architecture/WATCHDOG_AUTHENTICATED_INGRESS.md`.


### O2-7b4 — bounded watchdog ingress failure telemetry

A fixed-cardinality in-memory telemetry sink now aggregates only allowlisted authentication failure reasons and a single registry-rejection category. Each reason has a per-window recording cap and a bounded suppression counter. The receiver can accept this sink optionally; telemetry failures never alter the fail-closed authentication or registry result.

The sink retains no request payload, server/guard/instance identifier, nonce, signature, key material or arbitrary caller-controlled string. It is volatile and process-local by design: it is not a durable audit ledger, does not provide cross-restart evidence, and does not rate-limit network ingress or the cryptographic verification cost. Network request-size/rate controls must be enforced at the eventual transport edge before signature verification. Durable export, retention, alerting and production composition wiring remain separate tasks.

**Status:** implemented and CI-verified on commit `30b11241cd0da63b5579cf8ec6df1f83f79c3c6e`; Push run `52011061576` and PR run `52011065382` both succeeded with 164/164 domain tests, TypeScript typecheck and production build. Files: `src/scheduler/watchdog-ingress-telemetry.ts`, `src/scheduler/watchdog-heartbeat-receiver.ts`, `tests/watchdog-ingress-telemetry.test.mjs`.

Research/design comparison:
- OWASP Logging Cheat Sheet: classify and test security events while ensuring logging cannot exhaust disk or transaction-log resources. https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html
- OWASP Denial of Service Cheat Sheet: bound request-driven resource consumption and use rate controls at ingress. https://cheatsheetseries.owasp.org/cheatsheets/Denial_of_Service_Cheat_Sheet.html
- NIST SP 800-92: log management must account for event volume, available resources, storage, analysis and lifecycle. https://csrc.nist.gov/pubs/sp/800/92/final


### O2-7c — durable restart policy

The worker recovery supervisor now consults a durable per-worker restart policy before invoking the host process controller.

- SqliteWorkerRegistryStore migrates worker-registry schema v1 to v2 transactionally and adds worker_restart_policies; existing worker incarnation rows are preserved.
- Each restart attempt is atomically claimed in SQLite before the external start action. Persisted state includes rolling-window start, attempts consumed, next permitted time, last attempt, last sanitized failure code and quarantine timestamp.
- Default policy: 5-second base delay, 15-minute maximum, exponential growth, ±20% jitter, at most five attempts per 60-minute window, and a 10-minute healthy-stability period before automatic counter reset.
- Repeated failed attempts exhaust the configured budget and place the worker in persistent crash-loop quarantine. Quarantine survives process/database reopen and cannot clear merely because the time window elapsed.
- Clearing quarantine requires a trusted owner-authorization callback. A healthy replacement clears prior restart pressure only after it remains healthy for the configured stability period.
- The recovery supervisor still requires the trusted recovery-policy gate and independent OS/service-manager confirmation of not_running. Heartbeat expiry alone never authorizes restart. Unknown/running process state remains fail-closed; dispatching occurrences remain reconciliation-only and are never replayed.
- The policy stores only fixed failure categories, not raw exception strings, credentials, request payloads or secrets. It stores current bounded policy state, not a full append-only history; an auditable operator-action ledger and manager alerting remain future integration work.

Code and tests: src/storage/worker-registry-store.ts, src/scheduler/worker-recovery-supervisor.ts, tests/worker-restart-policy.test.mjs, tests/worker-recovery-supervisor.test.mjs.

Verification: code/test commit f655894c113779a7e408b8933b291224e641e9eb; Push run 52012282982 and PR run 52012287346 both succeeded. Each run passed 169/169 domain tests, TypeScript typecheck and production build.

Remaining boundary: this is a durable policy and tested supervisor integration, not a running recovery daemon. The systemd adapter still needs deployment under a real host supervisor, owner-authorized clear must be connected to the authenticated control plane, manager alerts/audit receipts are not yet wired, and multi-host/host-power recovery plus the 20-day soak test remain open.


### O2-7d1 — Docker worker process adapter

A Docker Engine adapter now implements the shared `WorkerProcessController` contract for explicitly allowlisted, pre-provisioned worker containers. It uses `execFile` without a shell, bounded command timeouts, `docker inspect` state and normalized `State.StartedAt` as the incarnation identity. Recovery is permitted only when the same registered incarnation is conclusively `exited`; the adapter issues `docker start` only and never creates, removes, stops, rebuilds or reconfigures a container. A successful start is not application readiness: the worker must register a fresh healthy lease. Durable retry budget and quarantine remain owned by the existing SQLite supervisor.

The adapter is covered by `tests/docker-worker-process-controller.test.mjs`. CI on commit `b9cc7b58cda686dd7b0d44574ab37b94fbcbb29a` passed Push run `52016023278` and PR run `52016027437`, each with 175/175 domain tests, TypeScript typecheck and production build. This code/test slice does not claim live Docker daemon validation, production daemon composition, Windows SCM, native Android companion, multi-host/power recovery or a 20-day soak test. Windows and Android remain separate follow-ups.

Research: Docker Engine automatic restart policies and CLI container-run reference; Microsoft Service Control Manager lifecycle; Android background-task and foreground-service start restrictions. See `docs/architecture/DOCKER_WORKER_PROCESS_CONTROLLER.md` for the design comparison and boundaries.
