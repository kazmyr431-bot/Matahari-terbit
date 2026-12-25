# موتور اجرای workflow طلوع

## دامنه
مرحلهٔ ۲ یک موتور اجرای in-process و مستقل از React/UI و transport می‌سازد. ورودی آن یک WorkflowDefinition نسخه‌دار، شناسهٔ execution، دادهٔ اولیه و registry از handlerهای مجاز است. خروجی شامل وضعیت execution و گزارش مرحله‌به‌مرحله است. این پیاده‌سازی مستقل است و کد n8n در آن استفاده نشده است.

## رفتار پیاده‌سازی‌شده
- مرتب‌سازی گراف جهت‌دار بدون چرخه با الگوریتم topological.
- اجرای trigger به‌صورت عبوردهندهٔ دادهٔ ورودی؛ actionهای دیگر فقط از registry تزریق‌شده اجرا می‌شوند.
- انتقال خروجی هر گام به گام بعدی؛ برای چند ورودی، شیء کلیددار بر اساس شناسهٔ والد تحویل می‌شود.
- ثبت وضعیت succeeded/failed/skipped، ورودی/خروجی، attempt و زمان شروع/پایان هر گام.
- توقف گام‌های بعدی پس از شکست؛ خطا با کد و پیام ثبت می‌شود.
- رد گراف دارای چرخه یا edge با ارجاع نامعتبر پیش از اجرای nodeها.
- تزریق handlerها از بیرون؛ موتور دسترسی پیش‌فرض به شبکه، فایل، shell یا credential ندارد.

## قرارداد handler
هر handler با node.type ثبت می‌شود و context شامل شناسهٔ اجرا، node، ورودی مؤثر و ورودی‌های والدهاست. handler باید JsonValue برگرداند. دسترسی ابزارها و اسرار باید در لایه‌های بعدی با مجوز صریح و sandbox فراهم شود.

## محدودیت‌های عمدی
- وضعیت موتور فعلی در حافظه است؛ restart فرایند اجرای جاری را به‌تنهایی بازیابی نمی‌کند.
- صف پایدار، worker، scheduler و بیدارباش مغز هنوز ساخته نشده‌اند.
- retry/backoff، wait/resume، cancellation، loop/branch routing و اجرای subworkflow به مرحله‌های بعد موکول شده‌اند.
- اجرای موازی و orchestration durable هنوز وجود ندارد.
- این موتور هنوز به داشبورد یا مغز متصل نشده و به‌تنهایی قابلیت عملیاتی محصول کامل نیست.

## آزمون‌ها و معیار پذیرش
فرمان `npm run test:domain` آزمون‌های قرارداد دامنه و موتور را اجرا می‌کند. معیار مرحله: اجرای چندگامه، انتقال داده، ترتیب توپولوژیک، ادغام چند ورودی، ثبت خطا/گام‌های ردشده و رد چرخه؛ سپس typecheck و build باید سبز باشند.

## قرارداد ذخیره‌سازی execution — زیرگام ۴الف
در `src/storage/execution-store.ts` مرز ذخیره‌سازی مستقل از موتور تعریف شده است:
- snapshot نسخه‌دار execution و stepها با زمان‌های ایجاد/به‌روزرسانی و revision.
- عملیات `create`، `get`، `save` با کنترل optimistic revision و `listRecoverable`.
- ایجاد execution و بررسی کلید idempotency در adapter پایدار باید اتمیک باشد.
- `InMemoryExecutionStore` فقط adapter مرجع برای تست/توسعه است و durability یا idempotency بین‌فرایندی ارائه نمی‌کند.

این زیرگام قرارداد و adapter آزمایشی را تحویل می‌دهد، نه بازیابی پس از restart.

## ذخیره‌ساز SQLite — زیرگام ۴ب <تکمیل‌شده؛ CI شمارهٔ ۹۱ موفق>
در `src/storage/sqlite-execution-store.ts` یک adapter سمت سرور Node.js با SQLite و `better-sqlite3` اضافه شده است:
- فایل پایگاه دادهٔ واقعی؛ مسیر `:memory:` عمداً رد می‌شود تا اشتباهاً ادعای دوام داده نشود.
- migration نسخه‌دار با `PRAGMA user_version`؛ نسخهٔ ناشناختهٔ جدیدتر رد می‌شود و فایل خراب هرگز خودکار پاک/بازسازی نمی‌شود.
- حالت WAL، `synchronous = FULL` و busy timeout محدود برای رفتار مشخص در قفل.
- قید یکتای دیتابیس برای کلید idempotency در محدودهٔ project + workflow؛ عملیات create در تراکنش فوری انجام می‌شود.
- ذخیرهٔ snapshot کامل execution و stepها در یک تراکنش؛ `save` با شرط revision و افزایش اتمیک revision.
- بازیابی فهرست executionهای queued/running/waiting با ترتیب قطعی.
- خطای snapshot خراب به‌صورت صریح گزارش می‌شود؛ دادهٔ خراب نادیده گرفته یا با مقدار پیش‌فرض جایگزین نمی‌شود.
- آزمون restart با بستن و بازگشایی اتصال، دو اتصال مستقل، idempotency، تعارض revision، ترتیب بازیابی و عدم reset فایل خراب.

