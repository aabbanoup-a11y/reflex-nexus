import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { UnifiedWorkspaceNav } from "@/components/UnifiedWorkspaceNav";
import { supabase } from "@/integrations/supabase/runtime-client";
import { createAgentCommand, createAgentPath, rollbackAgentUpdate } from "@/lib/self-evolution.functions";
import { createLocalCanvas, createLocalDocx, createLocalPdf, downloadArtifact, saveArtifact } from "@/lib/local-artifacts";
import { CapabilityCatalogManager } from "@/components/CapabilityCatalogManager";

export const Route = createFileRoute("/_authenticated/paths-ui")({
  head: () => ({ meta: [
    { title: "القدرات والمهارات والمسارات | AbanoubAI" },
    { name: "description", content: "إدارة كتالوجات الأوامر والمهارات والمسارات مع حالات التنفيذ الحقيقية." },
    { property: "og:title", content: "القدرات والمهارات والمسارات | AbanoubAI" },
    { property: "og:description", content: "سجل قدرات موحد يوضح المنفذ والمسرود والمخطط." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: PathsUiPage,
});
type Row = any;

function PathsUiPage() {
  const [uid, setUid] = useState(""); const [paths, setPaths] = useState<Row[]>([]); const [commands, setCommands] = useState<Row[]>([]); const [artifacts, setArtifacts] = useState<Row[]>([]); const [updates, setUpdates] = useState<Row[]>([]); const [notice, setNotice] = useState("");
  const [pathForm, setPathForm] = useState({ name: "", description: "", entry_point: "cloud" }); const [commandForm, setCommandForm] = useState({ name: "", description: "", command: "", path_id: "" }); const [artifactText, setArtifactText] = useState("ملخص محلي من AbanoupAi"); const [artifactTitle, setArtifactTitle] = useState("مستند AbanoupAi");
  const db = supabase as any;
  const load = async () => { const [p,c,a,u] = await Promise.all([db.from("agent_paths").select("*").order("created_at", { ascending: false }).limit(100), db.from("agent_commands").select("*").order("created_at", { ascending: false }).limit(100), db.from("artifacts").select("*").order("created_at", { ascending: false }).limit(100), db.from("agent_updates").select("*").order("created_at", { ascending: false }).limit(100)]); setPaths(p.data ?? []); setCommands(c.data ?? []); setArtifacts(a.data ?? []); setUpdates(u.data ?? []); const firstError = [p,c,a,u].find((x) => x.error); if (firstError) setNotice(firstError.error.message); };
  useEffect(() => { void supabase.auth.getSession().then(({ data }) => setUid(data.session?.user.id ?? "")); void load(); }, []);
    const call = async (fn: any, data: any) => { try { await fn({ data }); setNotice("تم الحفظ والتنفيذ المحلي ✓"); await load(); } catch (e) { setNotice((e as Error).message); } };
  const makeArtifact = async (kind: "pdf" | "docx" | "png") => { if (!uid) return setNotice("سجّل الدخول أولًا"); try { const a = kind === "pdf" ? createLocalPdf(artifactTitle, artifactText) : kind === "docx" ? await createLocalDocx(artifactTitle, artifactText) : await createLocalCanvas(artifactTitle, artifactText); downloadArtifact(a); await saveArtifact(a, uid); setNotice("تم إنشاء الملف وتنزيله وحفظه في artifacts ✓"); await load(); } catch (e) { setNotice((e as Error).message); } };
  return <main dir="rtl" className="mx-auto max-w-6xl space-y-4 p-4"><UnifiedWorkspaceNav /><header><h1 className="text-2xl font-bold">مسارات AbanoupAi والتشغيل المحلي</h1><p className="text-sm text-muted-foreground">التخطيط والمهارات والمسارات تعمل عبر النماذج السحابية؛ Companion ينفذ أوامر الهاتف المحددة فقط.</p></header>{notice && <div className="rounded border bg-muted p-3 text-sm">{notice}</div>}
    <CapabilityCatalogManager />
    <section className="grid gap-4 md:grid-cols-2"><div className="rounded border p-4"><h2 className="mb-2 font-bold">إضافة مسار</h2><Input placeholder="اسم المسار" value={pathForm.name} onChange={(e) => setPathForm({ ...pathForm, name: e.target.value })}/><Input className="mt-2" placeholder="الوصف" value={pathForm.description} onChange={(e) => setPathForm({ ...pathForm, description: e.target.value })}/><Input className="mt-2" placeholder="entry point" value={pathForm.entry_point} onChange={(e) => setPathForm({ ...pathForm, entry_point: e.target.value })}/><Button className="mt-2" onClick={() => call(createAgentPath, pathForm)}>إضافة مسار</Button></div><div className="rounded border p-4"><h2 className="mb-2 font-bold">إضافة أمر</h2><Input placeholder="اسم الأمر" value={commandForm.name} onChange={(e) => setCommandForm({ ...commandForm, name: e.target.value })}/><Input className="mt-2" placeholder="وصف الأمر" value={commandForm.description} onChange={(e) => setCommandForm({ ...commandForm, description: e.target.value })}/><Input className="mt-2" placeholder="الأمر المحلي مثل notify: ..." value={commandForm.command} onChange={(e) => setCommandForm({ ...commandForm, command: e.target.value })}/><Button className="mt-2" onClick={() => call(createAgentCommand, { ...commandForm, path_id: commandForm.path_id || undefined })}>إضافة أمر</Button></div></section>

    <section className="grid gap-4 md:grid-cols-2"><div className="rounded border p-4"><h2 className="font-bold">المسارات</h2>{paths.map((p) => <div key={p.id} className="mt-2 rounded bg-muted p-2 text-sm"><b>{p.name}</b><br/>{p.description}<br/><span>{p.entry_point}</span></div>)}</div><div className="rounded border p-4"><h2 className="font-bold">الأوامر</h2>{commands.map((c) => <div key={c.id} className="mt-2 rounded bg-muted p-2 text-sm"><b>{c.name}</b> — {c.command}<br/>{c.description}</div>)}</div></section>
    <section className="rounded border p-4"><h2 className="mb-2 font-bold">مولدات محلية بدون رصيد سحابي</h2><Input placeholder="عنوان الملف" value={artifactTitle} onChange={(e) => setArtifactTitle(e.target.value)}/><textarea className="mt-2 min-h-28 w-full rounded border bg-background p-2" value={artifactText} onChange={(e) => setArtifactText(e.target.value)}/><div className="mt-2 flex flex-wrap gap-2"><Button onClick={() => void makeArtifact("pdf")}>إنشاء PDF</Button><Button onClick={() => void makeArtifact("docx")}>إنشاء DOCX</Button><Button onClick={() => void makeArtifact("png")}>إنشاء صورة Canvas</Button></div><div className="mt-3 space-y-1 text-sm">{artifacts.map((a) => <div key={a.id} className="rounded bg-muted p-2">{a.name} — {a.mime} — {Math.ceil(a.size_bytes / 1024)}KB</div>)}</div></section>
    <section className="rounded border p-4"><h2 className="font-bold">خطة التحديث وRollback</h2>{updates.map((u) => <div key={u.id} className="mt-2 flex items-center justify-between gap-2 rounded bg-muted p-2 text-sm"><span>{u.version} — {u.summary} — {u.status}</span><Button size="sm" variant="outline" onClick={() => call(rollbackAgentUpdate, { id: u.id })}>Rollback</Button></div>)}</section>
  </main>;
}
