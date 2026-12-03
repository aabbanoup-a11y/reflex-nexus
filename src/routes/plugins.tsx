import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Cloud, Github, Database, BrainCircuit, RefreshCw, ShieldCheck, CircleAlert } from "lucide-react";
import { getIntegrationStatus } from "@/lib/network.functions";
import { Button } from "@/components/ui/button";
import { UnifiedWorkspaceNav } from "@/components/UnifiedWorkspaceNav";

export const Route = createFileRoute("/plugins")({ component: IntegrationsPage, head: () => ({ meta: [{ title: "التكاملات | AbanoubAI" }] }) });
type Status = { github: boolean; cloudflare: boolean; supabaseAdmin: boolean; models: { cloudflare: boolean; openai: boolean; anthropic: boolean; google: boolean } };
function IntegrationsPage() {
  const getStatus = useServerFn(getIntegrationStatus);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = async () => { setBusy(true); setError(""); try { setStatus(await getStatus() as Status); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } };
  useEffect(() => { void load(); }, []);
  const items = status ? [
    { name: "GitHub", detail: "الوصول إلى المستودع عبر رمز الخادم", ready: status.github, icon: Github },
    { name: "Cloudflare", detail: "واجهات Browser Rendering وWorkers/AI حسب الصلاحيات", ready: status.cloudflare, icon: Cloud },
    { name: "Supabase Admin", detail: "عمليات الخادم الإدارية؛ لا يتم كشف المفتاح للمتصفح", ready: status.supabaseAdmin, icon: Database },
    { name: "Cloudflare AI", detail: "مزود نماذج عبر Cloudflare", ready: status.models.cloudflare, icon: BrainCircuit },
    { name: "OpenAI", detail: "مفتاح مزود النماذج على الخادم", ready: status.models.openai, icon: BrainCircuit },
    { name: "Anthropic", detail: "مفتاح مزود النماذج على الخادم", ready: status.models.anthropic, icon: BrainCircuit },
    { name: "Google AI", detail: "مفتاح مزود النماذج على الخادم", ready: status.models.google, icon: BrainCircuit },
  ] : [];
  return <main dir="rtl" className="min-h-screen bg-background px-4 py-6 text-foreground md:px-8"><div className="mx-auto max-w-5xl space-y-6">
    <UnifiedWorkspaceNav />
    <header className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-3xl font-bold">التكاملات والاتصالات</h1><p className="mt-2 text-sm text-muted-foreground">حالة مفاتيح الاتصال الموجودة في بيئة الخادم فقط. هذه ليست موافقة OAuth ولا اختبارًا لكل صلاحية API.</p></div><Button variant="outline" onClick={() => void load()} disabled={busy}><RefreshCw className="size-4" />تحديث الحالة</Button></header>
    {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">{error}</p>}
    {!status && !error && <p className="rounded-xl border p-5 text-sm text-muted-foreground">جارٍ فحص إعدادات الخادم…</p>}
    <section className="grid gap-3 sm:grid-cols-2">{items.map((item) => { const Icon=item.icon; return <article key={item.name} className="flex items-start gap-3 rounded-xl border bg-card p-4"><Icon className="mt-0.5 size-5 text-primary" /><div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-2"><h2 className="font-semibold">{item.name}</h2><span className={item.ready ? "text-xs text-emerald-600" : "text-xs text-muted-foreground"}>{item.ready ? "مهيأ في الخادم" : "غير مهيأ"}</span></div><p className="mt-1 text-xs leading-5 text-muted-foreground">{item.detail}</p></div>{item.ready ? <ShieldCheck className="size-4 text-emerald-600" /> : <CircleAlert className="size-4 text-muted-foreground" />}</article>; })}</section>
    <section className="rounded-xl border border-amber-500/30 bg-card p-4"><h2 className="font-semibold">التكاملات التي تحتاج إعدادًا مستقلًا</h2><p className="mt-2 text-sm text-muted-foreground">Telegram Bot وChrome Extension وMCP وFirebase تحتاج إكمال الربط والتحقق من صلاحياتها بشكل منفصل. لن تظهر على أنها متصلة لمجرد وجود صفحة لها.</p></section>
  </div></main>;
}
