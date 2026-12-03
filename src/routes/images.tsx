import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ImagePlus, RefreshCw, Upload, Images } from "lucide-react";
import { supabase } from "@/integrations/supabase/runtime-client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { UnifiedWorkspaceNav } from "@/components/UnifiedWorkspaceNav";

export const Route = createFileRoute("/images")({
  component: ImagesPage,
  head: () => ({ meta: [{ title: "مكتبة الصور | AbanoubAI" }, { name: "description", content: "صورك التي اخترت مزامنتها مع مكتبة حسابك." }] }),
});

type ImageItem = { name: string; url: string; createdAt?: string };

function ImagesPage() {
  const { user, ready } = useAuth();
  const [items, setItems] = useState<ImageItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!user) return;
    setError("");
    const { data, error: listError } = await supabase.storage.from("chat-uploads").list(user.id, {
      limit: 200, sortBy: { column: "created_at", order: "desc" },
    });
    if (listError) { setError(listError.message); return; }
    const images = (data ?? []).filter((file) => /\.(png|jpe?g|webp|gif|heic|avif)$/i.test(file.name));
    const signed = await Promise.all(images.map(async (file) => {
      const path = `${user.id}/${file.name}`;
      const { data: link } = await supabase.storage.from("chat-uploads").createSignedUrl(path, 3600);
      return link?.signedUrl ? { name: file.name, url: link.signedUrl, createdAt: file.created_at ?? undefined } : null;
    }));
    setItems(signed.filter((item): item is ImageItem => Boolean(item)));
  }, [user]);

  useEffect(() => { if (ready && user) void load(); }, [ready, user, load]);

  const upload = async (files: FileList | null) => {
    if (!user || !files?.length) return;
    setBusy(true); setError("");
    for (const file of Array.from(files)) {
      if (!file.type.startsWith("image/")) continue;
      if (file.size > 20 * 1024 * 1024) { setError(`الصورة ${file.name} أكبر من 20 ميجابايت.`); continue; }
      const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
      const path = `${user.id}/gallery-${crypto.randomUUID()}.${ext}`;
      const { error: uploadError } = await supabase.storage.from("chat-uploads").upload(path, file, { contentType: file.type, upsert: false });
      if (uploadError) setError(uploadError.message);
    }
    if (picker.current) picker.current.value = "";
    await load();
    setBusy(false);
  };

  return (
    <main dir="rtl" className="min-h-screen bg-background px-4 py-6 text-foreground md:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <UnifiedWorkspaceNav />
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div><h1 className="flex items-center gap-2 text-3xl font-bold"><Images className="size-7 text-primary" />مكتبة الصور</h1>
            <p className="mt-2 text-sm text-muted-foreground">اختر الصور التي تريد مزامنتها. ستظهر الصور المختارة على الأجهزة التي تسجل الدخول بالحساب نفسه.</p></div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void load()} disabled={busy}><RefreshCw className="size-4" />تحديث</Button>
            <Button onClick={() => picker.current?.click()} disabled={busy}><ImagePlus className="size-4" />إضافة صور</Button>
            <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(event) => void upload(event.target.files)} />
          </div>
        </header>
        <p className="text-xs text-muted-foreground">الصور لا تُقرأ من معرض الهاتف بالكامل تلقائيًا؛ Android والمتصفح يطلبان منك اختيار الصور المسموح بمشاركتها. لا تُرفع أي صورة دون اختيارك.</p>
        {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">{error}</p>}
        {!user && ready && <p className="rounded-xl border p-5 text-sm">سجّل الدخول لعرض مكتبة الصور المتزامنة.</p>}
        {busy && <p className="text-sm text-muted-foreground"><Upload className="inline size-4" /> جارٍ مزامنة الصور المختارة…</p>}
        {user && !items.length && !busy && <div className="rounded-xl border border-dashed p-8 text-center"><ImagePlus className="mx-auto size-8 text-muted-foreground" /><p className="mt-3 font-medium">مكتبة الصور فارغة</p><p className="mt-1 text-sm text-muted-foreground">اختر صورًا من جهازك لإضافتها إلى مكتبتك الخاصة.</p></div>}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {items.map((item) => <figure key={item.name} className="overflow-hidden rounded-xl border bg-card">
            <img src={item.url} alt={item.name} loading="lazy" className="aspect-square w-full object-cover" />
            <figcaption className="truncate p-2 text-xs text-muted-foreground" title={item.name}>{item.name}</figcaption>
          </figure>)}
        </section>
      </div>
    </main>
  );
}
