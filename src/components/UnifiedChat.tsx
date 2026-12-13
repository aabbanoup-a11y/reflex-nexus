import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertCircle, FileText, Loader2, Paperclip, Send, Settings2, WifiOff, X } from "lucide-react";
import { z } from "zod";
import { CHAT_BUCKET, MAX_CHAT_ATTACHMENTS, MAX_CHAT_BYTES, supportedChatMime } from "@/core/chat-policy";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { useAuth } from "@/hooks/useAuth";
import { ensureAppUser } from "@/lib/guest-session";
import { supabase } from "@/integrations/supabase/runtime-client";
import { getUnifiedHistory } from "@/lib/unified-chat.functions";
import { getMemoryState, setMemorySettings } from "@/lib/memory.functions";

type Attachment = { path: string; mime: string; name: string; size: number };
type Entry = { id: string; who: string; content: string; is_error: boolean; created_at: string; tools?: unknown };
const entriesSchema = z.array(z.object({ id: z.string(), who: z.string(), content: z.string(), is_error: z.boolean(), created_at: z.string() }));
const streamEvent = z.object({ type: z.enum(["progress", "result", "error"]), stage: z.string().optional(), text: z.string().optional(), errors: z.array(z.string()).optional(), expertCount: z.number().optional() });
const LOCAL_MODELS = ["local/Llama-3.2-1B-Instruct-q4f16_1-MLC", "local/Qwen2.5-0.5B-Instruct-q4f16_1-MLC"];

