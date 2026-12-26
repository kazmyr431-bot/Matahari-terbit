# اصول بدن مستقل، خودمختاری اجرایی و کنترل کامل مالک

## هدف و مرز معماری

طلوع ابتدا «بدن اجرایی» مستقل از هر مدل هوش مصنوعی می‌سازد. مغز در مرحله‌ای جداگانه و از طریق قراردادهای adapter/provider به آن متصل می‌شود؛ در حال حاضر هیچ مدل یا مغز مشخصی پیش‌فرض یا hard-code نمی‌شود. بدن باید بدون وابستگی به چرخهٔ عمر مغز بتواند رویدادها، صف، زمان‌بندی، اجرای عامل‌ها، ابزارها، وضعیت و بازیابی را مدیریت کند.

هدف، خودمختاری عملیاتی در محدودهٔ مجوزهای تعریف‌شده است؛ نه دسترسی نامحدود. سیستم باید بتواند مأموریت‌های مجاز را بدون دخالت دائمی انسان اجرا کند، اما مالک در هر زمان امکان مشاهده، محدودسازی، توقف، لغو و override داشته باشد.

## اصول انتخاب فناوری و کارایی

- فناوری بر اساس ترکیب سنجیدهٔ قابلیت اطمینان، سرعت، بلوغ، امنیت، نگهداری‌پذیری و سازگاری با runtime واقعی انتخاب شود؛ جدیدبودن یا محبوبیت به‌تنهایی معیار نیست.
- کنترل‌پلین از workerها و اجرای ابزار جدا باشد؛ اجزای کند یا مسدودکننده نباید صف‌بندی و زمان‌بندی کل سیستم را متوقف کنند.
- ارتباطات داخلی تا حد امکان asynchronous و event-driven باشند؛ برای کارهای طولانی از queue پایدار، worker pool، backpressure، timeout، retry کنترل‌شده و checkpoint استفاده شود.
- عملیات پرتکرار و خواندنی در صورت امن‌بودن cache شوند؛ دادهٔ حیاتی و وضعیت اجرا فقط با قرارداد دوام و سازگاری معتبر ذخیره شود.
- streaming برای ورودی/خروجی‌های بزرگ و پاسخ‌های تدریجی پشتیبانی شود؛ انتقال داده از کپی‌های غیرضروری پرهیز کند.
- منابع هر عامل/پروژه محدود و قابل تنظیم باشند؛ سهمیهٔ CPU، RAM، دیسک، شبکه، هم‌زمانی و هزینه مانع از اشغال کل سیستم توسط یک کار شود.
- latency، throughput، queue lag، زمان انتظار worker، نرخ خطا و مصرف منابع اندازه‌گیری شوند. بهینه‌سازی بر اساس benchmark و بار واقعی انجام شود، نه حدس.
- شکست یک provider، مغز، worker یا دستگاه نباید بدون ضرورت کل بدن را از کار بیندازد؛ health check، isolation، timeout و recovery لازم‌اند.
- قراردادهای مغز مستقل از provider باشند و از اجرای هم‌زمان/streaming، cancellation و اعلام قابلیت‌ها پشتیبانی کنند؛ بدنه نباید منتظر یک پیاده‌سازی خاص از مغز بماند.

## خودمختاری عامل و چرخهٔ مأموریت

- supervisor، scheduler و queue مستقل از مغز اجرا شوند و پس از restart وضعیت پایدار را بازیابی کنند.
- عامل بتواند مأموریت مجاز را دریافت کند، برنامهٔ اجرایی بسازد، ابزارهای مجاز را فراخوانی کند، نتیجه را ارزیابی کند، خطا را مدیریت کند و گزارش نهایی تولید کند.
- چند عامل و چند پروژه به‌صورت موازی، با حافظه، workspace، اسرار، بودجه و مجوزهای جداگانه اجرا شوند.
- برای کارهای حساس، پرریسک، مالی، حقوقی، انتشار عمومی یا برگشت‌ناپذیر، approval gate طبق policy اجباری باشد.
- حلقهٔ خودکار باید سقف تلاش، زمان، هزینه، عمق بازگشت و شرایط توقف داشته باشد؛ شکست پی‌درپی به dead-letter/حالت امن منتقل شود، نه تکرار بی‌پایان.
- هنگام نبود مأموریت، عامل می‌تواند backlog و مأموریت‌های سنجاق‌شده را طبق اولویت و سیاست بررسی کند؛ این رفتار قابل خاموش/روشن و زمان‌بندی است.

