import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { FolderKanban, Plus, RefreshCw, CheckCircle2, Circle, Clock3 } from "lucide-react";
import { supabase } from "@/integrations/supabase/runtime-client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { UnifiedWorkspaceNav } from "@/components/UnifiedWorkspaceNav";

export const Route = createFileRoute("/projects")({
  component: ProjectsPage,
  head: () => ({ meta: [{ title: "المشروعات والمهام | AbanoubAI" }, { name: "description", content: "إدارة الأهداف ومهام التنفيذ المرتبطة بها." }] }),
});

type Goal = { id: string; title: string; description: string | null; priority: number; status: string; due_date: string | null; created_at: string };
type Task = { id: string; title: string; description: string | null; goal_id: string | null; status: string; priority: number; due_date: string | null; created_at: string };

const statusName: Record<string, string> = { TODO: "لم تبدأ", IN_PROGRESS: "قيد التنفيذ", BLOCKED: "متوقفة", REVIEW: "مراجعة", DONE: "مكتملة", CANCELLED: "ملغاة" };

function ProjectsPage() {
  const { user, ready } = useAuth();
  const [goals, setGoals] = useState<Goal[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDescription, setTaskDescription] = useState("");
  const [goalId, setGoalId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!user) return;
    setError("");
    const [g, t] = await Promise.all([
      (supabase as any).from("goals").select("id,title,description,priority,status,due_date,created_at").eq("owner_id", user.id).order("created_at", { ascending: false }).limit(100),
      (supabase as any).from("tasks").select("id,title,description,goal_id,status,priority,due_date,created_at").eq("owner_id", user.id).order("created_at", { ascending: false }).limit(200),
    ]);
    if (g.error || t.error) { setError(g.error?.message ?? t.error?.message ?? "تعذر تحميل البيانات"); return; }
    setGoals(g.data ?? []); setTasks(t.data ?? []);
  }, [user]);

  useEffect(() => { if (ready && user) void load(); }, [ready, user, load]);

  const addGoal = async () => {
    if (!user || !title.trim()) return;
    setBusy(true); setError("");
    const { error: e } = await (supabase as any).from("goals").insert({ title: title.trim(), description: description.trim() || null, owner_id: user.id, priority: 3, status: "TODO" });
    if (e) setError(e.message); else { setTitle(""); setDescription(""); await load(); }
    setBusy(false);
  };

  const addTask = async () => {
    if (!user || !taskTitle.trim()) return;
    setBusy(true); setError("");
    const { error: e } = await (supabase as any).from("tasks").insert({ title: taskTitle.trim(), description: taskDescription.trim() || null, goal_id: goalId || null, owner_id: user.id, priority: 3, status: "TODO" });
    if (e) setError(e.message); else { setTaskTitle(""); setTaskDescription(""); await load(); }
    setBusy(false);
  };

  const advanceTask = async (task: Task) => {
    if (!user) return;
    const next = task.status === "TODO" ? "IN_PROGRESS" : task.status === "IN_PROGRESS" ? "DONE" : "TODO";
    setBusy(true);
    const { error: e } = await (supabase as any).from("tasks").update({ status: next, updated_at: new Date().toISOString() }).eq("id", task.id).eq("owner_id", user.id);
    if (e) setError(e.message); else await load();
    setBusy(false);
  };

  return (
    <main dir="rtl" className="min-h-screen bg-background px-4 py-6 text-foreground md:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <UnifiedWorkspaceNav />
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div><h1 className="flex items-center gap-2 text-3xl font-bold"><FolderKanban className="size-7 text-primary" />المشروعات والمهام</h1><p className="mt-2 text-sm text-muted-foreground">الأهداف والمهام محفوظة في حسابك على Supabase، وليست بيانات تجريبية.</p></div>
          <Button variant="outline" onClick={() => void load()} disabled={busy}><RefreshCw className="size-4" />تحديث</Button>
        </header>
        {!user && ready && <section className="rounded-xl border p-5">سجّل الدخول لعرض بياناتك. <Link to="/auth" className="text-primary underline">تسجيل الدخول</Link></section>}
        {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">{error}</p>}
        <section className="grid gap-4 lg:grid-cols-2">
          <form className="space-y-3 rounded-xl border bg-card p-4" onSubmit={(e) => { e.preventDefault(); void addGoal(); }}>
            <h2 className="font-semibold">إنشاء هدف / مشروع</h2>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="اسم المشروع أو الهدف" maxLength={160} />
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="وصف مختصر والنتيجة المطلوبة" />
            <Button type="submit" disabled={busy || !title.trim()}><Plus className="size-4" />إضافة الهدف</Button>
          </form>
          <form className="space-y-3 rounded-xl border bg-card p-4" onSubmit={(e) => { e.preventDefault(); void addTask(); }}>
            <h2 className="font-semibold">إضافة مهمة</h2>
            <Input value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder="عنوان المهمة" maxLength={160} />
            <Textarea value={taskDescription} onChange={(e) => setTaskDescription(e.target.value)} placeholder="تفاصيل التنفيذ" />
            <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={goalId} onChange={(e) => setGoalId(e.target.value)}><option value="">بدون ربط بهدف</option>{goals.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}</select>
            <Button type="submit" disabled={busy || !taskTitle.trim()}><Plus className="size-4" />إضافة المهمة</Button>
          </form>
        </section>
        <section className="space-y-3">
          <div className="flex items-center justify-between"><h2 className="text-xl font-bold">أهدافك ({goals.length})</h2></div>
          {!goals.length && <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">لا توجد أهداف محفوظة بعد. أنشئ أول هدف من النموذج أعلاه.</p>}
          {goals.map((goal) => <article key={goal.id} className="rounded-xl border bg-card p-4"><div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold">{goal.title}</h3>{goal.description && <p className="mt-1 text-sm text-muted-foreground">{goal.description}</p>}</div><span className="text-xs text-muted-foreground">{statusName[goal.status] ?? goal.status}</span></div><div className="mt-3 text-xs text-muted-foreground">المهام المرتبطة: {tasks.filter((t) => t.goal_id === goal.id).length}</div></article>)}
        </section>
        <section className="space-y-3">
          <h2 className="text-xl font-bold">قائمة المهام ({tasks.length})</h2>
          {!tasks.length && <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">لا توجد مهام بعد. أضف مهمة أو اربطها بهدف.</p>}
          {tasks.map((task) => <article key={task.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4"><div className="min-w-0 flex-1"><div className="flex items-center gap-2">{task.status === "DONE" ? <CheckCircle2 className="size-4 text-primary" /> : task.status === "IN_PROGRESS" ? <Clock3 className="size-4 text-primary" /> : <Circle className="size-4 text-muted-foreground" />}<h3 className="font-medium">{task.title}</h3></div>{task.description && <p className="mt-1 text-sm text-muted-foreground">{task.description}</p>}<p className="mt-1 text-xs text-muted-foreground">{goals.find((g) => g.id === task.goal_id)?.title ?? "بدون مشروع"} · {statusName[task.status] ?? task.status}</p></div><Button size="sm" variant="outline" disabled={busy} onClick={() => void advanceTask(task)}>تغيير الحالة</Button></article>)}
        </section>
      </div>
    </main>
  );
}