export function UnifiedChat() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const historyFn = useServerFn(getUnifiedHistory);
  const memoryFn = useServerFn(getMemoryState);
  const setMemory = useServerFn(setMemorySettings);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [settings, setSettings] = useState(false);
  const [memoryEnabled, setMemoryEnabled] = useState(false);
  const [runtime, setRuntime] = useState("auto");
  const [online, setOnline] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [pending, setPending] = useState<Attachment[]>([]);
  const [localEntries, setLocalEntries] = useState<Entry[]>([]);
  const [optimistic, setOptimistic] = useState<Entry[]>([]);
  const bottom = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const history = useQuery<Entry[]>({ queryKey: ["unified-chat", user?.id], enabled: Boolean(user && online), queryFn: async () => (await historyFn()) as Entry[], retry: false });
  const entries: Entry[] = [...(online && user ? history.data ?? [] : localEntries), ...optimistic].filter((entry, index, all) => all.findIndex((other) => other.id === entry.id) === index);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine); update();
    window.addEventListener("online", update); window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  useEffect(() => {
    setOptimistic([]);
    setNotice("");
    setLocalEntries([]);
    const storageKey = `abanoubai-chat:${user?.id ?? "local"}`;
    try { setLocalEntries(entriesSchema.parse(JSON.parse(localStorage.getItem(storageKey) ?? "[]"))); } catch { /* no valid local cache */ }
    if (!user) { queryClient.removeQueries({ queryKey: ["unified-chat"] }); return; }
    const channel = supabase.channel(`unified-chat:${user.id}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "network_messages", filter: `user_id=eq.${user.id}` }, () => void queryClient.invalidateQueries({ queryKey: ["unified-chat", user.id] })).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [user?.id, queryClient]);
  useEffect(() => {
    if (user && history.data) {
      setLocalEntries(history.data);
      try { localStorage.setItem(`abanoubai-chat:${user.id}`, JSON.stringify(history.data.map(({ tools: _tools, ...row }) => row))); } catch { /* storage unavailable */ }
    }
  }, [history.data, user?.id]);
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [entries.length, busy]);

  const push = (who: string, content: string, is_error = false): Entry => {
    const entry = { id: crypto.randomUUID(), who, content, is_error, created_at: new Date().toISOString() };
    setOptimistic((current) => [...current, entry]); return entry;
  };

  async function uploadFiles(files: FileList | null) {
    if (!files?.length) return;
    const activeUser = user ?? await ensureAppUser().catch(() => null);
    if (!activeUser) { setNotice("تعذر بدء جلسة آمنة لرفع المرفقات. أعد المحاولة بعد التأكد من اتصال الخدمة."); return; }
    const selectedFiles = Array.from(files);
    if (pending.length + selectedFiles.length > MAX_CHAT_ATTACHMENTS) { setNotice(`يمكن إرفاق ${MAX_CHAT_ATTACHMENTS} ملفات كحد أقصى في الرسالة الواحدة؛ أرسلها على دفعات.`); return; }
    const existingBytes = pending.reduce((sum, item) => sum + item.size, 0);
    const selectedBytes = selectedFiles.reduce((sum, file) => sum + file.size, 0);
    if (existingBytes + selectedBytes > MAX_CHAT_BYTES) { setNotice("إجمالي المرفقات يتجاوز حد التحليل البالغ 12 ميجابايت."); return; }
    setUploading(true); setNotice("");
    try {
      for (const file of selectedFiles) {
        const mime = file.type || "application/octet-stream";
        if (!supportedChatMime(mime)) { setNotice(`نوع الملف غير مدعوم: ${file.name}`); continue; }
        const ext = file.name.split(".").pop()?.replace(/[^a-zA-Z0-9]/g, "").slice(0, 10) || "bin";
        const path = `${activeUser.id}/${crypto.randomUUID()}.${ext}`;
        const { error } = await supabase.storage.from(CHAT_BUCKET).upload(path, file, { contentType: mime, upsert: false });
        if (error) throw new Error(`تعذر رفع ${file.name}: ${error.message}`);
        setPending((current) => [...current, { path, mime, name: file.name, size: file.size }]);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "تعذر رفع المرفق.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function send() {
    const message = input.trim() || (pending.length ? "حلّل المرفقات المرفقة واشرح محتواها." : "");
    if (!message || busy || uploading) return;
    const activeUser = user ?? (online ? await ensureAppUser().catch(() => null) : null);
    if (online && !activeUser) { setNotice("تعذر بدء جلسة الضيف الآمنة؛ لم أرسل الرسالة إلى نموذج محلي بدلًا من السحابي."); return; }
    const selected = [...pending];
    if (selected.length > MAX_CHAT_ATTACHMENTS || selected.reduce((sum, item) => sum + item.size, 0) > MAX_CHAT_BYTES) { setNotice(`حد المرفقات في الرسالة ${MAX_CHAT_ATTACHMENTS} ملفات وبإجمالي 12 ميجابايت حاليًا.`); return; }
    const attachments = selected.map(({ path, mime, name }) => ({ path, mime, name }));
    setPending([]);
    setInput(""); setNotice(""); setBusy("حفظ الرسالة وبدء التنسيق");
    const displayText = attachments.length ? `${message}\n\nالمرفقات: ${attachments.map((item) => item.name).join("، ")}` : message;
    const request = push("me", displayText);
    let localFallbackSucceeded = false;
    try {
      if (!activeUser || !online || runtime === "local") {
        if (attachments.length) throw new Error("تحليل المرفقات يحتاج اتصالًا سحابيًا حاليًا. احتفظت بالملفات المرفوعة ولم أرسلها إلى نموذج غير قادر على قراءتها.");
        const { runLocal } = await import("@/lib/local-llm");
        let answer = ""; let lastError = "";
        for (const model of LOCAL_MODELS) {
          try { answer = await runLocal(model, "أنت AbanoubAI المحلي. رد بالعربية. لا توجد خدمات خادمية أو أدوات هاتف أو GitHub دون الإنترنت. لا تدّع تنفيذها ولا تدّع تدريب الأوزان.", [...entries, request].map((row) => ({ who: row.who, text: row.content })), setBusy); break; }
          catch (error) { lastError = error instanceof Error ? error.message : "فشل التشغيل المحلي"; }
        }
        if (!answer) throw new Error(`${lastError}. النماذج المحلية في الويب تحتاج WebGPU وتنزيلًا أوليًا؛ لم تصل نتيجة محلية.`);
        const reply = push("AbanoubAI", answer);
        const cached = [...entries, request, reply].slice(-100);
        setLocalEntries(cached); localStorage.setItem(`abanoubai-chat:${user?.id ?? "local"}`, JSON.stringify(cached));
        setNotice("");
        return;
      }
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("انتهت جلسة الحساب؛ سجّل الدخول مجددًا.");
      const response = await fetch("/api/public/unified-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ id: request.id, message, attachments }),
      });
      if (!response.ok || !response.body) {
        const result = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(result.error || `تعذر الرد (${response.status})`);
      }
      if (!response.headers.get("content-type")?.includes("text/event-stream")) throw new Error("هذا الطلب مسجل بالفعل؛ حدّث المحادثة لاسترجاع نتيجته.");
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let terminal = false;
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n"); buffer = frames.pop() ?? "";
        for (const frame of frames) {
          const line = frame.split("\n").find((item) => item.startsWith("data: ")); if (!line) continue;
          const event = streamEvent.parse(JSON.parse(line.slice(6)));
          if (event.type === "progress") setBusy("جاري التحليل والمراجعة...");
          else if (event.type === "error") { terminal = true; throw new Error(event.text ?? "تعذر الرد"); }
          else { terminal = true; setNotice(event.errors?.length ? "اكتملت الإجابة مع ملاحظة: لم تكتمل بعض خطوات المراجعة." : ""); }
        }
      }
      if (!terminal) throw new Error("انقطع الاتصال قبل وصول النتيجة؛ لا يعاد تنفيذ الطلب تلقائيًا.");
    } catch (error) {
      const cloudError = error instanceof Error ? error.message : "تعذر إكمال الرد";
      if (activeUser && online && runtime === "auto" && attachments.length === 0) {
        try {
          const { runLocal } = await import("@/lib/local-llm");
          let answer = "";
          let modelUsed = "";
          for (const model of LOCAL_MODELS) {
            try {
              answer = await runLocal(model, "أنت AbanoubAI. رد بالعربية. أنت تعمل محليًا الآن؛ لا تدّع تنفيذ أي أداة أو عملية سحابية.", [...entries, request].map((row) => ({ who: row.who, text: row.content })), setBusy);
              modelUsed = model;
              break;
            } catch { /* try the second installed browser model */ }
          }
          if (answer) {
            const reply = push("AbanoubAI", answer);
            const cached = [...entries, request, reply].slice(-100);
            setLocalEntries(cached);
            localStorage.setItem(`abanoubai-chat:${activeUser.id}`, JSON.stringify(cached));
            setNotice(`تعذر النموذج السحابي؛ تم التحويل إلى ${modelUsed.includes("Qwen") ? "Qwen" : "Llama"} المحلي. لم تُنفذ أدوات سحابية.`);
            localFallbackSucceeded = true;
          } else {
            setNotice(`${cloudError} — لم يتوفر رد محلي بديل على هذا المتصفح.`);
          }
        } catch {
          setNotice(`${cloudError} — لا يتوفر تشغيل محلي على هذا الجهاز/المتصفح.`);
        }
      } else {
        setNotice(cloudError);
        if (!user) setInput(message);
      }
      if (selected.length) setPending((current) => [...selected, ...current]);
    } finally {
      setBusy(""); if (activeUser) await queryClient.invalidateQueries({ queryKey: ["unified-chat", activeUser.id] });
      if (online && !localFallbackSucceeded) setOptimistic([]);
    }
  }

  async function toggleSettings() {
    setSettings((value) => !value);
    if (user && online) try { const memory = await memoryFn(); setMemoryEnabled(memory.enabled && memory.consent); } catch { setNotice("تعذر قراءة إعداد الذاكرة."); }
  }

  return <main dir="rtl" className="mx-auto flex min-h-dvh max-w-5xl flex-col px-4 pb-4 pt-20 sm:px-6 lg:pt-6">
    <header className="flex items-center justify-between gap-3 border-b border-border pb-4">
      <div className="flex min-w-0 items-center gap-3"><img src="/abanoubai-mark.svg" alt="" className="size-10" /><div><h1 className="text-xl font-bold text-foreground">AbanoubAI</h1><p className="text-xs text-primary">المحادثة الموحدة</p></div></div>
      <div className="flex items-center gap-2">{!online && <WifiOff className="size-4 text-muted-foreground" aria-label="دون اتصال" />}<Button variant="ghost" size="icon" aria-label="إعدادات المحادثة" title="إعدادات المحادثة" onClick={() => void toggleSettings()}><Settings2 className="size-5" /></Button></div>
    </header>
    {settings && <section className="flex flex-wrap items-center gap-4 border-b border-border py-4">
      <Select value={runtime} onValueChange={setRuntime}><SelectTrigger className="w-48" aria-label="مصدر الرد"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="auto">تلقائي: سحابي عند الاتصال ومحلي عند الانقطاع</SelectItem><SelectItem value="local">النماذج المحلية فقط</SelectItem></SelectContent></Select>
      <label className="flex items-center gap-2 text-sm"><Checkbox checked={memoryEnabled} disabled={!user || !online} onCheckedChange={async (value) => { try { await setMemory({ data: { consent: value === true, enabled: value === true } }); setMemoryEnabled(value === true); } catch { setNotice("تعذر حفظ إعداد الذاكرة."); } }} />ذاكرة شخصية بموافقتي</label>
    </section>}
    <section aria-label="المحادثة" className="flex-1 space-y-6 py-8">
      {!entries.length && <div className="mx-auto py-16 text-center"><h2 className="text-2xl font-semibold text-foreground">أهلًا بك</h2><p className="mt-3 text-sm text-muted-foreground">ما الذي تريد إنجازه اليوم؟</p></div>}
      {history.isError && <p role="alert" className="text-sm text-destructive">تعذر تحميل رسائل حسابك؛ لم تُستخدم محادثة حساب آخر.</p>}
      {entries.map((entry) => <article key={entry.id} aria-label={entry.is_error ? "رسالة خطأ" : "رسالة"} className={entry.who === "me" ? "mr-auto max-w-[85%] rounded-lg border border-border bg-card p-4" : "max-w-full border-r-2 border-primary pr-4"}><p className={`whitespace-pre-wrap break-words text-sm leading-7 ${entry.is_error ? "text-destructive" : "text-foreground"}`}>{entry.content}</p></article>)}
      {busy && <div role="status" className="flex items-center gap-2 text-sm text-primary"><Loader2 className="size-4 animate-spin" />{busy}</div>}
      <div ref={bottom} />
    </section>
    {notice && <p role="status" className="mb-3 flex items-start gap-2 text-sm text-muted-foreground"><AlertCircle className="mt-0.5 size-4 shrink-0" />{notice}</p>}
    <>
      {pending.length > 0 && <div className="mb-2 flex flex-wrap gap-2">{pending.map((item) => <span key={item.path} className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs"><FileText className="size-3 text-primary" />{item.name}<button type="button" aria-label={`إزالة ${item.name}`} onClick={() => setPending((current) => current.filter((x) => x.path !== item.path))}><X className="size-3" /></button></span>)}</div>}
      <form className="sticky bottom-0 flex items-end gap-2 border-t border-border bg-background py-3" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <input ref={fileRef} type="file" multiple hidden accept="image/*,video/*,audio/*,application/pdf,text/plain" onChange={(event) => void uploadFiles(event.target.files)} />
        <Button type="button" variant="outline" size="icon" className="size-12 shrink-0" aria-label="إرفاق صور وفيديو وملفات" title="إرفاق ملفات" disabled={uploading || Boolean(busy)} onClick={() => fileRef.current?.click()}>{uploading ? <Loader2 className="size-5 animate-spin" /> : <Paperclip className="size-5" />}</Button>
        <Textarea aria-label="رسالتك إلى AbanoubAI" placeholder="اكتب رسالتك أو أرفق ملفات..." value={input} disabled={busy !== ""} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} className="max-h-40 min-h-14 flex-1 resize-none" />
        <Button type="submit" size="icon" className="size-12 shrink-0" disabled={(!input.trim() && !pending.length) || Boolean(busy) || uploading} aria-label="إرسال الرسالة" title="إرسال"><Send className="size-5" /></Button>
      </form>
    </>
  </main>;
}