## کنترل کامل مالک و تنظیمات جزئی

هر زیرسیستم باید تنظیمات مستقل، مستند، قابل مشاهده و قابل تغییر داشته باشد. تنظیمات باید از یک مدل سلسله‌مراتبی پیروی کنند: سراسری ← زیرسیستم ← سرور/دستگاه ← پروژه ← عامل ← workflow ← گام/ابزار. مقدار مؤثر، منبع مقدار، آخرین تغییر و دلیل آن باید قابل مشاهده باشد. override محدودتر می‌تواند مقدار بالادستی را تغییر دهد، مگر آنکه policy قفل‌شدهٔ امنیتی مانع شود.

حداقل دسته‌های تنظیمات:

1. **حالت اجرا:** خودکار/دستی/تأییدمحور، روشن/خاموش، pause، drain، توقف امن و لغو.
2. **عامل‌ها:** ایجاد و حذف، نقش، مغز متصل‌شده در آینده، حافظه، ابزارهای مجاز، concurrency، اولویت، زمان‌بندی و محدودهٔ مأموریت.
3. **مغز و provider:** انتخاب و ترتیب providerها، timeout، retry، streaming، سقف token/هزینه، failover و بازگشت به provider اصلی؛ این بخش تا اتصال مغز غیرفعال/بدون ادعای اجرایی می‌ماند.
4. **workflow و scheduler:** فعال‌سازی، trigger، تقویم، منطقهٔ زمانی، concurrency، retry/backoff، timeout، checkpoint، توقف و resume.
5. **ابزارها و اتصال‌ها:** مجوز هر ابزار و هر action، دامنهٔ دسترسی، نرخ درخواست، اعتبارنامه، انقضا و لغو دسترسی.
6. **منابع و هزینه:** CPU، RAM، disk، network، battery، تعداد worker، صف، سهمیهٔ هر پروژه/عامل و هشدار/سقف هزینه.
7. **حافظه و انبار مستقل:** طبقه‌بندی، نگهداری، حذف، انتقال، بازیابی، رمزنگاری، retention، backup و مجوزهای دسترسی.
8. **امنیت و سیاست:** نقش‌ها، approval gate، allow/deny list، سطح ریسک، secret handling، audit و سیاست اضطراری.
9. **اعلان و مشاهده‌پذیری:** log، metric، trace، heartbeat، alert، سطح جزئیات و مقصد اعلان.
10. **شبکه و دستگاه‌ها:** اتصال، reconnect، دسترسی Android، وضعیت دستگاه، مجوزها و محدودیت‌های پس‌زمینه.
11. **پشتیبان‌گیری و بازیابی:** تناوب، مقصد، رمزنگاری، نگهداری نسخه، آزمون restore و رویهٔ disaster recovery.

## ایمنی، تقدم کنترل و ممیزی

- مالک باید dashboard و API مدیریتی برای مشاهدهٔ وضعیت، تنظیمات مؤثر، صف، عامل‌ها، اجراها، منابع، هشدارها و تاریخچه داشته باشد.
- فرمان توقف اضطراری و لغو دسترسی باید مستقل از مغز و worker قابل اجرا باشد.
- policy امنیتی، محدودیت بودجه و approval gate با دستور مغز قابل دورزدن نیستند.
- تغییر تنظیمات حساس، حذف دائمی، انتقال دادهٔ محرمانه و اقدام بیرونی باید audit شامل عامل/کاربر، زمان، مقدار قبل/بعد، علت و نتیجه داشته باشد.
- اسرار در log، prompt، حافظهٔ عمومی یا گزارش عادی افشا نشوند.
- حالت پیش‌فرض برای قابلیت جدید کمترین مجوز لازم است؛ فعال‌سازی خودمختاری گسترده نیازمند تنظیم صریح مالک است.
- خرابی control plane یا policy engine باید به حالت امن منجر شود؛ fail-open برای عملیات حساس ممنوع است.

## معیارهای پذیرش پیش از ادعای آماده‌بودن

