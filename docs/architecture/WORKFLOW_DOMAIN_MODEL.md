# مدل دامنه و قراردادهای پایهٔ workflow طلوع

## هدف و مرز مرحله

این سند و کد `src/domain/workflow.ts` قرارداد دادهٔ اولیهٔ workflow را تعریف می‌کنند. این مرحله فقط مدل و اعتبارسنجی ساختاری را تحویل می‌دهد؛ هنوز پایگاه داده، API، صف، زمان‌بند، موتور اجرا، node/plugin runtime یا UI ویرایش workflow ساخته نشده‌اند.

مدل مستقل طلوع است و از source code یا مدل داخلی n8n کپی نشده است.

## موجودیت‌ها و رابطه‌ها

- **Project** ظرف جداسازی داده‌ها و منابع است.
- **Workflow** هویت پایدار گردش‌کار درون یک پروژه است و به نسخهٔ draft و در صورت انتشار به نسخهٔ منتشرشده اشاره می‌کند.
- **WorkflowDefinition** snapshot نسخه‌دار و قابل ارجاع workflow است؛ execution آینده باید به یک شناسهٔ نسخهٔ مشخص متصل شود.
- **WorkflowNode** یک گام typed است. نوع‌های پایه: trigger، action، condition، transform، agent، wait، subworkflow و output.
- **WorkflowEdge** اتصال جهت‌دار بین دو node موجود است.
- **WorkflowTrigger** روش شروع workflow است: manual، schedule، webhook، event یا poll.
- **CredentialReference** فقط ارجاع به secret vault را نگه می‌دارد؛ secret خام هرگز بخشی از workflow JSON نیست.
- **WorkflowExecution** یک اجرای مستقل است و شناسهٔ snapshot نسخه، پروژه و کلید idempotency اختیاری دارد.
- **ExecutionStep** وضعیت، تلاش، ورودی/خروجی و خطای یک node را در یک execution ثبت می‌کند.
- **DomainEvent** رخداد قابل همبستگی با correlationId و causationId است.

## اختیار مغز و کنترل انسانی

- WorkflowDefinition.createdBy و WorkflowExecution.requestedBy هویت آغازکننده را ثبت می‌کنند: human، agent یا system.
- WorkflowAccessPolicy قرارداد سطح دسترسی انسان، عامل و سیستم را تعریف می‌کند و اقداماتی را که نیازمند تأیید انسانی هستند مشخص می‌کند.
- هدف محصول این است که مغز متصل بتواند در محدوده مجوز خود workflow را از صفر ایجاد، ویرایش، اعتبارسنجی، منتشر/فعال، اجرا، متوقف و پایش کند؛ مدیر انسانی کنترل مدیریتی، مشاهده، محدودسازی، لغو و override را حفظ می‌کند.
- این مرحله قراردادها را تعریف می‌کند؛ enforcement واقعی policy، تأیید انسانی و API در مراحل backend و امنیت پیاده‌سازی و آزمون می‌شوند. وجود نوع در کد به معنی فعال بودن دسترسی خودکار نیست.

## قواعد و invariantهای این مرحله

1. شناسه‌های node، edge و trigger درون یک definition یکتا هستند.
2. هر edge باید source و target موجود داشته باشد.
3. هر trigger باید به node موجود ارجاع دهد.
4. پارامترها و پیکربندی‌ها باید JSON-serializable باشند؛ function، undefined، NaN و Infinity مجاز نیستند.
5. نسخهٔ definition عدد صحیح مثبت است و timestampها ISO-8601 معتبر هستند.
6. definition پیش‌نویس می‌تواند بدون trigger باقی بماند؛ برای انتشار، دست‌کم یک trigger لازم است.
7. secret خام، access token یا رمز در مدل workflow قرار نمی‌گیرد؛ فقط secretRef نگهداری می‌شود.
8. execution باید workflowVersionId را ثبت کند تا ویرایش بعدی definition اجرای قبلی را تغییر ندهد.
9. این validator گراف را از نظر ساختار و ارجاع بررسی می‌کند؛ کشف چرخه، سازگاری نوع پورت‌ها، قابلیت اجرای node و مجوزها در مراحل موتور و اعتبارسنجی معنایی انجام می‌شود.

## آزمون‌ها

آزمون‌های مستقل با Node.js test runner در `tests/workflow-domain.test.mjs` قرار دارند و فایل TypeScript را با type stripping در Node 22 بارگذاری می‌کنند. فرمان‌ها:

```bash
npm run test:domain
npm run typecheck
npm run build
```

## تصمیم‌های تعویقی

- پایگاه داده و migration: پس از تثبیت قرارداد و انتخاب storage در مرحلهٔ زیرساخت.
- API transport و authentication: مرحلهٔ backend.
- persistence و immutable publish: مرحلهٔ انتشار و اجرای workflow.
- engine، queue، worker و scheduler: مراحل بعدی نقشهٔ راه.
- JSON Schema رسمی برای تبادل خارجی: پس از تثبیت قراردادهای runtime؛ فعلاً TypeScript contract و validator آزمون‌شده مرجع اولیه هستند.

## وضعیت

مرحلهٔ ۱ فقط زمانی کامل محسوب می‌شود که آزمون domain، typecheck و build در CI سبز باشند.
