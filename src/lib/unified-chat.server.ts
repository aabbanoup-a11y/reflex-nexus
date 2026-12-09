import { orchestrate, type Expert } from "@/core/orchestrator";
import { discoverCapabilities } from "@/core/capability-registry";
import { executeCapabilityText, parseCapabilityCalls } from "@/core/capability-executor";
import type { ChatAttachment } from "@/core/orchestrator";
import type { RequestAuth } from "./request-auth.server";
import { loadConsentedMemoryContext } from "./memory.functions";
import { modelOrderForTask, rotateModelOrder, routeTask, type TaskTier } from "@/core/task-routing";

type Progress = (stage: string) => void;
type ModelPart = { kind: "image" | "file"; url: string; mime: string; name: string };

function encodeBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

async function configuredModels(tier: TaskTier) {
  const { integrationStatus } = await import("./network.server");
  const ready = integrationStatus();
  return modelOrderForTask(tier).filter((id) => {
    if (id.startsWith("cf/")) return ready.models.cloudflare;
    if (id.startsWith("google/")) return ready.models.google;
    if (id.startsWith("openai/")) return ready.models.openai;
    if (id.startsWith("anthropic/")) return ready.models.anthropic;
    return false;
  });
}

async function callLovableGateway(instructions: string, input: string, parts: ModelPart[], context: RequestAuth) {
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) throw new Error("اتصال Supabase غير مضبوط على الخادم.");
  const images = parts.filter((part) => part.kind === "image");
  const unsupported = parts.filter((part) => part.kind !== "image");
  if (unsupported.length) throw new Error("المزود الاحتياطي الحالي يعالج الصور فقط. ملفات PDF والفيديو والصوت تحتاج مزودًا متعدد الوسائط مضبوطًا على الخادم.");
  const baseUrl = url.endsWith("/") ? url.slice(0, -1) : url;
  const response = await fetch(`${baseUrl}/functions/v1/reflex-nexus-chat`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${context.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      system: instructions,
      message: input.slice(0, 11000),
      history: [],
      attachments: images.map((part) => ({ name: part.name, mime: part.mime, dataUrl: part.url })),
    }),
    signal: AbortSignal.timeout(90000),
  });
  const payload = await response.json().catch(() => ({})) as { answer?: string; error?: string };
  if (!response.ok || !payload.answer?.trim()) {
    throw new Error(payload.error || `تعذر تشغيل بوابة النماذج الاحتياطية (HTTP ${response.status}).`);
  }
  return payload.answer.trim();
}

export async function modelText(
  instructions: string,
  input: string,
  parts: ModelPart[] = [],
  context?: RequestAuth,
  tier?: TaskTier,
  participantSlot = 0,
) {
  const route = tier ?? routeTask(input, {
    image: parts.some((part) => part.mime.startsWith("image/")),
    document: parts.some((part) => part.mime === "application/pdf"),
    audio: parts.some((part) => part.mime.startsWith("audio/")),
    video: parts.some((part) => part.mime.startsWith("video/")),
  });
  const candidates = rotateModelOrder(await configuredModels(route), participantSlot);
  const { callModel } = await import("./network.server");
  const failures: string[] = [];
  for (const model of candidates) {
    try {
      return await callModel(model, instructions, [{ role: "user", content: input }], undefined, parts);
    } catch (error) {
      failures.push(`${model}: ${error instanceof Error ? error.message.slice(0, 180) : "فشل المزود"}`);
    }
  }
  if (context) {
    try {
      return await callLovableGateway(instructions, input, parts, context);
    } catch (error) {
      failures.push(`بوابة Supabase: ${error instanceof Error ? error.message.slice(0, 240) : "فشل المزود"}`);
    }
  }
  if (!failures.length) throw new Error("لا يوجد مزود نموذج متاح لهذه المهمة؛ لم يبدأ استدعاء نموذج.");
  throw new Error(`فشلت النماذج المتاحة بالتتابع: ${failures.join(" | ")}`);
}

export function diagnostic(error: unknown) {
  return error instanceof Error ? error.message.slice(0, 600) : "تعذر إكمال الرد؛ لم يُعلن نجاح المهمة.";
}

