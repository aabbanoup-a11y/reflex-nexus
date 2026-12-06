import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { getWorkspaceAccess } from "@/lib/unified-chat.functions";
import { useAuth } from "@/hooks/useAuth";
export function OwnerWorkspace({ children }: { children: ReactNode }) {
  const { user, ready } = useAuth(); const accessFn = useServerFn(getWorkspaceAccess);
  const access = useQuery({ queryKey: ["workspace-access", user?.id], queryFn: () => accessFn(), enabled: Boolean(user), retry: false });
  if (!ready || (user && access.isPending)) return <p className="p-8 text-muted-foreground">التحقق من الوصول…</p>;
  if (!access.data?.admin) return <main dir="rtl" className="p-8 pt-24"><h1 className="text-lg font-semibold">مساحة الإدارة الداخلية</h1><p className="my-4 text-muted-foreground">هذه المساحة متاحة للإدارة المصرح لها فقط.</p><Link to="/" className="text-primary">العودة للمحادثة</Link></main>;
  return children;
}
