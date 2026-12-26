# ممیزی مرجع n8n برای طراحی مستقل طلوع

- تاریخ ممیزی: 2026-12-25
- مرجع: https://github.com/n8n-io/n8n (شاخه master)
- مخزن طلوع: https://github.com/kazmyr431-bot/Matahari-terbit
- شاخه طلوع: feature/react-persian-dashboard
- commit طلوع هنگام شروع ممیزی: 8ad47f13a744507058ebf9eb3f911ebb96331fa2
- وضعیت: مرحله صفر نقشه راه تکمیل شد؛ این سند مطالعه و تصمیم معماری است، نه پیاده‌سازی موتور.

## ۱. دامنه و روش

در این ممیزی README، LICENSE، package/workspace manifests، ساختار repository، مستندات رسمی backend و execution، coordination و queue-mode بررسی شدند. در tree مرجع حدود 48,579 ورودی مشاهده شد و در آن زمان tree کامل بود (truncated=false). ساختار monorepo چندبخشی است و اجزای اصلی در packages/cli، packages/core، packages/workflow، packages/nodes-base، packages/frontend و packages/@n8n قرار دارند.

شمارش snapshot ساختار کد در این commit:
- 555 فایل با الگوی نام *.node.ts در packages/nodes-base/nodes
- 417 فایل با الگوی نام *.credentials.ts در packages/nodes-base/credentials
این اعداد صرفاً شمارش فایل در tree هستند؛ تعداد محصولی integrations یا nodeهای قابل نصب را دقیقاً نشان نمی‌دهند.

## ۲. معماری مشاهده‌شده در n8n

### لایه‌ها
- CLI / Main: HTTP API، کنترلرها، مدیریت workflow، credentials، triggerها، webhookها و هماهنگی اجرا.
- Core: موتور اجرای nodeها، context اجرا، بارگذاری node، رمزنگاری، داده باینری و ابزارهای runtime.
- Workflow: مدل workflow، graph، expression، پارامترها و انواع مشترک بین backend و frontend.
- Nodes Base: nodeها و credential adapters برای سرویس‌های خارجی.
- Frontend editor: تجربهٔ ساخت و مدیریت workflow.
- Database / persistence: مدل‌ها، repositoryها، migrationها و ثبت execution.
- Agents runtime: runtime عامل و ادغام ابزار/گردش‌کار.

### چرخه اجرای workflow
1. شروع اجرا می‌تواند دستی، webhook، schedule، retry، workflow دیگر یا agent باشد.
2. سیستم نسخه منتشرشده workflow را resolve می‌کند؛ draft منتشرنشده نباید اجرای production را تغییر دهد.
3. یک execution پایدار ساخته می‌شود.
4. موتور node آماده را اجرا و داده را به nodeهای بعدی منتقل می‌کند.
5. lifecycle hooks قبل/بعد از node و workflow وضعیت و نتیجه را ذخیره و progress را منتشر می‌کنند.
6. وضعیت، زمان شروع/پایان، داده و خطا برای مشاهده و بازیابی نگهداری می‌شوند.
7. Wait می‌تواند اجرای طولانی را پایدار ذخیره و بعداً با رویداد/URL ادامه دهد.

### صف و worker
- Main درخواست/trigger را می‌پذیرد و execution را ایجاد می‌کند.
- Queue پیام اجرای دارای execution ID را نگه می‌دارد.
- Worker جزئیات workflow و ورودی را از persistence می‌خواند، اجرا می‌کند و نتیجه را ذخیره می‌کند.
- Webhook processor می‌تواند دریافت webhook را از main جدا کند.
- Redis در معماری queue mode برای صف و pub/sub هماهنگی به‌کار می‌رود.
- محدودیت concurrency، heartbeat/leader coordination و poolهای worker برای کنترل بار و جلوگیری از کارهای singleton تکراری لازم‌اند.
- این معماری n8n به‌عنوان الگو مطالعه شده؛ فناوری دقیق طلوع (Redis یا جایگزین) در مرحله طراحی خودش انتخاب خواهد شد و از پیش کپی نمی‌شود.

### مدل داده و کنترل انتشار
- Workflow و execution از هم جدا هستند.
- اجرای production به نسخه منتشرشده متصل است.
- اجرای هر گام باید وضعیت و داده ورودی/خروجی و خطا را قابل مشاهده کند.
- draft، publish، immutable execution snapshot، retry و resume باید به‌عنوان نیازهای مستقل طراحی شوند.