async function loadAttachmentParts(attachments: ChatAttachment[], context: RequestAuth) {
  if (attachments.length > 10) throw new Error("يمكن معالجة 10 مرفقات كحد أقصى في الرسالة الواحدة.");
  const parts: ModelPart[] = [];
  const extractedText: string[] = [];
  for (const attachment of attachments) {
    if (!attachment.path.startsWith(`u/${context.userId}/`) || attachment.path.includes("..") || attachment.path.includes("\\\\")) {
      throw new Error("مسار مرفق غير مصرح به لهذا الحساب.");
    }
    const mime = attachment.mime.toLowerCase();
    const supportedImage = ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(mime);
    const supported = supportedImage || mime.startsWith("video/") || mime.startsWith("audio/") || mime === "application/pdf" || mime === "text/plain";
    if (!supported) throw new Error(`نوع المرفق غير مدعوم: ${attachment.name}`);
    const { data: blob, error } = await context.supabase.storage.from("artifacts").download(attachment.path);
    if (error || !blob) throw new Error(`تعذر قراءة المرفق ${attachment.name}. تحقق من صلاحية الملف.`);
    if (blob.size > 20 * 1024 * 1024) throw new Error(`المرفق ${attachment.name} يتجاوز حد التحليل البالغ 20 ميجابايت.`);
    if (mime === "text/plain") {
      extractedText.push(`[محتوى الملف ${attachment.name}]\n${(await blob.text()).slice(0, 30000)}`);
      continue;
    }
    const dataUrl = `data:${mime};base64,${encodeBase64(await blob.arrayBuffer())}`;
    parts.push({ kind: mime.startsWith("image/") ? "image" : "file", url: dataUrl, mime, name: attachment.name });
  }
  return { parts, extractedText };
}