### مرزهای عملیاتی و محدودیت‌ها
- این adapter فقط برای runtime سمت سرور Node.js است و نباید از bundle مرورگر یا Vite import شود؛ هنوز backend/API در این مخزن وجود ندارد و این adapter به رابط وب متصل نشده است.
- SQLite برای یک میزبان/فایل مشترک و بار نوشتن متوسط مناسب است؛ چند سرور مستقل یا نوشتن پرتراکم نیازمند ارزیابی PostgreSQL و adapter دیگر است.
- تراکنش‌ها فقط برای عملیات کوتاه دیتابیس هستند؛ هیچ درخواست مدل، شبکه یا ابزار بیرونی داخل تراکنش باز نگه داشته نمی‌شود.
- idempotency ذخیره‌سازی به‌تنهایی side effect بیرونی را exactly-once نمی‌کند؛ checkpoint، outbox/inbox و reconciliation در زیرگام ۴ج لازم‌اند.
- `better-sqlite3` یک افزونهٔ native دارد؛ CI لینوکس Node 22 نصب و build آن را می‌آزماید. محیط‌های deployment باید باینری سازگار با سیستم‌عامل/معماری خود داشته باشند.

وضعیت: پیاده‌سازی و آزمون CI تأیید شده است (۳۱ تست موفق، typecheck و production build موفق). این تأیید به adapter SQLite محدود است؛ اجرای workflow هنوز از آن استفاده نمی‌کند.


## اتصال اولیهٔ موتور به ذخیره‌ساز — زیرگام ۴ج-۱

در `src/engine/durable-workflow-runner.ts` یک مرز اجرایی سمت سرور اضافه شده است:
- ابتدا execution با وضعیت queued و کلید idempotency در `ExecutionStore` ایجاد می‌شود؛ سپس running و در پایان وضعیت نهایی، خروجی، خطا و فهرست stepها ذخیره می‌شوند.
- درخواست تکراری با همان کلید idempotency اگر قبلاً terminal شده باشد، snapshot موجود را برمی‌گرداند و handlerها را دوباره اجرا نمی‌کند.
- اگر رکورد موجود queued/running/waiting باشد، `DurableExecutionRecoveryRequiredError` صادر می‌شود. این رفتار عمدی است: ممکن است side effect بیرونی قبل از crash رخ داده باشد اما نتیجه هنوز ذخیره نشده باشد؛ replay کورکورانه ناامن است.
- آزمون SQLite چرخهٔ ذخیره‌سازی، بازگشایی دیتابیس، عدم اجرای دوبارهٔ درخواست تکمیل‌شده و توقف امن اجرای نیمه‌تمام را پوشش می‌دهد.

### محدودیت صریح این زیرگام
این اولین اتصال durable lifecycle است، نه checkpoint/resume کامل. موتور فعلی هنوز همهٔ nodeها را در یک اجرای in-process اجرا می‌کند و نتیجهٔ stepها را پس از پایان اجرای موتور ذخیره می‌کند؛ بنابراین crash وسط workflow ممکن است وضعیت running باقی بگذارد. checkpoint write-through قبل/بعد هر node، بازسازی branch state و resume از آخرین step پایدار، کار زیرگام بعدی ۴ج است. exactly-once برای side effectهای خارجی ادعا نمی‌شود.


## Checkpoint write-through هر گام — زیرگام ۴ج-۲

- موتور callbackهای `onStepStarted` و `onStepCompleted` را در مرز اجرای هر node منتشر می‌کند.
- runner پیش از فراخوانی handler وضعیت node را `running` ذخیره می‌کند؛ پس از تکمیل/شکست/skip نیز نتیجهٔ همان node را با optimistic revision در snapshot پایدار می‌نویسد.
- هر checkpoint فقط پس از موفقیت `ExecutionStore.save` معتبر است؛ اگر ذخیره‌سازی شکست بخورد، اجرای موتور متوقف می‌شود.
- زیرگام ۴ج-۳ بازسازی state از nodeهای succeeded/skipped را اضافه می‌کند: خروجی‌های قبلی و انتخاب branch بازیابی می‌شوند و موتور از نخستین node ثبت‌نشده ادامه می‌دهد.
- رکورد running بدون هیچ node checkpoint قابل ادامه است، زیرا runner پیش از فراخوانی هر handler، checkpoint آن node را پایدار می‌کند.
- node دارای checkpoint running/failed/waiting یا snapshot ناسازگار خودکار replay نمی‌شود و به reconciliation نیاز دارد.
- این resume به‌تنهایی side effect خارجی exactly-once نمی‌کند؛ outbox/inbox، reconciliation عملیاتی و هماهنگی چند worker هنوز لازم‌اند.


## لغو cooperative handler — زیرگام ۴د-۱
- ExecuteWorkflowOptions.signal به context هر handler منتقل می‌شود؛ handler باید signal را بررسی کند و در زمان لغو عملیات خود را متوقف/پاک‌سازی کند.
- اگر handler با AbortError رد شود یا signal هنگام اجرا abort شود، node با وضعیت cancelled checkpoint می‌شود و execution به وضعیت terminal cancelled می‌رسد؛ nodeهای بعدی اجرا نمی‌شوند.
- این قرارداد لغو اجباری Promise یا side effect خارجی را فراهم نمی‌کند. handler غیرهمکار ممکن است ادامه دهد؛ timeout نیز side effect را متوقف نمی‌کند. در این موارد reconciliation لازم است.
- durable runner وضعیت cancelled را در SQLite نگه می‌دارد و درخواست تکراری را دوباره اجرا نمی‌کند.
