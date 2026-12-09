import { z } from "zod";

export const ChatAttachment = z.object({ path: z.string().min(1).max(512), mime: z.string().min(1).max(128), name: z.string().min(1).max(255) });
export type ChatAttachment = z.infer<typeof ChatAttachment>;
export const ChatRequest = z.object({ id: z.string().uuid(), message: z.string().trim().min(1).max(12000), attachments: z.array(ChatAttachment).max(10).default([]) });
export const TeamPlan = z.object({ experts: z.array(z.string()).min(2).max(3), review: z.boolean().default(true), rounds: z.number().int().min(1).max(2).default(1) });
export type Expert = { id: string; department: string; job_title: string };
export type TeamResult = { text: string; experts: string[]; errors: string[]; reviewed: boolean };
export type TeamDependencies = {
  plan: (request: string, roster: Expert[]) => Promise<unknown>;
  ask: (expert: Expert, request: string, slot: number) => Promise<string>;
  review: (request: string, responses: string[], round: number) => Promise<string>;
  synthesize: (request: string, responses: string[], errors: string[]) => Promise<string>;
  progress: (stage: string) => void;
};

/** Exact duplicate removal only; no unsupported claim of semantic equivalence. */
export function deduplicateResponses(responses: string[]) {
  const seen = new Set<string>();
  return responses.filter((text) => {
    const normalized = text.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
    if (!normalized || seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  });
}

export async function orchestrate(request: string, roster: Expert[], deps: TeamDependencies): Promise<TeamResult> {
  deps.progress("تحديد التخصصات المناسبة");
  const errors: string[] = [];
  let selection: z.infer<typeof TeamPlan> = { experts: [], review: false, rounds: 1 };
  if (roster.length) {
    selection = TeamPlan.parse(await deps.plan(request, roster));
    if (selection.experts.some((id) => !roster.some((expert) => expert.id === id))) throw new Error("خطة الفريق تضمنت موظفًا غير موجود أو غير مصرح به");
  } else errors.push("قراءة فريق الموظفين غير متاحة لهذا الحساب؛ أجاب المنسق دون ادعاء مشاركة الفريق.");
  const selected = [...new Set(selection.experts)].map((id) => roster.find((expert) => expert.id === id)).filter((expert): expert is Expert => Boolean(expert));
  const drafted = await Promise.all(selected.map(async (expert, slot) => {
    deps.progress("تحليل الطلب من زوايا مستقلة");
    try { return await deps.ask(expert, request, slot); }
    catch { errors.push("تعذر إكمال أحد التحليلات المتخصصة."); return ""; }
  }));
  let unique = deduplicateResponses(drafted);
  let reviewed = false;
  if (selection.review && unique.length > 1) {
    for (let round = 0; round < selection.rounds; round++) {
      deps.progress("مقارنة الآراء واختبار الاعتراضات");
      try {
        const debate = await deps.review(request, unique, round);
        if (debate.trim()) unique = deduplicateResponses([...unique, debate]);
        reviewed = true;
      } catch {
        errors.push("لم تكتمل إحدى جولات المراجعة؛ قد تبقى نقاط غير محسومة.");
        break;
      }
    }
  }
  deps.progress("تجميع النتيجة الموحدة");
  const text = await deps.synthesize(request, unique, errors);
  if (!text.trim()) throw new Error("لم يُرجع المنسق نتيجة؛ لم يُعلن نجاح المهمة.");
  return { text, experts: selected.map((expert) => expert.id), errors, reviewed };
}