- اجرای مأموریت مجاز در نبود تعامل لحظه‌ای انسان، با گزارش و توقف طبق policy.
- ادامهٔ کار پس از restart از وضعیت پایدار، بدون اجرای تکراری side effectها.
- اجرای موازی چند عامل بدون نشت حافظه/اسرار و با رعایت سهمیه‌ها.
- اثبات اینکه کار کند یا worker معیوب کل scheduler/control plane را مسدود نمی‌کند.
- آزمون فشار و ثبت latency/throughput/queue lag در بار تعریف‌شده.
- امکان توقف فوری، لغو، تغییر تنظیمات و مشاهدهٔ audit توسط مالک.
- آزمون منفی برای اثبات اینکه مغز نمی‌تواند policy، محدودیت هزینه یا مجوز مالک را دور بزند.

## وضعیت

این سند تصمیم معماری و معیار طراحی است، نه ادعای پیاده‌سازی. اتصال مغز، اجرای خودکار کامل، کنترل جزئی همهٔ ماژول‌ها، scheduler پایدار و آزمون‌های کارایی تا تحویل و CI مربوطه در وضعیت «در انتظار» باقی می‌مانند.

## اجرای بلندمدت و خودمختار مأموریت‌ها (Long-running autonomy)

### تصمیم معماری

طلوع یک «مأموریت پایدار» را از یک «فرایند زندهٔ مغز» جدا می‌کند. مأموریت می‌تواند ساعت‌ها، روزها یا بیشتر ادامه داشته باشد، حتی اگر فرایند مدل متوقف، تعویض یا restart شود. هیچ درخواست واحدی از مدل نباید مجبور باشد تمام مدت مأموریت باز بماند.

الگوی مستقل طلوع از مفاهیم Durable Execution الهام می‌گیرد: وضعیت و تاریخچهٔ اجرا در storage پایدار ثبت می‌شوند؛ supervisor و scheduler مستقل از مغز هستند؛ workerها کارهای محدود و قابل‌بازیابی انجام می‌دهند. Temporal به‌عنوان مرجع مطالعهٔ دوام اجرا و بازیابی بررسی می‌شود، نه وابستگی اجباری یا کدی برای کپی. انتخاب فناوری نهایی پس از بررسی runtime، نیازهای deployment، مجوز، عملیات و آزمون انجام می‌شود.

### اجزای بدن برای مأموریت‌های چندساعته/چندروزه

1. **Mission Supervisor مستقل:** مالک lifecycle مأموریت، اولویت، deadline، وضعیت، checkpoint و تصمیم ادامه/توقف است؛ داخل فرایند مغز اجرا نمی‌شود.
2. **Durable Scheduler:** زمان‌بندی، deadline، wake-up، retry و کارهای دوره‌ای را در storage پایدار ثبت می‌کند.
3. **Durable Queue و Worker Pool:** کارها را با lease، heartbeat، backpressure و محدودیت concurrency تحویل می‌دهد؛ worker خراب‌شده پس از انقضای lease قابل‌بازیابی است.
4. **Checkpoint/Execution Journal:** ورودی، خروجی، مرحلهٔ تأییدشده، شناسهٔ مأموریت و idempotency را ثبت می‌کند. checkpoint فقط پس از ثبت پایدار معتبر است.
5. **Brain Session Manager:** مغز را برای یک گام/جلسه فراخوانی می‌کند، نتیجه را ثبت می‌کند و سپس می‌تواند session را ببندد؛ مأموریت مستقل از session باقی می‌ماند.
6. **Health Monitor و Recovery Controller:** خرابی مغز، worker، scheduler، میزبان و اتصال‌ها را مستقل تشخیص می‌دهد؛ crash-loop و retry بی‌پایان را مهار می‌کند.
7. **Human Control Plane:** مالک می‌تواند هر مأموریت را مشاهده، pause، resume، لغو، محدود یا متوقف کند و در هر سطح override دستی داشته باشد.

### چرخهٔ مأموریت

- دریافت مأموریت و ثبت شناسهٔ یکتا، مالک، دامنه، طبقه‌بندی داده، مجوزها، deadline و بودجه.
- تقسیم مأموریت به گام‌های کوچک با پیش‌شرط و معیار پذیرش.
- انتخاب مغز واجد شرایط برای هر گام بر اساس privacy tier، قابلیت، latency، هزینه و policy.
- اجرای گام در worker ایزوله و ثبت خروجی/شواهد.
- commit کردن نتیجه و checkpoint در storage پایدار؛ فقط پس از commit، گام بعدی قابل‌تحویل است.
- ارزیابی نتیجه، تعیین گام بعدی، انتظار برای رویداد یا درخواست تأیید در صورت نیاز.
- پس از restart، supervisor کارهای queued/running/waiting را با lease و checkpoint معتبر بازیابی می‌کند.
- پس از اتمام، گزارش نهایی، هزینه، مدت، تغییرات و شواهد ثبت می‌شوند.

