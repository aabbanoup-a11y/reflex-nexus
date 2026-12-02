import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

type LocalAIStatus = {
  configured: boolean;
  runtimeSelected: boolean;
  modelSelected: boolean;
  running: boolean;
  endpoint: string | null;
  modelName: string | null;
  lastError: string | null;
};

declare global {
  interface Window {
    AbanoubAIWindows?: {
      localAI?: {
        selectRuntime: () => Promise<LocalAIStatus>;
        selectModel: () => Promise<LocalAIStatus>;
        status: () => Promise<LocalAIStatus>;
        start: () => Promise<LocalAIStatus>;
        stop: () => Promise<LocalAIStatus>;
        chat: (messages: { role: "system" | "user" | "assistant"; content: string }[]) => Promise<{ content: string; model: string; local: boolean }>;
      };
    };
  }
}

const emptyStatus: LocalAIStatus = {
  configured: false,
  runtimeSelected: false,
  modelSelected: false,
  running: false,
  endpoint: null,
  modelName: null,
  lastError: null,
};

export function LocalAIControls() {
  const [available, setAvailable] = useState(false);
  const [status, setStatus] = useState<LocalAIStatus>(emptyStatus);
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    const api = window.AbanoubAIWindows?.localAI;
    if (!api) return;
    try {
      setStatus(await api.status());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر قراءة حالة النموذج المحلي");
    }
  };

  useEffect(() => {
    const api = window.AbanoubAIWindows?.localAI;
    setAvailable(Boolean(api));
    if (api) void api.status().then(setStatus).catch(() => undefined);
  }, []);

  if (!available) return null;

  const run = async (action: () => Promise<LocalAIStatus>, success: string) => {
    setBusy(true);
    try {
      setStatus(await action());
      toast.success(success);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تنفيذ العملية");
    } finally {
      setBusy(false);
    }
  };

  const api = window.AbanoubAIWindows!.localAI!;
  return (
    <section className="mt-4 space-y-3 rounded-xl border border-primary/25 bg-card/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">الذكاء المحلي على هذا الكمبيوتر</h2>
          <p className="mt-1 text-xs text-muted-foreground">Qwen 1.5B — تشغيل CPU دون اتصال بعد إعداد النموذج</p>
        </div>
        <Badge variant={status.running ? "default" : "secondary"}>
          {status.running ? "يعمل محليًا" : "متوقف"}
        </Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        المحرك: {status.runtimeSelected ? "تم اختياره" : "لم يتم اختياره"} ·
        النموذج: {status.modelSelected ? (status.modelName ?? "تم اختياره") : "لم يتم اختياره"}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => api.selectRuntime(), "تم اختيار محرك llama.cpp")}>
          اختيار المحرك
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => api.selectModel(), "تم اختيار ملف Qwen")}>
          اختيار ملف النموذج
        </Button>
        <Button size="sm" disabled={busy || status.running || !status.configured} onClick={() => void run(() => api.start(), "تم تشغيل المحرك المحلي")}>
          تشغيل النموذج
        </Button>
        <Button size="sm" variant="destructive" disabled={busy || !status.running} onClick={() => void run(() => api.stop(), "تم إيقاف النموذج المحلي")}>
          إيقاف
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void refresh()}>
          تحديث الحالة
        </Button>
      </div>
      {status.lastError && <p role="status" className="text-xs text-destructive">{status.lastError}</p>}
    </section>
  );
}
