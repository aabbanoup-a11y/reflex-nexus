import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useState } from "react";
import { CalendarClock, Pencil, Pause, Play, Plus, Trash2, PlayCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { UnifiedWorkspaceNav } from "@/components/UnifiedWorkspaceNav";
import {
  createScheduledJob,
  deleteScheduledJob,
  listScheduledJobs,
  toggleScheduledJob,
  updateScheduledJob,
  runScheduledJobNow,
} from "@/lib/scheduler.functions";

export const Route = createFileRoute("/scheduled")({
  head: () => ({
    meta: [
      { title: "المهام المجدولة | AbanoubAI" },
      { name: "description", content: "إنشاء مهامك المجدولة وتعديلها وإيقافها واستئنافها وحذفها ضمن حسابك." },
      { property: "og:title", content: "المهام المجدولة | AbanoubAI" },
      { property: "og:description", content: "إدارة المهام المجدولة الخاصة بحسابك." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ScheduledPage,
});

type Job = {
  id: string;
  user_id: string;
  name: string;
  instruction: string;
  cron: string;
  timezone: string;
  enabled: boolean;
  next_run_at: string | null;
  last_run_at: string | null;
  last_status: string | null;
  created_at: string;
  updated_at: string;
};
const emptyForm = { name: "", instruction: "", cron: "0 9 * * *", timezone: "Africa/Cairo", enabled: true };
const quickTemplates = [
  { name: "مراجعة أهداف اليوم", instruction: "راجع أهدافي ومهامي المفتوحة، ورتب أولويات اليوم واقترح أول خطوة عملية.", cron: "0 7 * * 0-4" },
  { name: "مراجعة أسبوعية", instruction: "لخّص إنجازاتي والمهام المتأخرة، وحدد أهم ثلاث أولويات للأسبوع القادم.", cron: "0 18 * * 4" },
  { name: "تدريب الإنجليزية", instruction: "جهّز جلسة إنجليزية قصيرة: مفردات للمراجعة، سؤال محادثة، وتمرين كتابة.", cron: "0 16 * * *" },
];

function ScheduledPage() {
  const listFn = useServerFn(listScheduledJobs);
  const createFn = useServerFn(createScheduledJob);
  const updateFn = useServerFn(updateScheduledJob);
  const toggleFn = useServerFn(toggleScheduledJob);
  const deleteFn = useServerFn(deleteScheduledJob);
  const runNowFn = useServerFn(runScheduledJobNow);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [runOutput, setRunOutput] = useState<{ id: string; result: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setJobs(await listFn() as Job[]);
      setNotice("");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }, [listFn]);
  useEffect(() => { void load(); }, [load]);

  const useTemplate = (template: typeof quickTemplates[number]) => { setEditing(null); setForm({ ...template, timezone: "Africa/Cairo", enabled: true }); window.scrollTo({ top: 0, behavior: "smooth" }); };

  const submit = async () => {
    setBusy(true);
    setNotice("");
    try {
      if (editing) await updateFn({ data: { ...form, id: editing } });
      else await createFn({ data: form });
      setForm(emptyForm);
      setEditing(null);
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (job: Job) => {
    setBusy(true);
    try {
      await toggleFn({ data: { id: job.id, enabled: !job.enabled, cron: job.cron, timezone: job.timezone } });
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally { setBusy(false); }
  };

  const runNow = async (job: Job) => {
    setBusy(true); setNotice(""); setRunOutput(null);
    try { const result = await runNowFn({ data: { id: job.id } }); setRunOutput({ id: job.id, result: result.result }); await load(); }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };

  const remove = async (job: Job) => {
    if (!window.confirm(`حذف المهمة «${job.name}»؟`)) return;
    setBusy(true);
    try {
      await deleteFn({ data: { id: job.id } });
      await load();
    } catch (error) {
      setNotice(`لم يتم الحذف: ${error instanceof Error ? error.message : String(error)}`);
    } finally { setBusy(false); }
  };

  return (
    <main dir="rtl" className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-6xl space-y-6 p-4 md:p-8">
        <UnifiedWorkspaceNav />
        <header className="space-y-2">
          <h1 className="flex items-center gap-2 text-3xl font-bold"><CalendarClock className="size-7 text-primary" />المهام المجدولة</h1>
          <p className="text-sm text-muted-foreground">أنشئ مهام متكررة بتوقيت القاهرة، وتابع موعدها القادم وحالتها. ملاحظة: يمكن تشغيل المهمة يدويًا الآن؛ التشغيل التلقائي في الموعد يحتاج تفعيل عامل الخادم.</p>
        </header>
        {notice && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">{notice}{/unauthorized/i.test(notice) && <Link to="/login" className="mr-2 text-primary underline">تسجيل الدخول</Link>}</div>}
        <section className="rounded-xl border bg-card p-4 shadow-sm">
          <h2 className="mb-3 text-lg font-semibold">قوالب سريعة</h2>
          <div className="mb-5 flex flex-wrap gap-2">
            {quickTemplates.map((template) => <Button key={template.name} type="button" size="sm" variant="outline" onClick={() => useTemplate(template)}>{template.name}</Button>)}
          </div>
          <h2 className="mb-4 text-lg font-semibold">{editing ? "تعديل المهمة" : "مهمة جديدة"}</h2>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1 text-sm">الاسم<Input aria-label="اسم المهمة" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
            <label className="space-y-1 text-sm">المنطقة الزمنية<Input aria-label="المنطقة الزمنية" value={form.timezone} onChange={(event) => setForm({ ...form, timezone: event.target.value })} /></label>
            <label className="space-y-1 text-sm md:col-span-2">التعليمات<Textarea aria-label="تعليمات المهمة" value={form.instruction} onChange={(event) => setForm({ ...form, instruction: event.target.value })} /></label>
            <label className="space-y-1 text-sm">Cron (5 خانات)<Input dir="ltr" aria-label="صيغة كرون" value={form.cron} onChange={(event) => setForm({ ...form, cron: event.target.value })} /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} />مفعّلة</label>
          </div>
          <div className="mt-4 flex gap-2">
            <Button disabled={busy || !form.name.trim() || !form.instruction.trim()} onClick={() => void submit()}><Plus className="size-4" />{editing ? "حفظ التعديل" : "إنشاء المهمة"}</Button>
            {editing && <Button variant="outline" onClick={() => { setEditing(null); setForm(emptyForm); }}>إلغاء</Button>}
          </div>
        </section>
        <section aria-label="قائمة المهام" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">مهامك ({jobs.length})</h2><Button size="sm" variant="ghost" onClick={() => void load()} disabled={busy}>تحديث القائمة</Button></div>
          {!jobs.length && !notice && <div className="rounded-lg border border-dashed p-6 text-center"><p className="font-medium">لا توجد مهام محفوظة حتى الآن.</p><p className="mt-1 text-sm text-muted-foreground">اختر قالبًا بالأعلى أو أنشئ مهمة مخصصة. ويمكنك تشغيلها يدويًا بعد حفظها.</p></div>}
          {jobs.map((job) => (
            <article key={job.id} className="rounded-xl border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><h3 className="font-semibold">{job.name}</h3><p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{job.instruction}</p></div>
                <span className={`rounded-full px-2 py-1 text-xs ${job.enabled ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"}`}>{job.enabled ? "مفعّلة" : "متوقفة"}</span>
              </div>
              <dl className="mt-3 grid gap-2 text-xs text-muted-foreground sm:grid-cols-3">
                <div><dt>الجدولة</dt><dd dir="ltr">{job.cron} — {job.timezone}</dd></div>
                <div><dt>التشغيل التالي</dt><dd>{job.next_run_at ? new Date(job.next_run_at).toLocaleString("ar-EG") : "غير محدد"}</dd></div>
                <div><dt>آخر نتيجة</dt><dd>{job.last_status || "لم تُنفذ بعد"}</dd></div>
              </dl>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => { setEditing(job.id); setForm({ name: job.name, instruction: job.instruction, cron: job.cron, timezone: job.timezone, enabled: job.enabled }); }}><Pencil className="size-4" />تعديل</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void runNow(job)}><PlayCircle className="size-4" />تشغيل الآن</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void toggle(job)}>{job.enabled ? <Pause className="size-4" /> : <Play className="size-4" />}{job.enabled ? "إيقاف" : "استئناف"}</Button>
                <Button size="sm" variant="destructive" disabled={busy} onClick={() => void remove(job)}><Trash2 className="size-4" />حذف</Button>
              </div>
            </article>
          ))}
        </section>
      </div>
    </main>
  );
}
