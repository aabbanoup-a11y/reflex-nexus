import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { Search, Users, Cpu, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/runtime-client";
import { getWorkspaceAccess } from "@/lib/unified-chat.functions";

export const Route = createFileRoute("/projects")({
  component: EmployeesPage,
  head: () => ({ meta: [{ title: "الموظفون والفرق | AbanoubAI" }, { name: "description", content: "إدارة ومراجعة ملفات الموظفين الذكيين في مساحة AbanoubAI." }] }),
});

type Employee = {
  id: string;
  code: string | null;
  name: string;
  department_name: string | null;
  role_description: string | null;
  mission: string | null;
  skills: string[] | null;
  primary_model: string | null;
  lifecycle_status: string;
  quality_score: number | null;
  task_class: string | null;
};

function EmployeesPage() {
  const { user } = useAuth();
  const accessFn = useServerFn(getWorkspaceAccess);
  const access = useQuery({ queryKey: ["workspace-access", user?.id], queryFn: () => accessFn(), enabled: Boolean(user), retry: false });
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("all");
  const employees = useQuery({
    queryKey: ["employee-roster", user?.id],
    enabled: Boolean(user && access.data?.admin),
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("employees")
        .select("id,code,name,department_name,role_description,mission,skills,primary_model,lifecycle_status,quality_score,task_class")
        .order("department_name", { ascending: true }).order("name", { ascending: true }).limit(250);
      if (error) throw error;
      return (data ?? []) as Employee[];
    },
    retry: false,
  });
  const models = useQuery({
    queryKey: ["registered-ai-models", user?.id],
    enabled: Boolean(user && access.data?.admin),
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("models").select("id,name,status").order("name");
      if (error) throw error;
      return (data ?? []) as { id: string; name: string; status: string }[];
    },
    retry: false,
  });
  const departments = useMemo(() => [...new Set((employees.data ?? []).map((item) => item.department_name || "غير مصنف"))], [employees.data]);
  const filtered = useMemo(() => (employees.data ?? []).filter((item) => {
    const haystack = [item.name, item.code, item.department_name, item.role_description, item.mission, ...(item.skills ?? [])].join(" ").toLocaleLowerCase();
    return (department === "all" || (item.department_name || "غير مصنف") === department) && haystack.includes(search.toLocaleLowerCase().trim());
  }), [employees.data, department, search]);
  const active = (employees.data ?? []).filter((item) => item.lifecycle_status === "ACTIVE").length;

  return (
    <main dir="rtl" className="min-h-screen bg-background px-4 pb-12 pt-20 text-foreground sm:px-6 lg:pt-8">
      <div className="mx-auto max-w-7xl space-y-7">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div><p className="text-[10px] font-bold tracking-[0.2em] text-primary">ABANOUBAI / TEAM</p><h1 className="mt-2 text-3xl font-bold">الموظفون والفرق</h1><p className="mt-2 text-sm text-muted-foreground">ملفات الفريق وتخصصاته والنماذج المرتبطة به. تفاصيل التشغيل تبقى داخلية ولا تظهر في الشات.</p></div>
          <Button asChild variant="outline"><a href="/">العودة إلى المحادثة الموحدة</a></Button>
        </header>

        {!user && <section className="rounded-2xl border border-border bg-card p-6 text-sm">سجّل الدخول أولًا لعرض بيانات الفريق.</section>}
        {user && access.isLoading && <section className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">جارٍ التحقق من صلاحية مساحة العمل…</section>}
        {user && !access.isLoading && !access.data?.admin && <section className="flex items-start gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-6"><ShieldAlert className="size-5 text-destructive" /><div><h2 className="font-semibold">هذه الصفحة مخصصة لمالك مساحة العمل</h2><p className="mt-1 text-sm text-muted-foreground">لا يمكن عرض سجل الموظفين دون صلاحية الإدارة.</p></div></section>}

        {access.data?.admin && <>
          <section className="grid gap-3 sm:grid-cols-3">
            <article className="rounded-2xl border border-border bg-card p-5"><div className="flex items-center gap-2 text-sm text-muted-foreground"><Users className="size-4 text-primary" />ملفات الموظفين</div><p className="mt-3 text-3xl font-bold tabular-nums">{employees.data?.length ?? "—"}</p><p className="mt-1 text-xs text-muted-foreground">السجلات المسجلة في قاعدة البيانات</p></article>
            <article className="rounded-2xl border border-border bg-card p-5"><div className="flex items-center gap-2 text-sm text-muted-foreground"><Users className="size-4 text-primary" />موظفون نشطون</div><p className="mt-3 text-3xl font-bold tabular-nums">{employees.data ? active : "—"}</p><p className="mt-1 text-xs text-muted-foreground">حالة ACTIVE</p></article>
            <article className="rounded-2xl border border-border bg-card p-5"><div className="flex items-center gap-2 text-sm text-muted-foreground"><Cpu className="size-4 text-primary" />النماذج المسجلة</div><p className="mt-3 text-3xl font-bold tabular-nums">{models.data?.length ?? "—"}</p><p className="mt-1 text-xs text-muted-foreground">نماذج أساسية في جدول models</p></article>
          </section>

          <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-4">
            <div className="relative min-w-52 flex-1"><Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ابحث بالاسم أو التخصص أو المهارة…" className="pr-9" /></div>
            <select aria-label="تصفية حسب القسم" value={department} onChange={(event) => setDepartment(event.target.value)} className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="all">كل الأقسام</option>{departments.map((item) => <option key={item} value={item}>{item}</option>)}</select>
            <span className="text-xs text-muted-foreground">{filtered.length} نتيجة</span>
          </section>

          {employees.isError && <section role="alert" className="rounded-xl border border-destructive/30 p-4 text-sm text-destructive">تعذر تحميل الموظفين: {employees.error instanceof Error ? employees.error.message : "خطأ غير معروف"}</section>}
          {employees.isLoading && <p className="text-sm text-muted-foreground">جارٍ تحميل سجل الفريق…</p>}
          <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {filtered.map((employee) => <article key={employee.id} className="rounded-2xl border border-border bg-card p-5 transition hover:border-primary/35">
              <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-[10px] font-semibold text-primary">{employee.code || "TEAM MEMBER"} · {employee.department_name || "غير مصنف"}</p><h2 className="mt-2 truncate text-base font-bold">{employee.name}</h2></div><span className={employee.lifecycle_status === "ACTIVE" ? "rounded-full bg-emerald-500/10 px-2.5 py-1 text-[10px] text-emerald-600" : "rounded-full bg-muted px-2.5 py-1 text-[10px] text-muted-foreground"}>{employee.lifecycle_status}</span></div>
              <p className="mt-3 line-clamp-2 min-h-10 text-sm text-muted-foreground">{employee.role_description || employee.mission || "لا يوجد وصف مسجل."}</p>
              <div className="mt-4 flex flex-wrap gap-1.5">{(employee.skills ?? []).slice(0, 4).map((skill) => <span key={skill} className="rounded-md bg-secondary px-2 py-1 text-[10px] text-secondary-foreground">{skill}</span>)}</div>
              <div className="mt-4 flex items-center justify-between border-t border-border pt-3 text-[11px] text-muted-foreground"><span>{employee.primary_model || "النموذج يحدد حسب التوجيه"}</span><span>{employee.quality_score == null ? "لم يقيّم" : `جودة ${employee.quality_score}`}</span></div>
            </article>)}
          </section>
          {employees.data?.length === 0 && <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">لا توجد سجلات موظفين.</p>}
        </>}
      </div>
    </main>
  );
}
