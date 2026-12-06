import { getCapability, type CapabilityObservation } from "./capability-registry";

export type ExecutionStage = {
  name: "plan" | "validate" | "execute" | "observe" | "verify" | "report";
  status: "completed" | "failed" | "skipped";
  detail: string;
};

export type CapabilityExecution = {
  id: string;
  status: "succeeded" | "failed" | "unsupported";
  output: string;
  link?: string;
  shot?: string;
  stages: ExecutionStage[];
};

const stage = (name: ExecutionStage["name"], status: ExecutionStage["status"], detail: string): ExecutionStage => ({ name, status, detail });

function failure(id: string, status: CapabilityExecution["status"], message: string, stages: ExecutionStage[]): CapabilityExecution {
  return { id, status, output: message, stages: [...stages, stage("report", "completed", "تم تسجيل النتيجة الفعلية")] };
}

export async function executeCapability(id: string, rawInput: unknown, context: unknown): Promise<CapabilityExecution> {
  const stages: ExecutionStage[] = [stage("plan", "completed", `تم اختيار ${id}`)];
  const capability = getCapability(id);
  if (!capability) return failure(id, "unsupported", `لا توجد أداة مسجلة باسم ${id}`, [...stages, stage("validate", "failed", "الأداة مفقودة")]);

  const parsed = capability.inputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return failure(id, "failed", "مدخلات الأداة غير صالحة", [...stages, stage("validate", "failed", parsed.error.issues.map((issue) => issue.message).join("؛ ").slice(0, 500))]);
  }
  const executionContext = (context ?? {}) as { userId?: string; approvedCapabilities?: string[]; claims?: { is_anonymous?: boolean } };
  const privilegedIntegration = capability.permissions.some((permission) =>
    permission.startsWith("github:") ||
    (permission.startsWith("cloudflare:") && permission !== "cloudflare:browser") ||
    permission.startsWith("supabase:admin")
  );
  if (privilegedIntegration && executionContext.claims?.is_anonymous === true) {
    return failure(id, "failed", "هذا التكامل يستخدم مفاتيح خادم خاصة؛ جلسة الضيف العامة لا تملك صلاحية الوصول. يلزم ربط هذا الجهاز ومنحه إذنًا محددًا أولًا.", [...stages, stage("validate", "failed", "الجهاز غير مربوط بصلاحية تكامل خاصة")]);
  }
  if (privilegedIntegration && !executionContext.approvedCapabilities?.includes(id)) {
    return failure(id, "failed", "يلزم منح موافقة صريحة ومحددة لهذا التكامل قبل التنفيذ.", [...stages, stage("validate", "failed", "موافقة التكامل غير موجودة")]);
  }
  if (!executionContext.userId) {
    return failure(id, "failed", "مطلوب حساب مصادق عليه لتنفيذ القدرة", [...stages, stage("validate", "failed", "لا توجد هوية مستخدم")]);
  }
  if (capability.risk !== "safe" && !executionContext.approvedCapabilities?.includes(id)) {
    return failure(id, "failed", `القدرة ${id} تحتاج موافقة صريحة من المستخدم قبل التنفيذ`, [...stages, stage("validate", "failed", "الموافقة مطلوبة")]);
  }
  stages.push(stage("validate", "completed", "المدخلات والهوية والصلاحيات والموافقة المطلوبة صالحة"));

  let observation: CapabilityObservation;
  try {
    observation = await capability.handler(parsed.data, context);
    stages.push(stage("execute", "completed", "عاد المعالج بنتيجة"));
  } catch (error) {
    return failure(id, "failed", error instanceof Error ? error.message : String(error), [...stages, stage("execute", "failed", "فشل المعالج")]);
  }

  if (!observation || typeof observation.output !== "string") {
    return failure(id, "failed", "المعالج لم يُعد نتيجة قابلة للملاحظة", [...stages, stage("observe", "failed", "لا توجد نتيجة")]);
  }
  stages.push(stage("observe", "completed", observation.output.slice(0, 500)));
  if (observation.verified !== true) {
    return failure(id, "failed", observation.verification || "لم يتم التحقق من نتيجة التنفيذ", [...stages, stage("verify", "failed", "لا يوجد تأكيد تنفيذ حقيقي")]);
  }
  stages.push(stage("verify", "completed", observation.verification));
  return {
    id,
    status: "succeeded",
    output: observation.output,
    ...(observation.link ? { link: observation.link } : {}),
    ...(observation.shot ? { shot: observation.shot } : {}),
    stages: [...stages, stage("report", "completed", "تم توثيق نتيجة موثقة")],
  };
}

export type ParsedCapabilityCall = { id: string; input: unknown; raw: string };

export function parseCapabilityCalls(text: string): ParsedCapabilityCall[] {
  const calls: ParsedCapabilityCall[] = [];
  for (const match of text.matchAll(/\[\[CAPABILITY:\s*([a-z0-9._-]+)\s*(?:\|([\s\S]*?))?\]\]/gi)) {
    const raw = match[0];
    const id = (match[1] ?? "").toLowerCase();
    const json = (match[2] ?? "{}").trim() || "{}";
    let input: unknown;
    try {
      input = JSON.parse(json);
    } catch {
      input = { __invalidJson: json };
    }
    calls.push({ id, input, raw });
  }
  return calls;
}

export async function executeCapabilityText(text: string, context: unknown, limit = 12) {
  const calls = parseCapabilityCalls(text).slice(0, limit);
  const executions: CapabilityExecution[] = [];
  for (const call of calls) executions.push(await executeCapability(call.id, call.input, context));
  const clean = text.replace(/\[\[CAPABILITY:[\s\S]*?\]\]/gi, "").trim();
  return { clean, executions };
}
