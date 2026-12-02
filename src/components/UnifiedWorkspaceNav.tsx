import { Link } from "@tanstack/react-router";

export function UnifiedWorkspaceNav() {
  return (
    <nav aria-label="مساحة العمل الموحدة" className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card/80 p-2 shadow-sm">
      <Link to="/" className="px-2 text-sm font-bold text-primary">AbanoupAi</Link>
      <Link to="/agentra" className="rounded-lg bg-primary/10 px-3 py-1.5 text-sm font-semibold text-primary transition hover:bg-primary/20">Agentra</Link>
      <Link to="/assistant" className="rounded-lg px-3 py-1.5 text-sm text-muted-foreground transition hover:bg-muted">فريق المساعدين</Link>
    </nav>
  );
}
