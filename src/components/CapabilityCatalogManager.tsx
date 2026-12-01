import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Search, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { listCapabilityCatalogs, createIsolatedCapabilityDraft, type CatalogRow } from "@/lib/capability-catalog.functions";

type Kind = "commands" | "skills" | "paths";
type Status = "all" | "implemented" | "cataloged" | "planned";
const labels = { commands: "الأوامر", skills: "المهارات", paths: "المسارات" };
const statusLabels = { implemented: "منفّذ", cataloged: "مسرود فقط", planned: "مخطط" };

export function CapabilityCatalogManager() {
  const listFn = useServerFn(listCapabilityCatalogs);
  const draftFn = useServerFn(createIsolatedCapabilityDraft);
  const [data, setData] = useState<{ commands: CatalogRow[]; skills: CatalogRow[]; paths: CatalogRow[]; executable: any[] }>({ commands: [], skills: [], paths: [], executable: [] });
  const [kind, setKind] = useState<Kind>("commands");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status>("all");
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState({ id: "", description: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setData(await listFn() as typeof data); setNotice(""); }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  }, [listFn]);
  useEffect(() => { void load(); }, [load]);

  const rows = useMemo(() => data[kind].filter((row) => {
    const matchesText = `${row.slug} ${row.name} ${row.description} ${row.domain}`.toLowerCase().includes(query.toLowerCase());
    return matchesText && (status === "all" || row.status === status);
  }), [data, kind, query, status]);

  const createDraft = async () => {
    setBusy(true);
    try {
      await draftFn({ data: { ...draft, kind: "tool" } });
      setDraft({ id: "", description: "" });
      setNotice("حُفظت مسودة معزولة. لم تُفعّل ولم تُنفذ أي شيفرة.");
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };

  return (
    <section className="space-y-4 rounded-xl border bg-card p-4">
      <header><h2 className="flex items-center gap-2 text-xl font-bold"><Wrench className="size-5 text-primary" />سجل القدرات والكتالوجات</h2><p className="mt-1 text-sm text-muted-foreground">«منفّذ» يعني وجود handler واختبارات تعاقدية في السجل المركزي. حالة قاعدة البيانات وحدها لا ترفع أي عنصر إلى منفّذ.</p></header>
      <div className="grid gap-2 sm:grid-cols-4">
        <div className="rounded-lg bg-muted p-3 text-sm"><b>{data.executable.length}</b> قدرة قابلة للاكتشاف</div>
        <div className="rounded-lg bg-muted p-3 text-sm"><b>{data.commands.length}</b> أمر مسرود</div>
        <div className="rounded-lg bg-muted p-3 text-sm"><b>{data.skills.length}</b> مهارة مسرودة</div>
        <div className="rounded-lg bg-muted p-3 text-sm"><b>{data.paths.length}</b> مسار مسرود</div>
      </div>
      {notice && <div role="status" className="rounded-lg border bg-muted p-3 text-sm">{notice}</div>}
      <details className="rounded-lg border p-3">
        <summary className="cursor-pointer font-semibold">إنشاء مسودة قدرة معزولة</summary>
        <div className="mt-3 grid gap-2"><Input aria-label="معرف المسودة" dir="ltr" placeholder="example.new_tool" value={draft.id} onChange={(event) => setDraft({ ...draft, id: event.target.value })} /><Textarea aria-label="وصف المسودة" placeholder="وصف السلوك المطلوب وحدوده" value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /><Button disabled={busy || !draft.id || draft.description.length < 5} onClick={() => void createDraft()}>حفظ كمسودة غير قابلة للتنفيذ</Button></div>
      </details>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(labels) as Kind[]).map((item) => <Button key={item} variant={kind === item ? "default" : "outline"} onClick={() => setKind(item)}>{labels[item]}</Button>)}
        <label className="relative min-w-52 flex-1"><Search className="absolute right-3 top-2.5 size-4 text-muted-foreground" /><Input aria-label="بحث في الكتالوج" className="pr-9" placeholder="بحث بالاسم أو المجال" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <select aria-label="تصفية بالحالة" className="rounded-md border bg-background px-3 text-sm" value={status} onChange={(event) => setStatus(event.target.value as Status)}><option value="all">كل الحالات</option><option value="implemented">منفّذ</option><option value="cataloged">مسرود فقط</option><option value="planned">مخطط</option></select>
      </div>
      <div className="space-y-2">
        {rows.slice(0, 100).map((row) => <article key={row.id} className="rounded-lg border p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><b dir="ltr">{row.slug}</b><span className="mr-2 text-sm text-muted-foreground">{row.name}</span></div><span className={`rounded-full px-2 py-1 text-xs ${row.status === "implemented" ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"}`}>{statusLabels[row.status]}</span></div><p className="mt-2 text-sm text-muted-foreground">{row.description}</p><div className="mt-2 text-xs">المجال: {row.domain} · التنفيذ: {row.execution_mode}{row.stored_status !== row.status && <span className="mr-2 text-destructive">الحالة المخزنة «{row.stored_status}» غير معتمدة كدليل تنفيذ</span>}</div></article>)}
        {!rows.length && <p className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">لا توجد نتائج مطابقة.</p>}
        {rows.length > 100 && <p className="text-xs text-muted-foreground">تظهر أول 100 نتيجة؛ حسّن البحث أو التصفية.</p>}
      </div>
      <details className="rounded-lg border p-3"><summary className="cursor-pointer font-semibold">الأدوات التنفيذية ومخططاتها ({data.executable.length})</summary><div className="mt-3 space-y-2">{data.executable.map((tool) => <div key={tool.id} className="rounded bg-muted p-3 text-sm"><b dir="ltr">{tool.id}</b> · v{tool.version} · {tool.risk}<p className="mt-1 text-muted-foreground">{tool.description}</p><code dir="ltr" className="mt-2 block overflow-auto text-xs">{JSON.stringify(tool.inputSchema)}</code></div>)}</div></details>
    </section>
  );
}