### تضمین‌های لازم و محدودیت‌ها

- از ادعای «اجرای دقیقاً یک‌بار» برای side effectهای بیرونی پرهیز شود؛ هدف، اجرای قابل‌بازیابی با idempotency key، outbox/inbox، deduplication و سازوکار reconciliation است. سیستم بیرونی نیز باید idempotency یا امکان بررسی نتیجه را پشتیبانی کند؛ در غیر این صورت ممکن است پس از crash نتیجه مبهم بماند و نیازمند توقف/تأیید شود.
- اجرای طولانی به معنی نگه‌داشتن یک process یا اتصال مدل برای چند روز نیست؛ هر گام باید deadline، timeout، checkpoint و مرز لغو داشته باشد.
- حلقهٔ خودکار باید سقف تلاش، بودجه، مدت، تعداد فراخوانی مدل، عمق delegation و شرایط توقف داشته باشد.
- عملیات حساس/برگشت‌ناپذیر طبق policy approval می‌خواهد؛ خودمختاری به معنی حذف کنترل مالک نیست.
- ادامهٔ کار وابسته به روشن‌بودن میزبان، ذخیره‌ساز، شبکه/ابزار لازم و منابع کافی است. خرابی فیزیکی یا قطع برق با طراحی نرم‌افزاری به‌تنهایی حل نمی‌شود.

## حریم خصوصی، مغز آفلاین و بازگشت مالک

### طبقه‌بندی مسیر داده

- **Private / Local-only:** دادهٔ خام خصوصی فقط در محیط محلی/خودمیزبانی‌شده پردازش می‌شود. مغز آنلاین به متن، فایل، تصویر، transcript، secret یا شناسهٔ قابل‌بازشناسایی این دسته دسترسی ندارد.
- **Sanitized advisory:** اگر استفاده از مدل بزرگ آنلاین مجاز باشد، فقط راهنمایی عمومی یا دادهٔ پالایش‌شده و غیرقابل‌بازشناسایی می‌تواند به آن برسد؛ خروجی راهنما به‌عنوان ورودی غیرقابل‌اعتماد بررسی می‌شود و مدل آفلاین تصمیم نهایی را در محدودهٔ policy می‌گیرد.
- **Online-eligible:** فقط داده‌ای که مالک و policy صریحاً مجاز کرده‌اند می‌تواند به provider بیرونی ارسال شود.

طبقه‌بندی پیش‌فرض برای دادهٔ حساس، Local-only است. مدل بزرگ آنلاین نباید برای «راهنمایی» به دادهٔ خصوصی خام دسترسی پنهان یا ضمنی پیدا کند. اگر راهنمایی بدون افشای داده ممکن نیست، آن گام فقط محلی انجام می‌شود یا متوقف و برای مالک صف می‌شود.

### سناریوی خرابی مغز اصلی

1. Health Monitor مستقل خرابی/عدم پاسخ مغز اصلی را تشخیص می‌دهد.
2. Mission Supervisor آخرین checkpoint پایدار را بازیابی و گام نیمه‌تمام را در مرز امن متوقف می‌کند.
3. Agent Manager مستقل از مغز معیوب، privacy tier و policy مأموریت را بررسی می‌کند.
4. برای مأموریت‌های Local-only، مدل آفلاین از پیش نصب‌شده و سلامت‌سنجی‌شده را از طریق adapter محلی فراخوانی می‌کند؛ هیچ دادهٔ خصوصی برای failover به اینترنت فرستاده نمی‌شود.
5. مدل آفلاین فقط ابزارها و مجوزهای همان عامل/مأموریت را می‌گیرد؛ دسترسی به secretها، شبکه، فایل‌ها و اقدامات حساس جداگانه کنترل می‌شود.
6. اگر مدل آفلاین از نظر توان، context، منابع یا قابلیت برای گام کافی نباشد، مأموریت در checkpoint امن متوقف/صف می‌شود؛ کیفیت یا محرمانگی قربانی ادامهٔ ظاهری کار نمی‌شود.
7. سیستم تا بازگشت مالک می‌تواند کارهای محلی و کم‌ریسکِ مجاز را ادامه دهد و برای تصمیم‌ها/اقدام‌های نیازمند مالک، درخواست را ثبت و منتظر بماند.

### بازگشت مالک و کلید اتصال/اجازه

