# تصمیم معماری رابط مدیریتی طلوع

- وضعیت: تصمیم اولیه برای نمونهٔ رابط مدیریتی
- شاخه: `feature/react-persian-dashboard`
- تاریخ: ۲۰۲۶-۱۲-۲۵
- دامنه: پنل وب مدیریت طلوع؛ نه موتور عامل‌ها، نه backend و نه اپلیکیشن کنترل دستگاه اندروید

## تصمیم

برای نخستین رابط مدیریتی وب از **React + TypeScript + Vite** استفاده می‌کنیم؛ لایهٔ ترجمه با **i18next + react-i18next** پیاده می‌شود. رابط به‌صورت یک برنامهٔ وب مستقل ساخته می‌شود و فقط از طریق قرارداد API نسخه‌بندی‌شده با backend آینده ارتباط خواهد داشت.

این تصمیم محدود به پنل وب است. برای کنترل عمیق دستگاه اندروید، بعداً یک همراه بومی اندروید یا سرویس دستگاه با مجوزهای سیستم‌عامل بررسی می‌شود؛ انتخاب React برای داشبورد به معنی انتخاب آن برای همهٔ اجزای طلوع نیست.

## مقایسهٔ گزینه‌ها

| گزینه | نقاط قوت | محدودیت/هزینه | نتیجه برای این دامنه |
|---|---|---|---|
| React + TypeScript + Vite | اکوسیستم گستردهٔ رابط و ابزارها؛ TypeScript؛ خروجی ایستا قابل میزبانی؛ react-i18next؛ جداسازی frontend از backend | نیازمند انتخاب جداگانهٔ مسیریابی، state و اجزای UI؛ Vite خودش type-check انجام نمی‌دهد | **انتخاب نخست** برای پنل مدیریتی مستقل |
| Svelte + SvelteKit | کامپایل کامپوننت‌ها؛ چارچوب یکپارچه برای برنامه وب؛ خروجی کم‌حجم در بسیاری از سناریوها | اکوسیستم و بازار نیروی انسانی کوچک‌تر از React؛ برای این پروژه مزیت تعیین‌کننده‌ای نسبت به انتخاب اول روشن نیست | گزینهٔ معتبر؛ فعلاً انتخاب نمی‌شود |
| Flutter | یک کدبیس برای Android، iOS، وب و دسکتاپ؛ ابزارهای localization و RTL در چارچوب | برای پنل مدیریتی وب، وابستگی به مدل widget/rendering اختصاصی؛ تعامل با semantics و ابزارهای بومی وب باید جداگانه ارزیابی شود | برای اپلیکیشن همراه بومی آینده دوباره بررسی شود، نه انتخاب خودکار برای پنل وب |

## دلایل انتخاب

1. پنل مدیریتی در گام نخست یک برنامهٔ داخلی/عملیاتی است؛ SEO و رندر سمت سرور الزام فعلی نیست. بنابراین خروجی ایستای Vite و استقرار روی میزبان ساده کافی است.
2. React با TypeScript قراردادهای کامپوننت و داده را قابل بررسی‌تر می‌کند.
3. react-i18next فایل‌های ترجمه، pluralization و امکان استفاده از منابع مشترک در React Native/Expo را مستند کرده است.
4. Vite فرایند توسعه و ساخت تولید را جدا می‌کند؛ چون تبدیل TypeScript معادل type-check نیست، CI باید `tsc --noEmit` را جدا از `vite build` اجرا کند.
5. هیچ اتصال مستقیم به مدل هوش مصنوعی یا زیرساخت عامل‌ها در frontend قرار نمی‌گیرد.

## قواعد معماری

- رابط فقط از طریق API قرارداددار و نسخه‌بندی‌شده با backend صحبت می‌کند.
- کلیدها و اسرار providerها هرگز در bundle مرورگر قرار نمی‌گیرند.
- زبان پیش‌فرض `fa` و جهت آن `rtl` است؛ جهت از locale تعیین می‌شود و به فارسی hard-code نمی‌شود.
- CSS باید از ویژگی‌های منطقی مانند `margin-inline`، `padding-inline` و `inset-inline` استفاده کند.
- متن‌های مختلط از HTML directionality و ایزوله‌سازی درست استفاده می‌کنند؛ متن برای نمایش دستی معکوس نمی‌شود.
- ارقام، تاریخ، ساعت و واحدها با `Intl` و locale format می‌شوند؛ دادهٔ داخلی تغییر نمی‌کند.
- متن‌های رابط فقط از کاتالوگ ترجمه خوانده می‌شوند.
- نمونهٔ فعلی صرفاً prototype است؛ هیچ داده یا وضعیت عملیاتی زنده‌ای را نمایش نمی‌دهد.
- وابستگی‌ها باید نسخه‌بندی، به‌روزرسانی و در CI بررسی شوند؛ قبل از انتشار عمومی، audit و lockfile لازم است.

## معیارهای پذیرش گام نخست

- [ ] برنامه با `npm run typecheck` بدون خطا بررسی شود.
- [ ] برنامه با `npm run build` ساخته شود.
- [ ] فارسی در بارگذاری نخست فعال و `lang=fa` و `dir=rtl` روی سند باشد.
- [ ] تغییر زبان به انگلیسی، `lang=en` و `dir=ltr` را اعمال کند.
- [ ] در عرض موبایل، منو قابل باز و بسته‌شدن باشد.
- [ ] پیام نمونهٔ فارسی همراه URL/شناسهٔ انگلیسی بدون شکستن جهت نمایش داده شود.
- [ ] رابط صریحاً اعلام کند که هنوز به backend متصل نیست.
- [ ] هیچ credential یا API key در frontend وجود نداشته باشد.

## منابع رسمی بررسی‌شده

- React: TypeScript with React — https://react.dev/learn/typescript
- Vite: Getting Started / Build / TypeScript — https://vite.dev/guide/
- Svelte و SvelteKit — https://svelte.dev/docs/svelte/overview و https://svelte.dev/docs/kit/introduction
- Flutter architecture و internationalization — https://docs.flutter.dev/resources/architectural-overview و https://docs.flutter.dev/ui/internationalization
- react-i18next — https://www.i18next.com/react
- i18next formatting و direction — https://www.i18next.com/translation-function/formatting و https://www.i18next.com/overview/api
- MDN CSS logical properties و HTML dir — https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Logical_properties_and_values و https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/dir

الگوهای فنی و مستندات رسمی بررسی شده‌اند؛ کد اختصاصی هیچ پروژه‌ای کپی نشده است.


## وضعیت نمونهٔ اولیه

- فایل‌های پایهٔ React، TypeScript و Vite ایجاد شده‌اند.
- نمونهٔ داشبورد فارسی/RTL، تعویض آزمایشی زبان فارسی و انگلیسی، و چیدمان واکنش‌گرا اضافه شده‌اند.
- منابع ترجمه در `src/locales/fa.json` و `src/locales/en.json` قرار دارند.
- گردش‌کار CI برای اجرای typecheck و build اضافه شده است.
- تا زمان ثبت این به‌روزرسانی، اجرای CI برای commit شاخه در پاسخ GitHub قابل مشاهده نبود؛ بنابراین build و typecheck را موفق اعلام نمی‌کنیم.
- lockfile هنوز تولید و commit نشده است؛ پیش از تثبیت نسخه‌ها و انتشار، باید با اجرای نصب واقعی ایجاد شود.
- نمونهٔ فعلی backend ندارد و فقط وضعیت خالی/نمایشی را نشان می‌دهد.
