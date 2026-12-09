import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const FACES = ["😣", "😕", "😐", "🙂", "😄"];

export function MoodTracker() {
  const [note, setNote] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <h2 className="font-semibold">🌿 مزاجك النهاردة</h2>
      <p className="mt-1 text-xs text-muted-foreground">تسجيل محلي مؤقت لهذه الجلسة فقط؛ لا يتم حفظ بيانات مزاج في قاعدة البيانات.</p>
      <Input className="mt-3" value={note} onChange={(e) => setNote(e.target.value)} placeholder="ملاحظة اختيارية" />
      <div className="mt-3 flex gap-2">
        {FACES.map((face, index) => (
          <Button key={face} variant={selected === index + 1 ? "default" : "outline"} size="lg" onClick={() => setSelected(index + 1)} aria-label={`مزاج ${index + 1}`}>{face}</Button>
        ))}
      </div>
      {selected !== null && <p className="mt-3 text-xs text-muted-foreground">تم تحديد تقييمك لهذه الجلسة: {selected}/5</p>}
    </div>
  );
}
