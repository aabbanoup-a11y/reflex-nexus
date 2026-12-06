import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { History, LogIn, Menu, MessageSquare, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { getWorkspaceAccess } from "@/lib/unified-chat.functions";

export function ChatSidebar() {
  const [open, setOpen] = useState(false); const { user } = useAuth();
  const accessFn = useServerFn(getWorkspaceAccess);
  const access = useQuery({ queryKey: ["workspace-access", user?.id], queryFn: () => accessFn(), enabled: Boolean(user), retry: false });
  return <>
    <Button variant="outline" size="icon" className="fixed right-4 top-4 z-40 lg:hidden" aria-label="فتح القائمة" onClick={() => setOpen(true)}><Menu className="size-5" /></Button>
    <aside aria-label="القائمة الرئيسية" className={`fixed inset-y-0 right-0 z-50 flex w-72 flex-col border-l border-sidebar-border bg-sidebar text-sidebar-foreground transition-transform ${open ? "translate-x-0" : "translate-x-full"} lg:translate-x-0`}>
      <div className="flex items-center justify-between border-b border-sidebar-border p-5"><Link to="/" onClick={() => setOpen(false)} className="flex items-center gap-3"><img src="/abanoubai-mark.svg" alt="" className="size-11" /><span className="font-bold">AbanoubAI</span></Link><Button variant="ghost" size="icon" className="lg:hidden" aria-label="إغلاق القائمة" onClick={() => setOpen(false)}><X className="size-5" /></Button></div>
      <nav className="flex-1 space-y-3 p-4"><Button variant="secondary" asChild className="w-full justify-start"><Link to="/" onClick={() => setOpen(false)}><MessageSquare className="size-4" />المحادثة</Link></Button>
        {access.data?.admin && <details className="pt-6 text-sm"><summary className="cursor-pointer text-muted-foreground">الإدارة الداخلية</summary><div className="mt-4 space-y-3"><Link to="/projects" className="block text-primary">الموظفون ومساحة العمل</Link><Link to="/history" className="block">سجل التنفيذ</Link><Link to="/scheduled" className="block">المهام المجدولة</Link><Link to="/paths-ui" className="block">القدرات والمسارات</Link><Link to="/companion" className="block">الأجهزة</Link><Link to="/plugins" className="block">التكاملات</Link><Link to="/library" className="block">المكتبة</Link><Link to="/images" className="block">المخرجات</Link></div></details>}
      </nav>
      <div className="border-t border-sidebar-border p-4">{user ? <p className="truncate text-sm text-muted-foreground">{user.email?.split("@")[0]}</p> : <Button asChild variant="outline" className="w-full"><Link to="/auth"><LogIn className="size-4" />تسجيل الدخول</Link></Button>}</div>
    </aside>
  </>;
}
