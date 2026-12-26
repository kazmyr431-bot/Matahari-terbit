# مرجع n8n و نقشه راه موبایل‌محور طلوع

## تصمیم قطعی
مخزن رسمی n8n (https://github.com/n8n-io/n8n) مرجع اصلی مطالعه قابلیت‌ها و الگوهای workflow و orchestration طلوع است. برای این حوزه پروژه دیگری به‌عنوان الگوی اصلی هم‌سطح دنبال نمی‌شود؛ منابع دیگر فقط در صورت نیاز به بررسی استاندارد یا محدودیت مشخص استفاده می‌شوند.

طلوع fork یا کپی n8n نیست. ایده‌ها و الگوهای مهندسی با طراحی مستقل پیاده‌سازی می‌شوند. طلوع mobile-first است: تجربه مدیریت و کنترل روی گوشی اولویت دارد. موتور اجرا می‌تواند روی سرور/محیط امن باشد و گوشی رابط کامل مدیریت و کنترل باشد. هدف محصول، پوشش کامل قابلیت‌های n8n درون اپلیکیشن Android خود Toloou است؛ کاربر نباید برای استفاده از آن مجبور به نصب یا اجرای جداگانهٔ n8n باشد.

## حوزه‌های مرجع n8n
1. مدل workflow، گراف nodeها، اتصال‌ها و اعتبارسنجی.
2. Triggerها: دستی، زمان‌بندی، webhook، رویداد و polling.
3. موتور اجرای node، ترتیب شاخه‌ها، ورودی/خروجی و انتقال داده.
4. کنترل جریان: شرط، switch، merge، loop، wait، sub-workflow و خطا.
5. expression، تبدیل داده، schema و داده باینری.
6. اتصال سرویس‌ها، node/plugin SDK، credential و OAuth.
7. execution lifecycle، history، log، retry، timeout و replay.
8. صف پایدار، worker pool، concurrency و هماهنگی پردازش‌ها.
9. نسخه‌بندی workflow، draft/publish، فعال‌سازی و rollback.
10. API، webhook، event bus و interop با n8n.
11. امنیت، جداسازی پروژه، RBAC، secret و audit.
12. رابط بصری موبایل‌پسند، فرم‌محور و دسترس‌پذیر.
13. AI، ابزارها و امکان انتخاب مغز مستقل.
14. نصب، پیکربندی، backup، ارتقا، monitoring و recovery.

## قرارداد پوشش کامل قابلیت‌های n8n در اپلیکیشن Android

این یک الزام محصول است، نه صرفاً الهام‌گیری محدود از چند قابلیت n8n.

- **محل تجربهٔ کاربر:** همهٔ قابلیت‌های موردنیاز باید از اپلیکیشن Android با نام Toloou قابل ساخت، پیکربندی، اجرا، مشاهده و مدیریت باشند. اجرای سنگین، صف، worker و پردازش‌های طولانی می‌توانند روی backend/host امن اجرا شوند؛ Android نقطهٔ کنترل و مشاهدهٔ کامل مالک است.
- **استقلال اجرایی:** برای استفاده از قابلیت‌های طلوع نصب n8n لازم نیست. اتصال interop با n8n فقط یک adapter اختیاری است و وابستگی runtime ایجاد نمی‌کند.
- **دامنهٔ parity:** تمام خانواده‌های قابلیت n8n باید بررسی شوند، از جمله امکانات پایه و پیشرفته/Enterprise که در نسخهٔ مرجع مستند شده‌اند. هر قابلیت باید به‌صورت مستقل با قرارداد، تست و مجوز خودش طراحی شود؛ نام‌گذاری یا وجود آن در یک edition نباید باعث حذف خاموش آن از ماتریس شود.
- **ماتریس ردیابی نسخه‌دار:** برای هر نسخهٔ ممیزی‌شدهٔ n8n، تمام قابلیت‌ها، integrationها، nodeها، credentialها، triggerها و قابلیت‌های مدیریتی ثبت شوند. برای هر ردیف باید وضعیت Toloou (غایب/طراحی/درحال‌ساخت/آزمایشی/تأییدشده)، تجربهٔ Android، محل اجرا، dependency، مجوز، ریسک و معیار پذیرش مشخص باشد.
- **حداقل حوزه‌های پوشش:** workflow editor و graph؛ فرم‌های موبایل‌پسند؛ تمام node/integration catalog و credential adapters؛ custom-node SDK؛ triggerها، schedule، webhook، event و polling؛ branching، loops، merge، wait و sub-workflow؛ expression، data mapping و binary data؛ execution history، debugging، retry، timeout و error workflow؛ queue، worker، concurrency و scaling؛ AI/agent/tool workflows؛ approval/human-in-the-loop؛ workflow versioning، draft/publish و rollback؛ API و webhooks؛ project، user، role و RBAC؛ environment و source control/Git؛ SSO/LDAP و provisioning در صورت وجود در baseline؛ external secrets، audit و log streaming؛ monitoring، usage/insights، backup/restore، deployment و admin operations.
- **Android-first بدون حذف قابلیت:** رابط باید برای صفحهٔ کوچک، touch، RTL/LTR، accessibility و اتصال ناپایدار بازطراحی شود. اگر یک قابلیت به canvas پیچیده نیاز دارد، مسیر فرم‌محور/لیستی مکمل هم داشته باشد؛ کوچک بودن صفحه دلیل حذف قابلیت نیست.
- **تست parity:** هر ردیف ماتریس باید تست contract و در صورت نیاز end-to-end داشته باشد. قابلیت‌های UI باید روی emulator و دستگاه واقعی، و workflowها روی runtime واقعی آزمایش شوند. هیچ حوزه‌ای صرفاً با وجود صفحهٔ نمایشی «تکمیل‌شده» نیست.
- **محدودیت کپی و مجوز:** کد، node implementation، UI یا دارایی اختصاصی n8n کپی نمی‌شود. از مستندات و الگوهای عمومی برای طراحی مستقل استفاده می‌شود. هر dependency، دارایی یا کد ثالث مجوز خودش را دارد و قبل از استفاده بررسی می‌شود.

منابع مرجع اولیه:
- مستندات اصلی: https://docs.n8n.io/
- فهرست integrationها: https://docs.n8n.io/integrations/
- Queue mode و workerها: https://docs.n8n.io/hosting/scaling/queue-mode/
- ممیزی ساختاری قبلی Toloou: `docs/architecture/N8N_REFERENCE_AUDIT.md`

**وضعیت:** هدف کامل parity ثبت شده؛ هنوز پیاده‌سازی کامل n8n در اپ Android انجام نشده است. مراحل ۰ تا ۱۵ نقشهٔ راه باید با این دامنه به‌روزرسانی و با ماتریس کامل قابلیت‌ها کنترل شوند.

## نقشه راه مرحله‌ای

### مرحله ۰ — ممیزی مرجع و تثبیت دامنه
بررسی ساختار n8n، packages، engine، nodes، triggers، queue، workers، credentials، API و تست‌ها؛ ساخت ماتریس قابلیت n8n / نیاز طلوع / سازگاری موبایل / تصمیم / وابستگی / ریسک / معیار پذیرش؛ بررسی مجوز. خروجی: سند مرجع و backlog اولویت‌بندی‌شده، بدون ادعای پیاده‌سازی موتور.

### مرحله ۱ — مدل داده و پایه دامنه
تعریف Project، Workflow، WorkflowVersion، Node، Edge، Trigger، CredentialRef، Execution، ExecutionStep و Event؛ schema نسخه‌دار، شناسه پایدار، اعتبارسنجی گراف و جداسازی پروژه‌ها. پذیرش: schema و تست گراف معتبر/نامعتبر.

### مرحله ۲ — موتور اجرای حداقلی <تکمیل‌شده؛ CI شمارهٔ ۴۵ موفق>
اجرای دستی workflow چندمرحله‌ای DAG، انتقال داده، گزارش وضعیت حافظه‌ای هر گام، ثبت خطا و جداسازی engine از UI/HTTP/database. پذیرش با آزمون اجرای تکرارپذیر، ترتیب توپولوژیک، انتقال/ادغام ورودی، شکست handler و رد چرخه تأیید شد؛ persistence پایدار در مراحل صف و storage انجام می‌شود.

### مرحله ۳ — کنترل جریان پایه <بخش تحویل‌شده تأیید شد؛ CI شمارهٔ ۵۸>
پیاده‌سازی شرط و branch routing با رد شاخهٔ غیرفعال، retry محدود و timeout هر گام. پذیرش این بخش: آزمون مسیرهای شرطی، skipped branch، تلاش مجدد و timeout؛ CI شمارهٔ ۵۸ موفق شد. این تأیید فقط به همین دامنهٔ پیاده‌سازی‌شده مربوط است؛ loop، merge پیشرفته، wait/resume، backoff، مسیر خطای قابل‌تنظیم و idempotency اجرایی هنوز تحویل نشده‌اند.

### مرحله ۴ — وضعیت پایدار اجرا و قراردادهای بازیابی
هدف: ذخیره‌سازی durable برای execution و stepها، checkpoint، وضعیت‌های قابل‌بازیابی، شناسهٔ idempotency، ثبت نتیجهٔ عملیات و قرارداد cancellation/AbortSignal. ترتیب: (الف) قرارداد storage و مدل recovery؛ (ب) adapter پایدار و آزمون restart؛ (ج) checkpoint و idempotency با تضمین تراکنشی/قید یکتا؛ (د) قرارداد AbortSignal و لغو handler. پذیرش نهایی مرحله: توقف و restart فرایند در نقاط مختلف، بازیابی از checkpoint، جلوگیری از ثبت/اجرای تکراری با تضمین storage و آزمون سازگاری داده. این مرحله پیش‌نیاز scheduler و workerهای قابل‌اعتماد است.

#### زیرگام ۴الف — قرارداد ذخیره‌سازی
تکمیل‌شده: قرارداد snapshot نسخه‌دار، create/get/save با optimistic revision و listRecoverable در `src/storage/execution-store.ts`؛ adapter حافظه‌ای فقط برای تست/توسعه است و durable نیست.

#### زیرگام ۴ب — adapter پایدار SQLite <تکمیل‌شده؛ CI شمارهٔ ۹۱ موفق>
adapter سمت سرور Node.js در `src/storage/sqlite-execution-store.ts` با `better-sqlite3` پیاده‌سازی شد: migration نسخه‌دار، WAL، synchronous FULL، قید یکتای idempotency، تراکنش‌های کوتاه، CAS revision، فهرست recovery مرتب و آزمون restart. commit تأییدشده: `7689d8ad375323df1fe6856b91344e134b09d1c6`. این تحویل فقط adapter storage است؛ backend/API و اتصال موتور به آن هنوز وجود ندارد.

#### زیرگام ۴ج — checkpoint و idempotency در مرز اجرا
پس از تأیید ۴ب: اتصال موتور به قرارداد store، commit کردن نتیجهٔ هر گام همراه checkpoint، idempotency در برابر restart و طراحی reconciliation برای side effectهای مبهم. از ادعای exactly-once برای سرویس بیرونی پرهیز شود.

#### زیرگام ۴د — لغو واقعی handler
پس از ۴ج: انتقال AbortSignal در context، لغو cooperative handler، تفکیک timeout از لغو و آزمون اینکه handler قابل‌لغو پس از cancellation کار را ادامه نمی‌دهد.

### مرحله ۵ — زمان‌بند مستقل و بیدارباش مغز
scheduler/supervisor جدا از مغز، schedule پایدار، heartbeat، wake/sleep، کنترل دستی و خودکار، watchdog، crash-loop protection و audit. پذیرش: خواب/خاموشی مغز، بیدارباش و ادامه از checkpoint در محیط آزمایشی.

#### زیرگام ۵الف — ذخیره‌سازی تنظیمات scheduler <تکمیل‌شده؛ CI سبز>
تنظیمات پایدار schedule و کنترل global دستی/خودکار در SQLite؛ پیش‌فرض خاموش و دستی.

#### زیرگام ۵ب — planner و claim اتمیک occurrence <تکمیل‌شده؛ CI سبز>
planner قطعی interval، claim اتمیک با cursor پایدار و lease قابل‌بازیابی؛ بدون dispatch.

#### زیرگام ۵ج — مرز dispatch و reconciliation <تکمیل‌شده؛ CI سبز>
انتقال durable از claimed به dispatching، settlement موفق/ناموفق، قرنطینهٔ کار مبهم پس از انقضای lease، و جلوگیری از هم‌پوشانی اجرای یک schedule. هنوز اتصال به workflow runner و daemon وجود ندارد.

#### زیرگام ۵د — adapter dispatch به workflow runner
اتصال occurrenceهای پین‌شده به runner پایدار، ثبت execution reference و reconciliation صریح؛ عدم replay خودکار side effectهای مبهم.

### مرحله ۶ — صف پایدار و workerها
صف، worker pool، concurrency، lease/lock، heartbeat و بازیابی job رهاشده. پذیرش: توقف worker وسط کار و بازیابی بدون اجرای تکراری.

### مرحله ۷ — Triggerها و ورودی رویداد
manual، schedule، webhook، event و polling همراه احراز هویت و rate limit. پذیرش: اجرای خودکار و تست امنیت endpointها.

### مرحله ۸ — اتصال‌ها، credential و افزونه
قرارداد node/plugin، SDK، catalog، OAuth/API key، secret vault، لغو دسترسی و sandbox افزونه. پذیرش: چند اتصال نمونه و تست جداسازی secret و مجوز.

### مرحله ۹ — داده و expression
schema ورودی/خروجی، expression امن، mapping، تبدیل داده و فایل/داده باینری. پذیرش: تست صحت داده و محدودیت منابع.

### مرحله ۱۰ — نسخه‌بندی و انتشار
draft/publish، snapshot تغییرناپذیر اجرا، history، diff، rollback و محیط آزمایشی. پذیرش: تغییر draft اجرای نسخهٔ منتشرشده را تغییر ندهد.

### مرحله ۱۱ — رابط workflow موبایل‌محور
ساخت و ویرایش workflow روی صفحهٔ کوچک، انتخاب node، تنظیم فرم‌محور، اتصال گام‌ها، اجرا و مشاهدهٔ وضعیت؛ canvas گرافیکی تنها مسیر اجباری نباشد. پذیرش: ساخت و اجرای نمونه فقط با گوشی و آزمون RTL/LTR.

### مرحله ۱۲ — عامل‌ها و مغزها در workflow
عامل به‌عنوان executor با مغز انتخابی، حافظه، ابزار، مجوز و بودجهٔ مستقل؛ handoff و ارزیابی مستقل. پذیرش: workflow چندعاملی با جداسازی حافظه.

### مرحله ۱۳ — اتاق‌های تصمیم‌گیری و n8n interop
دو اتاق اولیه با نقش، رأی، مخالفت، شواهد و تاریخچه؛ اتصال API/webhook امن به n8n و جلوگیری از حلقه/تکرار پیام. پذیرش: سناریوی end-to-end آزمایشی.

### مرحله ۱۴ — امنیت و عملیات
RBAC، audit، secrets، telemetry، health checks، alerting، backup/restore و recovery. پذیرش: تست مجوز، بازیابی backup و تشخیص خرابی.

### مرحله ۱۵ — قابلیت‌های اختصاصی طلوع و تکمیل پوشش
فضای کاری گوشی، کنترل دستگاه، تماس/پیام، شبکهٔ اجتماعی، فریلنسری و self-evolving در قالب workflowهای امن؛ تکمیل ماتریس پوشش n8n. پذیرش: سناریوهای end-to-end با مجوز و شواهد.

## معماری مغز اصلی و جایگزین
طراحی failover مغز آنلاین به مدل محلی/آفلاین در `docs/architecture/BRAIN_ROUTING_AND_FAILOVER.md` تعریف شده است. این قابلیت به checkpoint و idempotency پایدار، supervisor مستقل و مدل محلی از پیش نصب/آماده نیاز دارد؛ بنابراین پیش از مراحل ۴ تا ۶ به‌عنوان قابلیت اجرایی ساخته نمی‌شود.

## وضعیت اجرای مراحل
- مرحله ۰ در commit مستند ممیزی، با بررسی ساختار n8n، معماری اجرا/صف/worker، مدل workflow، nodeها/credentialها، مجوز، mobile fit و وضعیت واقعی مخزن طلوع تکمیل شد. گزارش: `docs/architecture/N8N_REFERENCE_AUDIT.md`.
- مرحله ۱ تکمیل و با CI شمارهٔ ۴۰ تأیید شد؛ قراردادهای دامنه و validator در `src/domain/workflow.ts` و آزمون‌ها در `tests/workflow-domain.test.mjs` هستند.
- مرحلهٔ ۲ تکمیل و با CI شمارهٔ ۴۵ روی commit `e0254059a82f7c9f272c442546b84654be3b7155` تأیید شد؛ موتور DAG در `src/engine/workflow-engine.ts`، آزمون‌ها در `tests/workflow-engine.test.mjs` و طراحی در `docs/architecture/WORKFLOW_EXECUTION_ENGINE.md` هستند.
- بخش تحویل‌شدهٔ مرحلهٔ ۳ (شرط و branch routing، skipped branch، retry محدود و timeout) روی commit `d4c00a90e9da5d3ee958abd74e14ee866a30220b` با CI شمارهٔ ۵۸ و CI شمارهٔ ۵۹ تأیید شد. جزئیات در `docs/architecture/WORKFLOW_CONTROL_FLOW.md` و آزمون‌ها در `tests/workflow-engine.test.mjs` هستند. این تأیید شامل loop، wait/resume، backoff، idempotency و لغو واقعی side effectها نیست.
- زیرگام ۴الف قرارداد storage تکمیل شده است؛ adapter حافظه‌ای durable نیست.
- زیرگام ۴ب adapter پایدار SQLite تکمیل و با CI شمارهٔ ۹۱ روی commit `7689d8ad375323df1fe6856b91344e134b09d1c6` تأیید شد؛ آزمون‌ها شامل restart، idempotency، CAS revision، snapshot خراب و فایل پایگاه دادهٔ نامعتبر هستند.
- ترتیب وابستگی به‌روزشده: مدل دامنه ← موتور پایه ← کنترل جریان پایه ← adapter پایدار ← checkpoint/idempotency ← لغو handler ← زمان‌بند و بیدارباش ← صف/worker ← triggerهای واقعی. API، policy و audit از ابتدا به‌عنوان مرزهای معماری رعایت می‌شوند و سخت‌سازی کامل در مرحلهٔ امنیت انجام می‌شود.

## قانون اجرای مراحل
- با فرمان «قدم بعدی» فقط نخستین مرحله ناتمام اجرا می‌شود؛ سپس توقف تا درخواست بعدی.
- پیش از شروع branch، commit، اسناد و CI بررسی شود.
- برای هر مرحله مستندات و کد مرتبط n8n بررسی شود؛ تحقیق محدود و مسئله‌محور باشد.
- ابتدا طراحی، دامنه، تهدیدها و معیار پذیرش تعریف شود.
- تغییرات در branch کاری و commitهای کوچک انجام شوند.
- تست‌های مرتبط، lint/typecheck/build و بررسی امنیتی اجرا شوند.
- خطاها از log واقعی تشخیص و اصلاح شوند.
- مرحله فقط پس از عبور از معیارهای پذیرش تکمیل است؛ نوشتن سند به معنی پیاده‌سازی نیست.
- گزارش شامل خروجی، فایل‌ها، commit، تست، CI، محدودیت و مرحله بعد باشد.

## مجوز
README مخزن n8n مجوز Sustainable Use License و Enterprise License را اعلام می‌کند؛ این مجوزها معادل مجوز متن‌باز OSI نیستند. استفاده از نسخه self-hosted، توزیع کد یا ارائه workflow editor به مشتریان بیرونی ممکن است شرایط متفاوتی داشته باشد. فعلاً n8n مرجع مطالعه است، نه کد پایه. پیش از استفاده مستقیم از هر کد/بسته/دارایی باید مجوز همان جزء و مدل کسب‌وکار طلوع جداگانه بررسی شود.

## اصل معماری سراسری: بدن مستقل و کنترل کامل مالک
پیش از اتصال هر مغز، بدن باید runtime و چرخهٔ عمر مستقل داشته باشد. معماری خودمختار، کارایی، مرزهای کنترلی و ماتریس تنظیمات مالک در `docs/architecture/AUTONOMOUS_BODY_AND_OWNER_CONTROL.md` تعریف شده‌اند. این اصل بر مراحل engine، scheduler، queue، worker، عامل، حافظه، ابزار و عملیات اثر می‌گذارد؛ بنابراین معیارهای آن باید هنگام طراحی هر مرحله اعمال شوند، نه اینکه به یک مرحلهٔ پایانی موکول شوند. اجرای واقعی و آزمون‌های فشار/کنترل تا زمان تحویل در وضعیت pending باقی می‌مانند.


### وضعیت زیرگام‌ها
- ۴ج-۳ resume از checkpoint روی commit bbefe74b49ad08e622d309488b54c3944b9a61ab با CIهای Push #108 و PR #108 موفق تأیید شد.
- ۴د-۱ قرارداد AbortSignal و لغو cooperative روی commit 1e6cd0a8a22ff3d7bc7ef546d792ecf28aa098a5 با CIهای Push و PR هر دو سبز تأیید شد؛ لغو اجباری side effect در دامنهٔ این زیرگام نیست.

#### زیرگام ۵الف — قرارداد و ذخیره‌سازی پایدار تنظیمات scheduler <تکمیل‌شده؛ CI سبز>
- registry مستقل scheduleها با شناسه، project/workflow/version ثابت، ورودی JSON، interval، زمان اجرای بعدی UTC، timezone ثبت‌شده و وضعیت enabled.
- control plane سراسری مالک با mode دستی/خودکار و enabled؛ مقدار اولیه disabled + manual است.
- SQLite file-backed با WAL، synchronous FULL، migration نسخه‌دار و optimistic revision برای کنترل تعارض چند اتصال.
- این زیرگام فقط پیکربندی را پایدار می‌کند؛ daemon، timer، محاسبهٔ زمان، claim، dispatch، heartbeat و wake/sleep هنوز خارج از دامنه‌اند.

- تحویل کد: commit `ede6f5cfcf4a3c5d0a672f6978554fcc949213eb`.
- CI Push موفق: https://github.com/kazmyr431-bot/Matahari-terbit/actions/runs/51844612133
- CI Pull Request موفق: https://github.com/kazmyr431-bot/Matahari-terbit/actions/runs/51844618681


#### زیرگام ۵ب — planner و claim اتمیک occurrence
- planner قطعی interval بر پایهٔ cursor ذخیره‌شده و زمان UTC ورودی؛ هر tick برای هر schedule حداکثر یک occurrence تولید می‌کند تا catch-up به‌صورت تدریجی انجام شود.
- درج occurrence و پیشبرد nextRunAt در تراکنش فوری SQLite؛ شناسه و idempotency key پایدار و lease برای claim.
- فقط وقتی کنترل سراسری enabled و automatic و خود schedule فعال باشد claim انجام می‌شود؛ lease منقضی‌شده با همان هویت occurrence قابل واگذاری مجدد است.
- این زیرگام dispatch، settlement، daemon، heartbeat یا wake-up مغز را اجرا نمی‌کند؛ آن‌ها بعد از مرز reconciliation در ۵ج خواهند آمد.
- وضعیت CI: در انتظار اجرای workflowهای branch و PR برای commit تحویل.
