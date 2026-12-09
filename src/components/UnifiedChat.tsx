import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { AlertCircle, Loader2, Paperclip, Send, Settings2, WifiOff, X } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/runtime-client";
import { getUnifiedHistory } from "@/lib/unified-chat.functions";
import { getMemoryState, setMemorySettings } from "@/lib/memory.functions";

type Entry = { id: string; who: string; content: string; is_error: boolean; created_at: string; tools?: unknown };
type ChatAttachmentView = { name: string; mime: string };
function attachmentsFor(entry: Entry): ChatAttachmentView[] {
  if (!entry.tools || typeof entry.tools !== "object" || !("attachments" in entry.tools)) return [];
  const value = (entry.tools as { attachments?: unknown }).attachments;
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is ChatAttachmentView =>
    Boolean(item && typeof item === "object" && "name" in item && typeof item.name === "string" && "mime" in item && typeof item.mime === "string"),
  );
}
const entriesSchema = z.array(z.object({ id: z.string(), who: z.string(), content: z.string(), is_error: z.boolean(), created_at: z.string() }));
const streamEvent = z.object({ type: z.enum(["progress", "result", "error"]), stage: z.string().optional(), text: z.string().optional(), errors: z.array(z.string()).optional(), expertCount: z.number().optional() });
const LOCAL_MODELS = ["local/Llama-3.2-1B-Instruct-q4f16_1-MLC", "local/Qwen2.5-0.5B-Instruct-q4f16_1-MLC"];

async function runLocalModels(entries: Entry[], progress: (stage: string) => void): Promise<string> {
  const { runLocal } = await import("@/lib/local-llm");
  let lastError = "";
  for (const model of LOCAL_MODELS) {
    try {
      const answer = await runLocal(
        model,
        "أنت AbanoubAI المحلي. رد بالعربية. لا توجد خدمات خادمية أو أدوات هاتف أو GitHub دون الإنترنت. لا تدّع تنفيذها. استخدم سياق المحادثة فقط ولا تدّع تدريب الأوزان.",
        entries.map((row) => ({ who: row.who, text: row.content })),
        progress,
      );
      if (answer.trim()) return answer.trim();
    } catch (error) {
      lastError = error instanceof Error ? error.message : "فشل تشغيل النموذج المحلي";
    }
  }
  throw new Error(`${lastError || "لم يرجع أي نموذج محلي إجابة"}. النموذجان يحتاجان WebGPU وتنزيلًا أوليًا؛ لم تتوفر نتيجة محلية.`);
}

