import { z } from "zod";

export const ChatAttachment = z.object({ path: z.string().min(1).max(512), mime: z.string().min(1).max(128), name: z.string().min(1).max(255) });
export type ChatAttachment = z.infer<typeof ChatAttachment>;
export const ChatRequest = z.object({ id: z.string().uuid(), message: z.string().trim().min(1).max(12000), attachments: z.array(ChatAttachment).max(10).default([]) });
export const TeamPlan = z.object({ experts: z.array(z.string()).min(2).max(3), review: z.boolean().default(true), rounds: z.number().int().min(1).max(2).default(1) });
export type Expert = { id: string; department: string; job_title: string; ai_model: string | null };
export type TeamResult = { text: string; experts: string[]; errors: string[]; reviewed: boolean };
export type TeamDependencies = {
  plan: (request: string, roster: Expert[]) => Promise<unknown>;
  ask: (expert: Expert, request: string) => Promise<string>;
  review: (request: string, responses: string[]) => Promise<string>;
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
  let selection: z.infer<typeof TeamPlan> = { experts: [], review: false };
  if (roster.length) {
    selection = TeamPlan.parse(await deps.plan(request, roster));
    if (selection.experts.some((id) => !roster.some((expert) => expert.id === id))) throw new Error("خطة الفريق تضمنت موظفًا غير موجود أو غير مصرح به");
  } else errors.push("قراءة فريق الموظفين غير متاحة لهذا الحساب؛ أجاب المنسق دون ادعاء مشاركة الفريق.");
  const selected = [...new Set(selection.experts)].map((id) => roster.find((expert) => expert.id === id)).filter((expert): expert is Expert => Boolean(expert));
  const responses: string[] = [];
  for (const expert of selected) {
    deps.progress(`تحليل ${expert.department} — ${expert.job_title}`);
    try { responses.push(await deps.ask(expert, request)); }
    catch { errors.push(`تعذر رد تخصص ${expert.department}`); }
  }
  let unique = deduplicateResponses(responses);
  let reviewed = false;
  if (selection.review && unique.length > 1) {
    deps.progress("مراجعة التعارضات");
    try { unique = [...unique, await deps.review(request, unique)]; reviewed = true; }
    catch { errors.push("لم تكتمل مراجعة التعارضات؛ لا تعتبر النتيجة مراجعة نهائيًا."); }
  }
  deps.progress("تجميع النتيجة الموحدة");
  const text = await deps.synthesize(request, unique, errors);
  if (!text.trim()) throw new Error("لم يُرجع المنسق نتيجة؛ لم يُعلن نجاح المهمة.");
  return { text, experts: selected.map((expert) => expert.id), errors, reviewed };
}