### توسعه‌پذیری و امنیت
- node و credential دو مفهوم مرتبط ولی مجزا هستند: یک node رفتار integration را اجرا می‌کند و credential دسترسی امن را فراهم می‌کند.
- کد سفارشی باید از runtime اصلی جدا و sandbox شود؛ مستندات n8n صراحتاً task runner را لایه ایزوله‌سازی کد کاربر معرفی می‌کند.
- secretها نباید در workflow JSON یا log به‌صورت آشکار ذخیره شوند.
- API، webhook، role/permission، audit، observability، binary data و migrations اجزای مهم محصول‌اند.

## ۳. ماتریس تصمیم برای طلوع

| حوزه | الگوی مورد مطالعه از n8n | تصمیم طلوع | بازطراحی موبایل‌محور |
|---|---|---|---|
| مدل workflow | graph از node و edge | نیاز قطعی | فرم‌محور و graph قابل لمس روی گوشی |
| triggerها | manual, schedule, webhook, event | نیاز قطعی | ایجاد/مدیریت trigger با کنترل‌های مناسب صفحه کوچک |
| execution engine | node-by-node و lifecycle hooks | نیاز قطعی | موتور مستقل از UI و مغز |
| execution history | وضعیت و ورودی/خروجی گام‌ها | نیاز قطعی | timeline خوانا و قابلیت retry/resume |
| queue/workers | جداسازی orchestrator از اجرا | نیاز قطعی | backend سروری؛ موبایل فقط کنترل و مشاهده |
| scheduler | زمان‌بندی مستقل از اجرای کار | نیاز قطعی و توسعه‌یافته | supervisor مستقل برای بیدارکردن مغز خوابیده |
| branching/control flow | شرط، merge، wait، sub-workflow | نیاز قطعی | ویرایش ساده و دسترس‌پذیر در موبایل |
| data mapping | expression و schema | نیاز قطعی | فرم و پیشنهاددهی؛ ویرایشگر پیشرفته اختیاری |
| integrations | node و credential جدا | نیاز قطعی | catalog قابل جست‌وجو و OAuth امن |
| custom code | task runner sandbox | با محدودیت شدید | اجرای کد در sandbox سرور، نه داخل اپ گوشی |
| version/publish | draft و نسخه منتشرشده | نیاز قطعی | تأیید انتشار با موبایل |
| agent runtime | agent turns و tool use | طلوع توسعه می‌دهد | مغز مستقل، قابل تعویض و عامل‌های متعدد |
| rooms/collaboration | همکاری/اشتراک منابع | طلوع توسعه می‌دهد | دو اتاق تصمیم‌گیری و انتقال پیام/نتیجه |
| device automation | خارج از دامنه اصلی n8n | طلوع توسعه می‌دهد | Android adapter مجاز و بدون فرض root |
| mobile editor | canvas دسکتاپ‌محور | بازطراحی مستقل | mobile-first؛ canvas تنها راه ساخت نباشد |

## ۴. تصمیم‌های معماری حاصل

1. **کپی ممنوع:** هیچ source file، node implementation، UI، متن مستندات یا طراحی اختصاصی n8n به طلوع منتقل نمی‌شود. فقط نیازمندی‌ها و الگوهای عمومی مهندسی به زبان مستقل ثبت می‌شوند.
2. **مرزبندی control plane و execution plane:** کنترل، زمان‌بندی و API از worker اجرای workflow جدا باشند تا توقف یک مغز یا worker زمان‌بند را از بین نبرد.
3. **execution پایدار:** هر workflow run و هر step دارای شناسه، وضعیت، checkpoint، retry policy و audit باشد.
4. **نسخه منتشرشده تغییرناپذیر برای اجرا:** اجرای آغازشده به snapshot مشخص متصل بماند.
5. **idempotency و recovery:** trigger و queue باید در برابر retry، crash و restart مقاوم باشند.
6. **امنیت افزونه و کد:** integrationها با قرارداد محدود، credential vault و حداقل مجوز اجرا شوند؛ کد سفارشی در sandbox جدا باشد.
7. **موبایل-first:** گوشی رابط مدیریت، کنترل، اعلان و در صورت نیاز device executor است؛ اجرای سنگین روی backend/worker انجام می‌شود.
8. **مغز اختیاری است، زمان‌بند حیاتی نیست:** scheduler/supervisor باید بدون LLM و بدون زنده‌بودن مغز کار کند.
9. **انتخاب فناوری بعداً:** n8n با Redis/Bull پیاده‌سازی شده، اما طلوع پس از تعریف نیازهای persistence، deployment و بار، فناوری خودش را انتخاب می‌کند.
10. **n8n interop اختیاری:** webhook/API برای اتصال به n8n در آینده فراهم شود؛ طلوع به اجرای n8n وابسته نشود.