export async function runUnifiedChat(message: string, attachments: ChatAttachment[], context: RequestAuth, progress: Progress) {
  await import("./capability-runtime.server");
  const [{ parts, extractedText }, employees, history, memory] = await Promise.all([
    loadAttachmentParts(attachments, context),
    context.supabase.from("employees").select("id,department_name,role_description").eq("lifecycle_status", "ACTIVE").order("code").limit(200),
    context.supabase.from("network_messages").select("who,content").eq("user_id", context.userId).order("created_at", { ascending: false }).limit(24),
    loadConsentedMemoryContext(context.supabase, context.userId),
  ]);
  if (history.error) throw new Error("تعذر قراءة المحادثة من حسابك.");
  // Employee rows are temporary role/persona templates only. Their saved model assignment is ignored.
  // Every configured AI provider may take any selected role for this request.
  const roster: Expert[] = employees.error ? [] : (employees.data ?? []).map((employee) => ({ id: employee.id, department: employee.department_name ?? "عام", job_title: employee.role_description ?? "خبير" }));
  const attachmentText = extractedText.join("\n\n").slice(0, 1500);
  const transcript = (history.data ?? []).slice(0, 8).reverse().map((row) => `${row.who === "me" ? "المستخدم" : "المساعد"}: ${row.content.slice(0, 360)}`).join("\n");
  const shared = `الطلب الحالي: ${message.slice(0, 8000)}\nالذاكرة ذات الصلة: ${memory.slice(0, 1000)}\nسياق سابق: ${transcript.slice(-1800)}\n${attachmentText}`.slice(0, 11000);
  const noTools = "أنت مساعد متخصص مؤقت. يتم تحديد الدور حسب المهمة الحالية فقط، ولا يوجد نموذج مرتبط دائمًا بموظف أو دور. لا تُصدر أوامر أدوات ولا تدّع تنفيذ عمليات خارجية. اذكر الأدلة والافتراضات ومواطن عدم اليقين.";
  const routing = routeTask(message, {
    image: parts.some((part) => part.kind === "image"),
    document: parts.some((part) => part.mime === "application/pdf"),
    audio: attachments.some((part) => part.mime.startsWith("audio/")),
    video: attachments.some((part) => part.mime.startsWith("video/")),
  });
  // Do not invent a multi-model review when only one configured model (or the
  // single Supabase gateway fallback) is available for this task.
  const independentModelCapacity = Math.max(1, (await configuredModels(routing)).length);
  const result = await orchestrate(message, roster, {
    progress,
    plan: async (request, team) => {
      const compactRoster = team.map((expert, index) => `${index}|${expert.department.slice(0, 14)}|${expert.job_title.slice(0, 22)}`).join("\\n");
      const participantLimit = Math.max(1, Math.min(3, independentModelCapacity, team.length));
      const rounds = routing === "complex" || routing === "code" || routing === "complex-code" ? 2 : 1;
      const reviewEnabled = participantLimit > 1;
      const plannerInstruction = `أنت منسق مؤقت. اختر من 1 إلى ${participantLimit} تخصصات من القائمة بحسب رسالة المستخدم. لا تتجاوز ${participantLimit}. هذه ملفات أدوار وليست تعيينات دائمة؛ لا تربط أي تخصص بنموذج بعينه. اختر review=${reviewEnabled}. أخرج JSON فقط بالشكل: {"experts":[0],"review":${reviewEnabled},"rounds":1}. لا تختر فهرسًا غير موجود.`;
      const output = await modelText(
        plannerInstruction,
        `الطلب: ${request.slice(0, 2500)}\\nقائمة ملفات الأدوار (فهرس|قسم|وصف):\\n${compactRoster}\\nعدد جولات المناظرة: ${rounds}\\nالمرفقات: ${attachments.map((a) => a.name).join("، ")}`,
        parts, context, routing, 0,
      );
      let plan: { experts?: unknown[] } = {};
      try {
        plan = JSON.parse(output.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")) as { experts?: unknown[] };
      } catch {
        // Use valid roster entries rather than failing a chat because a small model returned malformed JSON.
      }
      const experts = (plan.experts ?? [])
        .map((value) => typeof value === "number" && Number.isInteger(value) ? team[value]?.id : undefined)
        .filter((id): id is string => Boolean(id));
      const uniqueExperts = [...new Set(experts)].slice(0, participantLimit);
      // If planner JSON is malformed, use only the participant capacity actually available.
      const safeSelection = uniqueExperts.length
        ? uniqueExperts
        : team.slice(0, participantLimit).map((expert) => expert.id);
      return {
        experts: safeSelection,
        review: reviewEnabled && safeSelection.length > 1,
        rounds: safeSelection.length > 1 ? rounds : 1,
      };
    },
    ask: (expert, _request, slot) => modelText(
      `${noTools}\nأنت الآن تتقمص مؤقتًا هذا التخصص بحسب الطلب الحالي: ${expert.department} / ${expert.job_title}. لا تكشف هذا التعيين للمستخدم. حلل المطلوب من زاوية اختصاصك، وقدّم إجابة مستقلة مع أدلة وافتراضات واضحة.`,
      shared, parts, context, routing, slot + 1,
    ),
    review: async (_request, responses, round) => {
      const prior = `${shared}\nالمسودات المستقلة:\n${responses.join("\n\n")}\nرقم جولة المراجعة: ${round + 1}.`;
      const challenge = await modelText(
        `${noTools} أنت الآن المعارض المستقل. ابحث عن الخطأ أو النقص أو الافتراض غير المثبت، وقدم أقوى اعتراض محدد. لا تعارض لمجرد المعارضة؛ إذا كانت المسودات سليمة، اكتب بوضوح أنه لا يوجد تعارض جوهري.`,
        prior, parts, context, routing, 3 + round * 2,
      );
      const rebuttal = await modelText(
        `${noTools} أنت الآن المجيب عن الاعتراض. افحص الاعتراض بموضوعية، اقبل الصحيح منه، صحح ما يلزم، واذكر ما بقي غير محسوم. لا تدافع عن مسودة خاطئة.`,
        `${prior}\nالاعتراض المطلوب الرد عليه:\n${challenge}`,
        parts, context, routing, 4 + round * 2,
      );
      return `مراجعة الجولة ${round + 1}:\nالاعتراض: ${challenge}\nالرد والتصحيح: ${rebuttal}`;
    },
    synthesize: (_request, responses, errors) => modelText(
      `أنت المراجع النهائي. قدّم ردًا عربيًا واحدًا للمستخدم فقط. اجمع ما ثبت، عالج الاعتراضات، افصل الحقائق عن الافتراضات، واذكر عدم اليقين إن بقي. لا تعرض أسماء النماذج أو الموظفين أو الأدوار الداخلية أو سجل المناظرة. لا تدّع تنفيذ أداة قبل نتيجة موثقة. اطلب الأدوات بصيغة [[CAPABILITY:tool.id|{"key":"value"}]] في سطر مستقل. العمليات الحساسة تحتاج موافقة المستخدم. الأدوات المتاحة فعليًا: ${JSON.stringify(discoverCapabilities())}`,
      `${shared}\nالمسودات والاعتراضات والردود:\n${responses.join("\n\n")}\nالقيود: ${errors.join("؛ ")}`,
      parts, context, routing, 7,
    ),
  });
  progress("التحقق من الأدوات والنتيجة");
  const calls = parseCapabilityCalls(result.text);
  const execution = await executeCapabilityText(result.text, { ...context, actor: "AbanoubAI orchestrator", modelCall: (_id: string, system: string, messages: { content: string }[]) => modelText(system, messages.map((m) => m.content).join("\n"), [], context) }, 4);
  const tools = execution.executions.map((item) => ({ tool: item.id, ok: item.status === "succeeded", text: item.output, ...(item.link ? { link: item.link } : {}) }));
  const text = calls.length ? tools.map((tool) => `${tool.ok ? "تم التحقق" : "لم ينفذ"} — ${tool.tool}: ${tool.text}`).join("\n\n") : execution.clean;
  return { text: text || "لم يُرجع التنفيذ نتيجة قابلة للتحقق.", tools, errors: result.errors, expertCount: result.experts.length, reviewed: result.reviewed, rosterAvailable: roster.length };
}
