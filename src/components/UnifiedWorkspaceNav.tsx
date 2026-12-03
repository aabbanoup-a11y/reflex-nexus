import { Link } from "@tanstack/react-router";
const links = [
  ["/", "الرئيسية"], ["/chat", "المحادثة"], ["/scheduled", "المهام المجدولة"],
  ["/assistant", "المساعدون"], ["/history", "سجل التنفيذ"], ["/agent", "وكيل المتصفح"],
  ["/network", "شبكة النماذج"], ["/companion", "الأجهزة"], ["/plugins", "التكاملات"],
] as const;
export function UnifiedWorkspaceNav() {
  return (
    <nav aria-label="مساحة العمل الموحدة" className="flex flex-wrap items-center gap-1 rounded-xl border border-border bg-card/80 p-2 shadow-sm">
      <Link to="/" className="px-2 text-sm font-bold text-primary">AbanoupAi</Link>
      {links.slice(1).map(([to, label]) => <Link key={to} to={to} className="rounded-md px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">{label}</Link>)}
    </nav>
  );
}
