import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Bot, ChevronDown, Copy, Globe2, Loader2, Menu, MessageSquare, MessageSquarePlus, Plus, RotateCcw, Send, Settings2, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/runtime-client";
import { useAuth } from "@/hooks/useAuth";
import { askAssistant } from "@/lib/chat.functions";

export const Route = createFileRoute("/agentra")({
  component: AgentraPage,
  ssr: false,
  head: () => ({
    meta: [
      { title: "Agentra — مساحة عمل الذكاء الاصطناعي" },
      { name: "description", content: "واجهة Agentra المدمجة داخل AbanoupAi مع حفظ المحادثات في Supabase." },
    ],
  }),
});

type Conversation = { id: string; title: string; updated_at: string };
type Message = { id: string; role: "user" | "assistant" | "system"; content: string; created_at: string };

const suggestions = ["حلّل فكرة منتج وحوّلها لخطة", "اكتب لي مسودة واضحة من الصفر", "لخّص هذا الموضوع في نقاط عملية"];

function AgentraPage() {
  const { user, ready } = useAuth();
  const navigate = useNavigate();
  const ask = useServerFn(askAssistant);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingData, setLoadingData] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query ? conversations.filter((item) => item.title.toLowerCase().includes(query)) : conversations;
  }, [conversations, search]);

  useEffect(() => {
    if (ready && !user) void navigate({ to: "/auth" });
  }, [navigate, ready, user]);

  const refreshConversations = async (userId: string) => {
    const { data, error } = await (supabase as any).from("conversations").select("id,title,updated_at").eq("user_id", userId).order("updated_at", { ascending: false }).limit(40);
    if (error) throw error;
    setConversations((data ?? []) as Conversation[]);
    return (data ?? []) as Conversation[];
  };

  const loadMessages = async (id: string) => {
    const { data, error } = await (supabase as any).from("messages").select("id,role,content,created_at").eq("conversation_id", id).order("created_at", { ascending: true });
    if (error) throw error;
    setMessages((data ?? []) as Message[]);
  };

  useEffect(() => {
    if (!user) return;
    setLoadingData(true);
    void refreshConversations(user.id)
      .then((items) => items[0] && setActiveId(items[0].id))
      .catch((error) => toast.error(error instanceof Error ? error.message : "تعذر تحميل المحادثات"))
      .finally(() => setLoadingData(false));
  }, [user]);

  useEffect(() => {
    if (activeId) void loadMessages(activeId).catch(() => toast.error("تعذر تحميل الرسائل"));
  }, [activeId]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, loading]);

  const createConversation = async () => {
    if (!user) return;
    const branchId = crypto.randomUUID();
    const conversationId = crypto.randomUUID();
    const db = supabase as any;
    const { error: branchError } = await db.from("memory_branches").insert({ id: branchId, user_id: user.id, name: "فرع Agentra", root_context: "" });
    if (branchError) throw branchError;
    const { data, error } = await db.from("conversations").insert({ id: conversationId, title: "محادثة جديدة", user_id: user.id, branch_id: branchId }).select("id,title,updated_at").single();
    if (error || !data) throw error ?? new Error("تعذر إنشاء المحادثة");
    await db.from("memory_branches").update({ conversation_id: conversationId }).eq("id", branchId).eq("user_id", user.id);
    setConversations((current) => [data as Conversation, ...current]);
    setActiveId(conversationId);
    setMessages([]);
    setDrawerOpen(false);
  };

  const send = async (prompt = input) => {
    const text = prompt.trim();
    if (!text || !activeId || !user || loading) return;
    setInput("");
    setLoading(true);
    const localUser: Message = { id: crypto.randomUUID(), role: "user", content: text, created_at: new Date().toISOString() };
    setMessages((current) => [...current, localUser]);
    const db = supabase as any;
    const { data: saved, error: saveError } = await db.from("messages").insert({ conversation_id: activeId, user_id: user.id, role: "user", content: text }).select("id,role,content,created_at").single();
    if (saveError) { toast.error("تعذر حفظ الرسالة"); setLoading(false); return; }
    if (saved) setMessages((current) => current.map((item) => item.id === localUser.id ? saved as Message : item));
    const history = [...messages, localUser].filter((item) => item.role !== "system").slice(-20).map((item) => ({ role: item.role as "user" | "assistant", content: item.content }));
    try {
      const reply = await ask({ data: { system: "أنت Agentra داخل AbanoupAi. أجب بلغة المستخدم نفسها بوضوح وعمق عملي، واستخدم Markdown عند الحاجة.", model: "google/gemini-3.8-flash", fallbacks: [], messages: history, attachments: [], memories: [] } });
      if (reply.crisis) throw new Error("أحتاج أوقف هنا وأتأكد من سلامتك أولًا. تواصل مع شخص تثق به الآن.");
      const answer = reply.text?.trim() || "لم يصل رد نصي من النموذج.";
      const { data: savedReply, error: replyError } = await db.from("messages").insert({ conversation_id: activeId, user_id: user.id, role: "assistant", content: answer }).select("id,role,content,created_at").single();
      if (replyError) throw replyError;
      setMessages((current) => [...current, (savedReply as Message) ?? { id: crypto.randomUUID(), role: "assistant", content: answer, created_at: new Date().toISOString() }]);
      if (messages.length === 0) {
        const title = text.slice(0, 48);
        await db.from("conversations").update({ title, updated_at: new Date().toISOString() }).eq("id", activeId).eq("user_id", user.id);
        setConversations((current) => current.map((item) => item.id === activeId ? { ...item, title } : item));
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر الحصول على رد");
    } finally {
      setLoading(false);
      endRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); }
  };

  if (!ready || !user) return <main className="grid min-h-screen place-items-center bg-[#f7f7fb] text-[#635bff]"><Loader2 className="size-6 animate-spin" /></main>;
  const active = conversations.find((item) => item.id === activeId);

  return (
    <main dir="rtl" className="flex min-h-screen bg-[#f7f7fb] text-[#262737]">
      {drawerOpen && <button className="fixed inset-0 z-20 bg-black/30 lg:hidden" aria-label="إغلاق القائمة" onClick={() => setDrawerOpen(false)} />}
      <aside className={`${drawerOpen ? "translate-x-0" : "translate-x-full lg:translate-x-0"} fixed right-0 top-0 z-30 flex h-screen w-[286px] flex-col bg-[#131421] p-4 text-white shadow-2xl transition-transform lg:relative lg:z-0 lg:shadow-none`}>
        <div className="flex items-center gap-3 px-2 py-2"><div className="grid size-9 place-items-center rounded-xl bg-[#635bff] shadow-lg shadow-indigo-900/30"><Sparkles className="size-5" /></div><div><p className="font-bold tracking-tight">agentra</p><p className="text-[10px] text-[#85869b]">مساحة عمل AbanoupAi</p></div><button className="mr-auto rounded-lg p-2 text-[#9999aa] hover:bg-white/10 lg:hidden" onClick={() => setDrawerOpen(false)}><X className="size-4" /></button></div>
        <button onClick={() => void createConversation()} className="mt-7 flex items-center gap-2 rounded-xl border border-white/10 bg-white/[.07] px-3 py-3 text-sm font-semibold hover:bg-white/[.12]"><MessageSquarePlus className="size-4" /> محادثة جديدة <span className="mr-auto text-[10px] text-[#8c8d9e]">⌘ K</span></button>
        <label className="mt-5 flex items-center gap-2 rounded-lg border border-white/10 bg-white/[.04] px-3 py-2 text-xs text-[#85869b]"><span>⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ابحث في محادثاتك" className="min-w-0 flex-1 bg-transparent text-white outline-none placeholder:text-[#77788c]" /></label>
        <p className="mt-6 px-2 text-[10px] font-bold uppercase tracking-[.16em] text-[#77788d]">الأخيرة <span className="mr-1 tracking-normal">{filtered.length}</span></p>
        <div className="mt-2 flex-1 space-y-1 overflow-y-auto">{loadingData && <Loader2 className="mx-auto mt-5 size-4 animate-spin text-[#8884ff]" />}{filtered.map((item) => <button key={item.id} onClick={() => { setActiveId(item.id); setDrawerOpen(false); }} className={`flex w-full items-center gap-2 rounded-lg px-3 py-3 text-right text-xs ${activeId === item.id ? "bg-white/[.09] text-white" : "text-[#aeafbf] hover:bg-white/[.06]"}`}><MessageSquare className="size-4 shrink-0" /><span className="truncate">{item.title}</span>{activeId === item.id && <span className="mr-auto size-1.5 rounded-full bg-[#938aff]" />}</button>)}</div>
        <div className="border-t border-white/10 pt-4 text-xs text-[#a6a6b6]"><div className="flex items-center gap-2"><span className="size-1.5 rounded-full bg-emerald-400" /> Supabase متصل <span className="mr-auto text-[10px] text-[#67687b]">RLS</span></div><div className="mt-3 flex items-center gap-2"><span className="grid size-7 place-items-center rounded-lg bg-[#dedbff] text-[#4e48aa] font-bold">{user.email?.slice(0, 1).toUpperCase() ?? "A"}</span><span className="truncate">{user.email}</span><Settings2 className="mr-auto size-4 text-[#77788c]" /></div></div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[68px] items-center justify-between border-b border-[#e9e8f0] bg-white/50 px-4 backdrop-blur md:px-8"><div className="flex items-center gap-3"><button className="rounded-lg p-2 text-[#68697b] hover:bg-[#eeedf5] lg:hidden" onClick={() => setDrawerOpen(true)}><Menu className="size-5" /></button><div className="hidden text-xs text-[#9b9aaa] sm:block">Workspace <ChevronDown className="mx-1 inline size-3" /></div><strong className="max-w-[200px] truncate text-xs text-[#303144]">{active?.title ?? "Agentra"}</strong></div><div className="flex items-center gap-2"><div className="hidden items-center gap-2 rounded-lg border border-[#e6e5ee] bg-white px-3 py-2 text-[10px] text-[#606174] sm:flex"><span className="size-1.5 rounded-full bg-[#786eff] shadow-[0_0_0_3px_#efeeff]" /> Agentra Core <ChevronDown className="size-3" /></div><button className="rounded-lg p-2 text-[#858698] hover:bg-[#eeedf5]"><Globe2 className="size-4" /></button><button className="rounded-lg p-2 text-[#858698] hover:bg-[#eeedf5]"><Settings2 className="size-4" /></button></div></header>
        <div className="flex-1 overflow-y-auto">{messages.length === 0 && !loading ? <div className="mx-auto flex min-h-full w-[min(780px,calc(100%-30px))] flex-col items-center justify-center py-10 text-center"><div className="text-[9px] font-bold uppercase tracking-[.18em] text-[#a09fb0]">مساحة هادئة لأفكار كبيرة</div><div className="mt-8 grid size-16 place-items-center rounded-[22px] border border-[#dddbff] bg-[#efefff] text-[#635bff]"><Sparkles className="size-7" /></div><h1 className="mt-5 text-3xl font-bold tracking-tight text-[#262737] md:text-4xl">كيف أقدر أساعدك اليوم؟</h1><p className="mt-3 max-w-md text-sm leading-7 text-[#88899b]">اكتب فكرة، سؤالًا، أو مهمة. Agentra متصل الآن بمحرك AbanoupAi وذاكرة Supabase.</p><div className="mt-9 grid w-full gap-3 md:grid-cols-3">{suggestions.map((item) => <button key={item} onClick={() => void send(item)} className="rounded-xl border border-[#e7e6ef] bg-white p-4 text-right text-xs font-semibold text-[#363646] transition hover:-translate-y-0.5 hover:border-[#bbb7ff]">{item}<span className="mt-2 block text-[10px] font-normal text-[#9898a8]">ابدأ من هنا</span></button>)}</div></div> : <div className="mx-auto w-[min(820px,calc(100%-30px))] space-y-6 py-8 md:py-10">{messages.map((message) => <div key={message.id} className={`flex gap-3 ${message.role === "user" ? "flex-row-reverse" : ""}`}><div className={`grid size-8 shrink-0 place-items-center rounded-lg text-xs font-bold ${message.role === "user" ? "bg-[#e6e3ff] text-[#504aaf]" : "bg-[#635bff] text-white"}`}>{message.role === "user" ? "A" : <Sparkles className="size-4" />}</div><div className={`max-w-[calc(100%-46px)] ${message.role === "user" ? "text-left" : ""}`}><p className="mb-1 text-[11px] font-semibold text-[#38394a]">{message.role === "user" ? "أنت" : "Agentra"}</p><div className={`whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-7 ${message.role === "user" ? "rounded-tr-sm bg-[#ebeaff] text-[#38346d]" : "rounded-tl-sm border border-[#e9e8f0] bg-white text-[#3e3f50]"}`}>{message.content}</div>{message.role === "assistant" && <div className="mt-1 flex gap-1"><button className="flex items-center gap-1 rounded px-2 py-1 text-[10px] text-[#a1a0b0] hover:bg-[#f0efff] hover:text-[#635bff]" onClick={() => void navigator.clipboard.writeText(message.content)}><Copy className="size-3" /> نسخ</button><button className="flex items-center gap-1 rounded px-2 py-1 text-[10px] text-[#a1a0b0] hover:bg-[#f0efff] hover:text-[#635bff]" onClick={() => { const lastUser = [...messages].reverse().find((item) => item.role === "user"); setInput(lastUser?.content ?? ""); }}><RotateCcw className="size-3" /> إعادة</button></div>}</div></div>)}{loading && <div className="flex items-center gap-2 text-xs text-[#9291a2]"> <Bot className="size-4 text-[#635bff]" /> Agentra بيفكر... <Loader2 className="size-3 animate-spin" /></div>}<div ref={endRef} /></div>}</div>
        <div className="mx-auto w-[min(820px,calc(100%-30px))] pb-5"><div className="rounded-2xl border border-[#dedde8] bg-white p-3 shadow-xl shadow-[#1f1e480d] focus-within:border-[#b3afff]"><textarea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={onKeyDown} rows={1} disabled={!activeId || loading} placeholder="اكتب رسالتك هنا..." className="max-h-36 min-h-8 w-full resize-none bg-transparent px-1 py-1 text-sm leading-7 outline-none placeholder:text-[#a5a4b2]" /><div className="mt-2 flex items-center justify-between"><div className="flex items-center gap-2 text-[10px] text-[#aaa9b7]"><button className="grid size-7 place-items-center rounded-lg border border-[#e3e2eb] text-[#828190] hover:text-[#635bff]"><Plus className="size-4" /></button> Enter للإرسال · Shift + Enter لسطر جديد</div><button onClick={() => void send()} disabled={!input.trim() || loading || !activeId} className="grid size-9 place-items-center rounded-xl bg-[#635bff] text-white shadow-lg shadow-indigo-500/20 hover:bg-[#554de5] disabled:opacity-40"><Send className="size-4" /></button></div></div><p className="mt-2 text-center text-[9px] text-[#b1b0be">Agentra قد يخطئ. راجع المعلومات المهمة.</p></div>
      </section>
    </main>
  );
}
