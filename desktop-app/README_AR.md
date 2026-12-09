# AbanoubAI Desktop — Windows Offline

هذا مشروع تطبيق Windows مستقل (Tauri 2) وليس اختصارًا للموقع. يحفظ المحادثات والذاكرة في SQLite داخل مجلد بيانات التطبيق، ويشغّل llama.cpp محليًا على CPU.

## النموذجان

- Qwen2.5 0.5B Instruct Q4_K_M — Apache-2.0 — 397,807,936 bytes.
- Llama 3.2 1B Instruct Q4_K_M — Llama 3.2 Community License — 807,694,464 bytes.

يتم تنزيل كل نموذج من إصدار Hugging Face مثبت (commit-pinned) عبر HTTPS. يتأكد التطبيق من الحجم الكامل قبل تثبيت الملف. يجب مراجعة شروط ترخيص Llama 3.2 قبل إعادة التوزيع. لا توضع الأوزان داخل ملف التثبيت؛ يمكن تنزيلها من داخل التطبيق.

## التشغيل

يتطلب Windows x64. يقوم CI ببناء llama-server.exe من مصدر llama.cpp الموجود في المستودع ثم يرفقه بالتطبيق. بعد تثبيت التطبيق، افتح مدير النماذج ونزّل النموذجين أول مرة. بعدها يعمل كل نموذج دون اتصال. يتم تشغيل نموذج واحد في الذاكرة في الوقت نفسه، على CPU، مع سياق 1024 ورقم thread محدود لتقليل الضغط على ذاكرة 8GB.

## الذاكرة والتحسين

قاعدة SQLite محلية تتضمن المحادثات والرسائل والذكريات والتقييمات وفهرس FTS5 وسجل النماذج. التحسين المستمر هنا هو ذاكرة محلية واسترجاع المعرفة وتقييمات المستخدم وتحديثات إصدارات موثقة. لا يجري التطبيق تدريبًا تلقائيًا أو تعديلًا ذاتيًا لأوزان النماذج.

## البناء المحلي للمطورين

1. تثبيت Rust stable وNode.js 22 وCMake وVisual Studio Build Tools مع C++.
2. بناء llama.cpp: `cmake -S ../android-companion/third_party/llama.cpp -B build/llama -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DLLAMA_BUILD_SERVER=ON -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_TOOLS=OFF -DBUILD_SHARED_LIBS=OFF`.
3. `cmake --build build/llama --config Release --target llama-server --parallel 2`.
4. نسخ `llama-server.exe` إلى `desktop-app/binaries/llama-server.exe`.
5. `cd desktop-app && cargo install tauri-cli --version '^2' && cargo tauri build`.

## الاختبارات المطلوبة قبل الإصدار

- تثبيت نظيف على Windows x64.
- تنزيل كل نموذج والتحقق من الحجم، تشغيله، وإرسال مطالبة عربية دون اتصال.
- إعادة تشغيل التطبيق وقراءة المحادثة والذاكرة من SQLite.
- تبديل النموذج والتأكد من إيقاف العملية السابقة.
- التحقق من أن تحديثات النماذج لا تستبدل ملفًا يعمل قبل اكتمال التنزيل.
