# مراجعة أمان Telegram — 2 ديسمبر 2026

## النتيجة

وجدت أن Edge Function المنشورة `telegram-webhook` تعمل بالإصدار 2 مع `verify_jwt=false`. هذا الإعداد مناسب تقنيًا لويبهوك Telegram فقط إذا تحقّق الخادم من `X-Telegram-Bot-Api-Secret-Token`؛ المصدر المنشور يفعل ذلك.

لكن المصدر المنشور يحتوي على مسارين لا يلتزمان بحالة الأمان الحالية:

- `aiReply` يرسل نص المستخدم إلى Lovable AI Gateway دون فحص `emergency_kill_switch` أو `enable_ai_routing`.
- `queueChrome` ينشئ أوامر Companion بحالة `approved` و`requires_approval=false` دون فحص `emergency_kill_switch` أو `enable_external_actions`.
- ربط الحساب يعتمد على `telegram_chat_id` ولا يطابق دائمًا `telegram_user_id`، كما أن استرجاع سجل المحادثة يفلتر بـ`telegram_chat_id` فقط. إذا استُخدمت مجموعة Telegram بدل محادثة خاصة، فقد يؤدي ذلك إلى خلط سياق أكثر من مستخدم.
- نسخة الوظيفة وMigration `20261202022254_telegram_bot_integration` موجودتان في المشروع الحي، لكن لا يوجد لهما ملف مصدر مطابق في فرع `main` وقت الفحص.

## ما يقدمه هذا الفرع

هذا تنفيذ احتياطي fail-closed، وليس تفعيلًا للوكيل:

- يترك `verify_jwt=false` للويبهوك الخارجي، ويشترط سر Telegram في الترويسة.
- يقبل الرسائل من المحادثة الخاصة للحساب المالك فقط، مع مطابقة chat ID وTelegram user ID مع متغيرات بيئة خادمية منفصلة.
- لا يتصل بقاعدة البيانات أو مزود AI.
- لا يخزن نص الرسالة ولا يسترجع سجل محادثات.
- لا ينشئ أوامر Chrome أو Android.
- يرد بحالة واضحة بأن AI والأفعال الخارجية والتخزين متوقفة.

لا يحتوي هذا التغيير على Migration، ولا يطبق أي SQL على المشروع الحي، ولا ينشر Edge Function.

## بوابة النشر

الوظيفة الحية ما زالت بالإصدار 2 حتى يُراجع هذا الفرع ويُعتمد نشره صراحةً. لا تعتبر المشكلة محلولة بمجرد وجود PR. قبل أي نشر لاحق يجب التحقق من وجود أسماء الأسرار التالية في إعدادات Supabase فقط، دون كشف قيمها:

- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_WEBHOOK_SECRET`
- `TELEGRAM_OWNER_CHAT_ID`
- `TELEGRAM_OWNER_USER_ID`

يجب استعادة ملف Migration الأصلي من مصدره المعتمد قبل أي تغيير مستقبلي على جداول Telegram؛ لا تعِد إنشاء Migration بالنسخة نفسها ولا تعِد تطبيقها.
