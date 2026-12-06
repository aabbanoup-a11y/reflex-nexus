import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { LogIn, Menu, MessageSquare, X, Users, Activity, Plug, Smartphone, Library, Image, Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { getWorkspaceAccess } from "@/lib/unified-chat.functions";

export function ChatSidebar() {
  const [open, setOpen] = useState(false);
  const { user } = useAuth();
  const accessFn = useServerFn(getWorkspaceAccess);
  const access = useQuery({ queryKey: ["workspace-access", user?.id], queryFn: () => accessFn(), enabled: Boolean(user), retry: false });
  const close = () => setOpen(false);
  return <>
    <Button variant="outline" size="icon" className="fixed right-4 top-4 z-40 lg:hidden" aria-label="فتح القائمة" onClick={() => setOpen(true)}><Menu className="size-5" /></Button>
    <aside aria-label="القائمة الرئيسية" className={`fixed inset-y-0 right-0 z-50 flex w-72 flex-col border-l border-sidebar-border bg-sidebar text-sidebar-foreground transition-transform ${open ? "translate-x-0" : "translate-x-full"} lg:translate-x-0`}>
      <div className="flex items-center justify-between border-b border-sidebar-border p-5"><Link to="/" onClick={close} className="flex items-center gap-3"><img src="/abanoubai-mark.svg" alt="" className="size-11" /><span className="font-bold">AbanoubAI</span></Link><Button variant="ghost" size="icon" className="lg:hidden" aria-label="إغلاق القائمة" onClick={close}><X className="size-5" /></Button></div>
      <nav className="flex-1 space-y-3 overflow-y-auto p-4">
        <Button variant="secondary" asChild className="w-full justify-start"><Link to="/" onClick={close}><MessageSquare className="size-4" />المحادثة الموحدة</Link></Button>
        {access.data?.admin && <details open className="pt-4 text-sm"><summary className="cursor-pointer font-semibold text-muted-foreground">مساحة الإدارة</summary><div className="mt-4 space-y-4">
          <Link to="/projects" onClick={close} className="flex items-center gap-2 text-primary"><Users className="size-4" />الموظفون والفرق</Link>
          <Link to="/history" onClick={close} className="flex items-center gap-2"><Activity className="size-4" />سجل التنفيذ</Link>
          <Link to="/paths-ui" onClick={close} className="flex items-center gap-2"><Workflow className="size-4" />القدرات والمسارات</Link>
          <Link to="/companion" onClick={close} className="flex items-center gap-2"><Smartphone className="size-4" />الأجهزة</Link>
          <Link to="/plugins" onClick={close} className="flex items-center gap-2"><Plug className="size-4" />التكاملات</Link>
          <Link to="/library" onClick={close} className="flex items-center gap-2"><Library className="size-4" />المكتبة</Link>
          <Link to="/images" onClick={close} className="flex items-center gap-2"><Image className="size-4" />المخرجات والصور</Link>
        </div></details>}
      </nav>
      <div className="border-t border-sidebar-border p-4">{user ? <p className="truncate text-sm text-muted-foreground">{user.email?.split("@")[0]}</p> : <Button asChild variant="outline" className="w-full"><Link to="/auth"><LogIn className="size-4" />تسجيل الدخول</Link></Button>}</div>
    </aside>
  </>;
}
