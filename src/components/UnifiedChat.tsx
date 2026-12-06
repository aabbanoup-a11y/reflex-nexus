import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { AlertCircle, CheckCircle2, Loader2, Send, Settings2, WifiOff } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/runtime-client";
import { getUnifiedHistory } from "@/lib/unified-chat.functions";
import { getMemoryState, setMemorySettings } from "@/lib/memory.functions";

type Entry = { id: string; who: string; content: string; is_error: boolean; created_at: string; tools?: unknown };
const entriesSchema = z.array(z.object({ id: z.string(), who: z.string(), content: z.string(), is_error: z.boolean(), created_at: z.string() }));
const streamEvent = z.object({ type: z.enum(["progress", "result", "error"]), stage: z.string().optional(), text: z.string().optional(), errors: z.array(z.string()).optional(), expertCount: z.number().optional() });
const LOCAL_MODELS = ["local/qwen3-0.6b", "local/qwen3-1.7b"];

export function UnifiedChat() {
  const { user, ready, authError } = useAuth();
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
  const [desktopAvailable, setDesktopAvailable] = useState(false);
  const [localEntries, setLocalEntries] = useState<Entry[]>([]);
  const [optimistic, setOptimistic] = useState<Entry[]>([]);
  const bottom = useRef<HTMLDivElement>(null);
  const history = useQuery<Entry[]>({ queryKey: ["unified-chat", user?.id], enabled: Boolean(user && online), queryFn: async () => (await historyFn()) as Entry[], retry: false });
  const entries: Entry[] = [...(online && runtime !== "local" && user ? history.data ?? [] : localEntries), ...optimistic].filter((entry, index, all) => all.findIndex((other) => other.id === entry.id) === index);
  useEffect(() => {
    setDesktopAvailable(Boolean(window.abanoubaiDesktop));
    const update = () => setOnline(navigator.onLine); update();
    window.addEventListener("online", update); window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  useEffect(() => {
    setOptimistic([]); setNotice(""); setLocalEntries([]);
    const storageId = user?.id ?? (desktopAvailable ? "desktop-local" : null);
    if (!storageId) { queryClient.removeQueries({ queryKey: ["unified-chat"] }); return; }
    try { setLocalEntries(entriesSchema.parse(JSON.parse(localStorage.getItem("abanoubai-chat:" + storageId) ?? "[]"))); } catch { /* no valid local cache */ }
    if (!user) return;
    const channel = supabase.channel("unified-chat:" + user.id).on("postgres_changes", { event: "INSERT", schema: "public", table: "network_messages", filter: "user_id=eq." + user.id }, () => void queryClient.invalidateQueries({ queryKey: ["unified-chat", user.id] })).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [user?.id, desktopAvailable, queryClient]);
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
    const localAllowed = desktopAvailable && (runtime === "local" || !online);
    if (!message || busy || (!user && !localAllowed)) return;
    setInput(""); setNotice(""); setBusy("حفظ الرسالة وبدء التنسيق");
    const request = push("me", message);
    try {
      if (!online || runtime === "local") {
        const { runLocal } = await import("@/lib/local-llm");
        const thread = [...entries, request].map((row) => ({ who: row.who, text: row.content }));
        const system = "أنت AbanoubAI المحلي. رد بالعربية. لا توجد خدمات خادمية أو أدوات هاتف أو GitHub دون الإنترنت. لا تدّع تنفيذها. استخدم سياق المحادثة فقط ولا تدّع تدريب أوزان النموذج.";
        let draft = "";
        let answer = "";
        let lastError = "";
        try {
          setBusy("النموذج المحلي الأول يحلل الطلب");
          draft = await runLocal(LOCAL_MODELS[0]!, system, thread, setBusy);
          setBusy("النموذج المحلي الثاني يراجع ويحسن الإجابة");
          answer = await runLocal(LOCAL_MODELS[1]!, system + " أنت المراجع الثاني. افحص الدقة والوضوح وأصلح الأخطاء دون إضافة معلومات غير مؤكدة.", [
            ...thread,
            { who: "AbanoubAI", text: draft },
            { who: "me", text: "راجع المسودة السابقة وحسنها، وأخرج الإجابة النهائية فقط." },
          ], setBusy);
        } catch (error) {
          lastError = error instanceof Error ? error.message : "فشل التشغيل المحلي";
          if (!draft) throw error;
          answer = draft;
        }
        if (!answer) throw new Error(lastError || "لم يرجع النموذجان إجابة.");
        const reply = push("AbanoubAI", answer);
        const cached = [...entries, request, reply].slice(-100);
        const storageId = user?.id ?? "desktop-local";
        setLocalEntries(cached);
        localStorage.setItem("abanoubai-chat:" + storageId, JSON.stringify(cached));
        setOptimistic([]);
        setNotice("رد محلي بمراجعة نموذجين؛ لم تُنفذ أدوات سحابية. المحادثة محفوظة محليًا على هذا الجهاز.");
        return;
      }
      if (!user) throw new Error("يلزم اتصال الإنترنت لبدء جلسة الضيف السحابية.");
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("انتهت جلسة الضيف؛ أعد الاتصال بالإنترنت.");
      const response = await fetch("/api/public/unified-chat", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` }, body: JSON.stringify({ id: request.id, message }) });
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
      setNotice(error instanceof Error ? error.message : "تعذر إكمال الرد");
    } finally {
      setBusy("");
      if (user) await queryClient.invalidateQueries({ queryKey: ["unified-chat", user.id] });
      setOptimistic([]);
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
      <Select value={runtime} onValueChange={setRuntime}><SelectTrigger className="w-48" aria-label="مصدر الرد"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="auto">سحابي / محلي دون اتصال</SelectItem><SelectItem value="local">النموذجان المحليان</SelectItem></SelectContent></Select>
      <label className="flex items-center gap-2 text-sm"><Checkbox checked={memoryEnabled} disabled={!user || !online} onCheckedChange={async (value) => { try { await setMemory({ data: { consent: value === true, enabled: value === true } }); setMemoryEnabled(value === true); } catch { setNotice("تعذر حفظ إعداد الذاكرة."); } }} />ذاكرة شخصية بموافقتي</label>
    </section>}
    <section aria-label="المحادثة" className="flex-1 space-y-6 py-8">
      {!entries.length && <div className="mx-auto py-16 text-center"><h2 className="text-2xl font-semibold text-foreground">أهلًا بك</h2><p className="mt-3 text-sm text-muted-foreground">ما الذي تريد إنجازه اليوم؟</p></div>}
      {history.isError && <p role="alert" className="text-sm text-destructive">تعذر تحميل رسائل حسابك؛ لم تُستخدم محادثة حساب آخر.</p>}
      {entries.map((entry) => <article key={entry.id} className={entry.who === "me" ? "mr-auto max-w-[85%] rounded-lg border border-border bg-card p-4" : "max-w-full border-r-2 border-primary pr-4"}><p className="mb-2 text-xs font-semibold text-primary">{entry.who === "me" ? "أنت" : "AbanoubAI"}</p><p className={`whitespace-pre-wrap break-words text-sm leading-7 ${entry.is_error ? "text-destructive" : "text-foreground"}`}>{entry.content}</p></article>)}
      {busy && <div role="status" className="flex items-center gap-2 text-sm text-primary"><Loader2 className="size-4 animate-spin" />{busy}</div>}
      <div ref={bottom} />
    </section>
    {notice && <p role="status" className="mb-3 flex items-start gap-2 text-sm text-muted-foreground"><AlertCircle className="mt-0.5 size-4 shrink-0" />{notice}</p>}
    {authError && ready && !user && !(desktopAvailable && (!online || runtime === "local")) && <p role="alert" className="border-t border-border py-3 text-sm text-destructive">تعذر بدء جلسة الضيف السحابية: {authError}. يمكنك استخدام النموذجين المحليين على تطبيق Windows.</p>}
    <form className="sticky bottom-0 flex items-end gap-2 border-t border-border bg-background py-3" onSubmit={(event) => { event.preventDefault(); void send(); }}><Textarea aria-label="رسالتك إلى AbanoubAI" placeholder="اكتب رسالتك…" value={input} disabled={!ready || busy !== "" || (!user && !(desktopAvailable && (!online || runtime === "local")))} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} className="max-h-40 min-h-14 flex-1 resize-none" /><Button type="submit" size="icon" className="size-12 shrink-0" disabled={!input.trim() || Boolean(busy) || !user} aria-label="إرسال الرسالة" title="إرسال"><Send className="size-5" /></Button></form>
  </main>;
}
