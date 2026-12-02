import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/runtime-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const FACES = ["😣", "😕", "😐", "🙂", "😄"];
type Row = { id: string; mood: number; note: string | null; created_at: string };

export function MoodTracker() {
  const [rows, setRows] = useState<Row[]>([]);
  const [note, setNote] = useState("");

  const load = async () => {
    const { data, error } = await supabase
      .from("companion_events")
      .select("id,event_type,message,created_at,metadata")
      .eq("event_type", "mood_checkin")
      .order("created_at", { ascending: false })
      .limit(14);
    if (error) {
      toast.error("تعذر تحميل سجل المزاج");
      return;
    }
    setRows((data ?? []).map((event) => {
      const metadata = event.metadata && typeof event.metadata === "object" && !Array.isArray(event.metadata)
        ? event.metadata
        : {};
      const value = typeof metadata.mood === "number" ? metadata.mood : 3;
      return { id: event.id, mood: Math.min(5, Math.max(1, value)), note: event.message, created_at: event.created_at };
    }));
  };

  useEffect(() => {
    void load();
  }, []);

  const add = async (mood: number) => {
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) {
      toast.error("سجّل دخول الأول");
      return;
    }
    const { error } = await supabase.from("companion_events").insert({
      user_id: auth.user.id,
      device_id: "web",
      event_type: "mood_checkin",
      message: note.trim() || null,
      metadata: { mood },
    });
    if (error) {
      toast.error(error.message);
      return;
    }
    setNote("");
    toast.success("اتسجل — أي خطوة صغيرة تفرق");
    void load();
  };

  const series = [...rows].reverse();

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <h2 className="font-semibold">🌿 مزاجك النهاردة</h2>
      <Input className="mt-3" value={note} onChange={(e) => setNote(e.target.value)} placeholder="ملاحظة اختيارية" />
      <div className="mt-3 flex gap-2">
        {FACES.map((face, index) => (
          <Button key={face} variant="outline" size="lg" onClick={() => add(index + 1)} aria-label={`مزاج ${index + 1}`}>{face}</Button>
        ))}
      </div>
      {series.length > 0 && (
        <div className="mt-4 flex h-24 items-end gap-1">
          {series.map((entry) => (
            <div key={entry.id} title={`${FACES[entry.mood - 1]} ${entry.note ?? ""}`} className="flex-1 rounded-t bg-primary/70" style={{ height: `${entry.mood * 20}%` }} />
          ))}
        </div>
      )}
    </div>
  );
}