- بدن اجرایی هنگام خرابی مغز اصلی خاموش نمی‌شود و برای ادامهٔ کار محلی به کلید provider آنلاین نیاز ندارد.
- پس از بازگشت مالک، اتصال دوبارهٔ مغز اصلی یا تغییر حالت اعتماد باید با احراز هویت مالک و یک مجوز کوتاه‌عمر، یک‌بارمصرف و محدود به scope انجام شود؛ این «کلید» نباید کلید master، رمز ذخیره‌شده در prompt یا مجوز دائمی باشد.
- کلید/توکن فقط از مسیر امن control plane وارد vault می‌شود؛ در log، حافظهٔ مدل، تاریخچهٔ مکالمه یا repository نوشته نمی‌شود.
- مالک می‌تواند provider را دوباره متصل کند، مغز جایگزین را انتخاب کند، اجرای مأموریت‌ها را بازبینی کند و به‌صورت دستی اجازهٔ resume بدهد.
- بازگشت به مغز اصلی ابتدا در مرز یک گام و پس از بررسی سلامت انجام می‌شود؛ جابه‌جایی مکرر بین مغزها با cooldown و circuit breaker مهار می‌شود.
- مدل آفلاین یا Agent Manager نمی‌تواند خودش مجوز مالک را تولید، جعل، تمدید یا ارتقا دهد.

### تنظیمات اجباری مالک

برای هر پروژه/عامل: privacy tier، فهرست مدل‌های مجاز، مسیر local-only، اجازهٔ راهنمایی پالایش‌شدهٔ آنلاین، مجازبودن failover، مدل آفلاین، سقف منابع محلی، حداکثر مدت اجرای خودکار، بودجه، ابزارهای مجاز، سطح ریسک، approval gate، سیاست انتظار برای مالک، و رفتار هنگام نبود مدل آفلاین باید قابل مشاهده و تنظیم باشد.

## وضعیت این طراحی

این بخش نیازمندی و تصمیم معماری است، نه قابلیت اجرایی. اجرای چندروزه، durable scheduler/queue، مدل آفلاین، data gate، Agent Manager، ورود کلید مالک و failover تا پیاده‌سازی و آزمون end-to-end در وضعیت «در انتظار» باقی می‌مانند.

## Per-agent permission profiles and high-autonomy device access

Every agent has an independent owner-controlled access profile from Minimal through Limited, Standard, Expanded, Autonomous and Owner-delegated. The owner can grant or deny individual capabilities per project/resource, set expiry and inspect the effective permission and reason. New agents default to Minimal; explicit denies override profile defaults and grants. The broadest level means high autonomy inside delegated scopes, not root authority over the owner, policy engine, secrets, audit ledger or emergency stop.

Authorization is checked at every tool, data, browser, connector and device boundary using trusted runtime identity, agent/project/resource scope, explicit grants/denies, expiry, risk and platform state. Models cannot grant themselves access or approve their own sensitive actions. Phone scopes are separate (contacts, messages, calls, media, camera, microphone, location, notifications and settings). An Android package permission is only a prerequisite; each agent also needs a matching Toloou grant. Sensitive side effects require exact request-bound approval or an owner-configured bounded standing delegation.

The Android app should maximize supported background reliability with durable missions/checkpoints, WorkManager and eligible foreground services, and resume/reconcile after allowed interruptions. It must not bypass force-stop, OS/user termination, permission revocation, required notifications or device power state. A separate always-on host is required for continuity while the phone is powered off or unavailable. The owner and OS retain the ability to stop the app and revoke access.

Implementation slice: src/security/agent-permissions.ts and tests/agent-permissions.test.mjs; full architecture and acceptance criteria: docs/architecture/AGENT_PERMISSION_MODEL.md. This first slice is an in-memory deterministic policy engine; persistence, owner UI, authenticated grant issuance, audit integration and Android native enforcement remain unimplemented.


### O2-8a implementation and verification evidence
The first deterministic per-agent permission evaluator is implemented in src/security/agent-permissions.ts with tests/agent-permissions.test.mjs. CI on commit e0028de062f60f0da3b3ee7e8ecc8420effe654f passed Push run 52017857914 and PR run 52017864027; both reported 184 passing tests, zero failures, successful TypeScript typecheck and successful production build. The implementation remains an in-memory policy engine; persistent storage, authenticated owner grant/revoke, audit integration, complete enforcement wiring and Android native/device validation remain open.
