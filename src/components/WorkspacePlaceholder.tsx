import { Link } from "@tanstack/react-router";
import { ArrowLeft, Bot, CalendarClock, FolderKanban, History, Image, Laptop, Plug, Sparkles } from "lucide-react";
const workspaces = [
  { to: "/chat", title: "المحادثة", description: "ابدأ طلبًا جديدًا مع المساعد.", icon: Bot },
  { to: "/scheduled", title: "المهام المجدولة", description: "أنشئ تذكيرات ومهامًا متكررة.", icon: CalendarClock },
  { to: "/history", title: "سجل التنفيذ", description: "راجع الطلبات والنتائج المسجلة.", icon: History },
  { to: "/assistant", title: "المساعدون", description: "استخدم المساعدين والنماذج المتاحة.", icon: Sparkles },
  { to: "/agent", title: "وكيل المتصفح", description: "خطط مهمة متصفح وراجع خطواتها قبل التنفيذ.", icon: Laptop },
  { to: "/network", title: "شبكة النماذج", description: "قارن ردود النماذج من مساحة واحدة.", icon: Plug },
  { to: "/projects", title: "المشروعات", description: "مساحة المشروعات قيد الربط ببيانات فعلية.", icon: FolderKanban },
  { to: "/images", title: "الصور", description: "واجهة الصور قيد الربط بمخزن الملفات.", icon: Image },
] as const;
export function WorkspacePlaceholder({ title, description }: { title: string; description: string }) {
  return (
    <main dir="rtl" className="min-h-screen bg-background px-4 py-6 text-foreground md:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <nav className="rounded-xl border border-border bg-card p-3"><Link to="/" className="font-bold text-primary">AbanoupAi</Link></nav>
        <header className="space-y-2"><h1 className="text-3xl font-bold">{title}</h1><p className="text-sm text-muted-foreground">{description}</p></header>
        <section className="rounded-xl border border-amber-500/30 bg-card p-4">
          <p className="font-medium">هذه المساحة لم تُربط بعد بمصدر بيانات وتشغيل مكتمل.</p>
          <p className="mt-1 text-sm text-muted-foreground">بدل عرض صفحة فارغة أو بيانات وهمية، يمكنك الانتقال مباشرة إلى الوظائف المتاحة حاليًا. لن نعرض محتوى تجريبيًا على أنه بيانات حقيقية.</p>
        </section>
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {workspaces.filter((item) => item.to !== "/projects" || title !== "Projects").map((item) => {
            const Icon = item.icon;
            return <Link key={item.to} to={item.to} className="group rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/50 hover:bg-muted/40">
              <div className="flex items-center gap-3"><Icon className="size-5 text-primary" /><h2 className="font-semibold">{item.title}</h2></div>
              <p className="mt-2 text-sm text-muted-foreground">{item.description}</p>
              <span className="mt-4 inline-flex items-center gap-1 text-xs text-primary">فتح المساحة <ArrowLeft className="size-3" /></span>
            </Link>;
          })}
        </section>
      </div>
    </main>
  );
}