## ۵. وضعیت فعلی مخزن طلوع

در شاخه ممیزی‌شده، مخزن شامل نمونه رابط React + TypeScript + Vite، i18n، CSS، مستندات قابلیت‌ها/حاکمیت و CI وب است. فایل‌های موجود در tree عبارت‌اند از:
- CAPABILITIES.md
- GOVERNANCE_AND_EXECUTION.md
- src/App.tsx, src/i18n.ts, src/main.tsx, src/styles.css
- ترجمه‌های fa/en
- اسناد تصمیم frontend، localization و roadmap

در tree فعلی، backend، workflow engine، database schema، queue، worker، scheduler service، credential vault، API server و integration runtime پیاده‌سازی نشده‌اند. این موضوع به معنی شکست نیست؛ مخزن در حال حاضر نمونهٔ اولیه frontend و اسناد است و مرحله‌های فنی بعدی باید این زیرساخت را بسازند.

## ۶. مجوز n8n و محدودیت استفاده

README رسمی n8n می‌گوید مخزن تحت Sustainable Use License و Enterprise License توزیع می‌شود. LICENSE.md می‌گوید استفاده/تغییر نرم‌افزار تحت Sustainable Use برای استفاده داخلی کسب‌وکار یا استفاده شخصی/غیرتجاری مجاز است و توزیع به دیگران باید رایگان و غیرتجاری باشد؛ فایل‌های .ee و .ee directories تحت آن مجوز نیستند و به Enterprise License نیاز دارند. اجزای ثالث مجوزهای اصلی خود را دارند.

بنابراین:
- این ممیزی فقط مرجع مطالعه است.
- طلوع کد n8n را کپی یا fork نمی‌کند.
- اگر روزی استفاده مستقیم از هر بسته/کد یا توزیع آن مطرح شد، همان جزء و مدل کسب‌وکار باید جداگانه از نظر مجوز بررسی شود.
- مجوز هر وابستگی تازه در طلوع نیز مستقل بررسی خواهد شد.

## ۷. خروجی و معیار پایان مرحله صفر

- [x] ساختار monorepo و package boundaries بررسی شد.
- [x] execution engine و lifecycle بررسی شد.
- [x] queue mode، worker و coordination بررسی شد.
- [x] workflow model، triggers، credentials و node catalog بررسی شد.
- [x] mobile fit و قابلیت‌های اختصاصی طلوع تفکیک شدند.
- [x] مجوز و ممنوعیت کپی ثبت شد.
- [x] وضعیت واقعی مخزن طلوع و فاصله آن با هدف ثبت شد.
- [x] ترتیب مرحله بعدی تعیین شد.

**نتیجه:** مرحله صفر تکمیل شد. مرحله بعدی نقشه راه، مرحله ۱ یعنی طراحی مدل داده و قراردادهای پایهٔ workflow است. در این مرحله هنوز موتور اجرا یا رابط workflow ساخته نمی‌شود.


## تکمیل مرجع صف n8n برای حضور و سلامت Worker

مستند رسمی queue mode، تفکیک main instance از workerهای اجرا، مقیاس‌پذیری با افزودن/حذف worker، health endpointهای `/healthz` و `/healthz/readiness` و مشاهدهٔ workerها را توضیح می‌دهد. طلوع این الگوها را در O2-6b به‌صورت registry مستقل و lease-based heartbeat بازطراحی می‌کند. تفاوت مهم: health lease منقضی در طلوع فقط `suspected_unavailable` است و اثبات مرگ process نیست. انتخاب SQLite فعلی فقط برای یک میزبان است؛ خود مستند n8n نیز استفاده از SQLite برای queue mode توزیع‌شده را توصیه نمی‌کند. مرجع رسمی: https://docs.n8n.io/hosting/scaling/queue-mode/