export function UnifiedChat() {
  const { user, ready, authError } = useAuth();
  const queryClient = useQueryClient();
  const historyFn = useServerFn(getUnifiedHistory);
  const memoryFn = useServerFn(getMemoryState);
  const setMemory = useServerFn(setMemorySettings);
  const [input, setInput] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [settings, setSettings] = useState(false);
  const [memoryEnabled, setMemoryEnabled] = useState(false);
  const [online, setOnline] = useState(true);
  const [localEntries, setLocalEntries] = useState<Entry[]>([]);
  const [optimistic, setOptimistic] = useState<Entry[]>([]);
  const bottom = useRef<HTMLDivElement>(null);
  const history = useQuery<Entry[]>({ queryKey: ["unified-chat", user?.id], enabled: Boolean(user && online), queryFn: async () => (await historyFn()) as Entry[], retry: false });
  const entries: Entry[] = [...(online ? history.data ?? [] : localEntries), ...optimistic].filter((entry, index, all) => all.findIndex((other) => other.id === entry.id) === index);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine); update();
    window.addEventListener("online", update); window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  useEffect(() => {
    setOptimistic([]); setNotice(""); setLocalEntries([]);
    if (!user) { queryClient.removeQueries({ queryKey: ["unified-chat"] }); return; }
    try { setLocalEntries(entriesSchema.parse(JSON.parse(localStorage.getItem(`abanoubai-chat:${user.id}`) ?? "[]"))); } catch { /* no valid owner cache */ }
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
  async function send() {
    const message = input.trim();
    if ((!message && files.length === 0) || busy || !user) return;
    if (!online && files.length) { setNotice("إرسال المرفقات يحتاج اتصالًا بالإنترنت."); return; }
    const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
    if (totalBytes > 12 * 1024 * 1024) { setNotice("إجمالي المرفقات يتجاوز 12 ميجابايت في الرسالة الواحدة."); return; }
    const pendingFiles = files;
    setFiles([]);
    setInput("");
    setNotice("");
    setBusy(pendingFiles.length ? "رفع المرفقات وحفظ الرسالة" : "حفظ الرسالة وبدء التنسيق");
    const displayMessage = [message, ...pendingFiles.map((file) => `📎 ${file.name}`)].filter(Boolean).join("\n");
    const request = push("me", displayMessage);
    let usedLocalFallback = false;
    try {
      if (!online) {
        const answer = await runLocalModels([...entries, request], setBusy);
        const reply = push("AbanoubAI", answer);
        const cached = [...entries, request, reply].slice(-100);
        setLocalEntries(cached);
        localStorage.setItem(`abanoubai-chat:${user.id}`, JSON.stringify(cached));
        setNotice("رد محلي؛ لم تُنفذ أدوات سحابية. الرسائل محفوظة على هذا الجهاز.");
        return;
      }
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("انتهت جلسة الحساب؛ سجّل الدخول مجددًا.");
      const uploaded: { path: string; mime: string; name: string }[] = [];
      for (const file of pendingFiles) {
        const extension = file.name.toLowerCase().split(".").pop() ?? "";
        const fallbackMime: Record<string, string> = { txt: "text/plain", md: "text/markdown", csv: "text/csv", json: "application/json" };
        const mime = file.type || fallbackMime[extension] || "application/octet-stream";
        const supported = (mime.startsWith("image/") && ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(mime))
          || ["text/plain", "text/markdown", "text/csv", "application/json"].includes(mime)
          || /\.(txt|md|csv|json)$/i.test(file.name);
        if (!supported) throw new Error(`نوع الملف ${file.name} غير مدعوم حاليًا. استخدم صورة أو TXT أو MD أو CSV أو JSON.`);
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100) || "attachment";
        const path = `u/${user.id}/${crypto.randomUUID()}-${safeName}`;
        const { error: uploadError } = await supabase.storage.from("artifacts").upload(path, file, { contentType: mime, upsert: false });
        if (uploadError) throw new Error(`تعذر رفع ${file.name}: ${uploadError.message}`);
        uploaded.push({ path, mime, name: file.name });
      }
      const response = await fetch("/api/public/unified-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ id: request.id, message: message || pendingFiles.map((file) => file.name).join(", "), attachments: uploaded }),
      });
      if (!response.ok || !response.body) {
        const result = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(result.error || `تعذر الرد (${response.status})`);
      }
      if (!response.headers.get("content-type")?.includes("text/event-stream")) throw new Error("هذا الطلب مسجل بالفعل؛ حدّث المحادثة لاسترجاع نتيجته.");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let terminal = false;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          const line = frame.split("\n").find((item) => item.startsWith("data: "));
          if (!line) continue;
          const event = streamEvent.parse(JSON.parse(line.slice(6)));
          if (event.type === "progress") setBusy(event.stage ?? "التنسيق");
          else if (event.type === "error") { terminal = true; throw new Error(event.text ?? "تعذر الرد"); }
          else {
            terminal = true;
            setNotice([event.expertCount ? `شارك ${event.expertCount} من الخبراء` : "رد المنسق", ...(event.errors ?? [])].join(" — "));
          }
        }
      }
      if (!terminal) throw new Error("انقطع الاتصال قبل وصول النتيجة؛ لا يعاد تنفيذ الطلب تلقائيًا.");
    } catch (error) {
      const cloudError = error instanceof Error ? error.message : "تعذر إكمال الرد السحابي";
      if (online && pendingFiles.length === 0) {
        try {
          setBusy("تعذر النموذج السحابي؛ أجرب النماذج المحلية");
          const answer = await runLocalModels([...entries, request], setBusy);
          const reply = push("AbanoubAI", answer);
          const cached = [...entries, request, reply].slice(-100);
          setLocalEntries(cached);
          localStorage.setItem(`abanoubai-chat:${user.id}`, JSON.stringify(cached));
          usedLocalFallback = true;
          setNotice("تعذر الاتصال بالنماذج السحابية؛ تم التحويل إلى نموذج محلي. لم تُنفذ أدوات سحابية.");
        } catch (localError) {
          const localMessage = localError instanceof Error ? localError.message : "تعذر تشغيل النماذج المحلية";
          setNotice(`السحابي: ${cloudError} — المحلي: ${localMessage}`);
        }
      } else {
        setNotice(cloudError);
        setFiles((current) => [...pendingFiles, ...current]);
      }
    } finally {
      setBusy("");
      await queryClient.invalidateQueries({ queryKey: ["unified-chat", user.id] });
      if (online && !usedLocalFallback) setOptimistic([]);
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
      <label className="flex items-center gap-2 text-sm"><Checkbox checked={memoryEnabled} disabled={!user || !online} onCheckedChange={async (value) => { try { await setMemory({ data: { consent: value === true, enabled: value === true } }); setMemoryEnabled(value === true); } catch { setNotice("تعذر حفظ إعداد الذاكرة."); } }} />ذاكرة شخصية بموافقتي</label>
    </section>}
    <section aria-label="المحادثة" className="flex-1 space-y-6 py-8">
      {!entries.length && <div className="mx-auto py-16 text-center"><h2 className="text-2xl font-semibold text-foreground">أهلًا بك</h2><p className="mt-3 text-sm text-muted-foreground">ما الذي تريد إنجازه اليوم؟</p></div>}
      {history.isError && <p role="alert" className="text-sm text-destructive">تعذر تحميل رسائل حسابك؛ لم تُستخدم محادثة حساب آخر.</p>}
      {entries.map((entry) => <article key={entry.id} className={entry.who === "me" ? "mr-auto max-w-[85%] rounded-lg border border-border bg-card p-4" : "max-w-full border-r-2 border-primary pr-4"}><p className="mb-2 text-xs font-semibold text-primary">{entry.who === "me" ? "أنت" : "AbanoubAI"}</p><p className={`whitespace-pre-wrap break-words text-sm leading-7 ${entry.is_error ? "text-destructive" : "text-foreground"}`}>{entry.content}</p>{attachmentsFor(entry).map((attachment, index) => <p key={`${entry.id}-attachment-${index}`} className="mt-2 text-xs text-muted-foreground">📎 {attachment.name}</p>)}</article>)}
      {busy && <div role="status" className="flex items-center gap-2 text-sm text-primary"><Loader2 className="size-4 animate-spin" />{busy}</div>}
      <div ref={bottom} />
    </section>
    {notice && <p role="status" className="mb-3 flex items-start gap-2 text-sm text-muted-foreground"><AlertCircle className="mt-0.5 size-4 shrink-0" />{notice}</p>}
    {authError && ready && !user && <p role="alert" className="border-t border-border py-3 text-sm text-destructive">تعذر بدء الاستخدام المباشر: {authError}. تحقق من تفعيل Anonymous Sign-ins في إعدادات Supabase.</p>}
    {files.length > 0 && <div className="mb-2 flex flex-wrap gap-2" aria-label="المرفقات المحددة">{files.map((file, index) => <span key={`${file.name}-${index}`} className="inline-flex max-w-full items-center gap-2 rounded-full border border-border px-3 py-1 text-xs"><Paperclip className="size-3 shrink-0" /><span className="max-w-48 truncate">{file.name}</span><button type="button" aria-label={`إزالة ${file.name}`} onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}><X className="size-3" /></button></span>)}</div>}
    <form className="sticky bottom-0 flex items-end gap-2 border-t border-border bg-background py-3" onSubmit={(event) => { event.preventDefault(); void send(); }}><input ref={fileInput} type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,.txt,.md,.csv,.json" className="sr-only" onChange={(event) => { const selected = Array.from(event.target.files ?? []); setFiles((current) => [...current, ...selected]); event.target.value = ""; }} /><Button type="button" variant="outline" size="icon" className="size-12 shrink-0" aria-label="إرفاق ملفات" title="إرفاق ملفات" disabled={!ready || Boolean(busy) || !user} onClick={() => fileInput.current?.click()}><Paperclip className="size-5" /></Button><Textarea aria-label="رسالتك إلى AbanoubAI" placeholder="اكتب رسالتك…" value={input} disabled={!ready || busy !== "" || !user} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} className="max-h-40 min-h-14 flex-1 resize-none" /><Button type="submit" size="icon" className="size-12 shrink-0" disabled={(!input.trim() && files.length === 0) || Boolean(busy) || !user} aria-label="إرسال الرسالة" title="إرسال"><Send className="size-5" /></Button></form>
  </main>;
}
