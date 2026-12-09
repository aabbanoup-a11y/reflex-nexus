import { orchestrate, type Expert } from "@/core/orchestrator";
import { discoverCapabilities } from "@/core/capability-registry";
import { executeCapabilityText, parseCapabilityCalls } from "@/core/capability-executor";
import type { ChatAttachment } from "@/core/orchestrator";
import type { RequestAuth } from "./request-auth.server";
import { loadConsentedMemoryContext } from "./memory.functions";

type Progress = (stage: string) => void;
type ModelPart = { kind: "image" | "file"; url: string; mime: string; name: string };

function encodeBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

function configuredModels(hasImage: boolean, hasDocument: boolean, hasVideo: boolean) {
  return import("./network.server").then(({ integrationStatus }) => {
    const ready = integrationStatus();
    const candidates: string[] = [];
    if (hasVideo) {
      if (ready.models.google) candidates.push("google/gemini-2.5-flash");
      return candidates;
    }
    if (hasImage || hasDocument) {
      if (ready.models.google) candidates.push("google/gemini-2.5-flash");
      if (ready.models.anthropic) candidates.push("anthropic/claude-3-5-haiku-latest");
      if (hasImage && ready.models.cloudflare) candidates.push("cf/@cf/meta/llama-3.2-11b-vision-instruct");
      if (hasImage && ready.models.openai) candidates.push("openai/gpt-4o-mini");
      return candidates;
    }
    if (ready.models.cloudflare) candidates.push("cf/@cf/meta/llama-3.1-8b-instruct-fast");
    if (ready.models.google) candidates.push("google/gemini-2.5-flash");
    if (ready.models.openai) candidates.push("openai/gpt-4o-mini");
    if (ready.models.anthropic) candidates.push("anthropic/claude-3-5-haiku-latest");
    return candidates;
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

export async function modelText(instructions: string, input: string, parts: ModelPart[] = [], context?: RequestAuth) {
  const hasImage = parts.some((part) => part.mime.startsWith("image/"));
  const hasVideo = parts.some((part) => part.mime.startsWith("video/") || part.mime.startsWith("audio/"));
  const hasDocument = parts.some((part) => part.mime === "application/pdf");
  const candidates = await configuredModels(hasImage, hasDocument, hasVideo);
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
  if (!failures.length) {
    throw new Error(hasVideo
      ? "تحليل الفيديو والصوت يحتاج مفتاح Google Gemini مضبوطًا على الخادم."
      : "لا يوجد مزود نموذج سحابي مضبوط. لم يبدأ استدعاء نموذج.");
  }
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
    context.supabase.from("employees").select("id,department_name,role_description,primary_model").eq("lifecycle_status", "ACTIVE").order("code").limit(200),
    context.supabase.from("network_messages").select("who,content").eq("user_id", context.userId).order("created_at", { ascending: false }).limit(24),
    loadConsentedMemoryContext(context.supabase, context.userId),
  ]);
  if (history.error) throw new Error("تعذر قراءة المحادثة من حسابك.");
  const roster: Expert[] = employees.error ? [] : (employees.data ?? []).map((employee) => ({ id: employee.id, department: employee.department_name ?? "عام", job_title: employee.role_description ?? "خبير", ai_model: employee.primary_model ?? null }));
  const attachmentText = extractedText.join("\n\n").slice(0, 1500);
  const transcript = (history.data ?? []).slice(0, 8).reverse().map((row) => `${row.who === "me" ? "المستخدم" : "المساعد"}: ${row.content.slice(0, 360)}`).join("\n");
  const shared = `الطلب الحالي: ${message.slice(0, 8000)}\nالذاكرة ذات الصلة: ${memory.slice(0, 1000)}\nسياق سابق: ${transcript.slice(-1800)}\n${attachmentText}`.slice(0, 11000);
  const noTools = "أنت خبير داخلي. حلل اختصاصك فقط بالعربية. لا تُصدر أوامر أدوات ولا تدّع تنفيذ عمليات خارجية. اذكر التعارضات وعدم اليقين.";
  const result = await orchestrate(message, roster, {
    progress,
    plan: async (request, team) => {
      const compactRoster = team.map((expert, index) => `${index}|${expert.department.slice(0, 12)}|${expert.job_title.slice(0, 18)}`).join("\n");
      const output = await modelText('أنت المنسق. اختر صفرًا إلى ثلاثة أرقام فهرس من القائمة فقط حسب الاختصاص. أخرج JSON فقط: {"experts":[0,1],"review":false}. لا تختر رقمًا غير موجود. اجعل review=true عند وجود تعارض أو حاجة لتدقيق.', `الطلب: ${request.slice(0, 2500)}\nقائمة الخبراء (رقم|قسم|مهمة):\n${compactRoster}\nالمرفقات: ${attachments.map((a) => a.name).join("، ")}`, parts, context);
      const plan = JSON.parse(output.replace(/^\`\`\`(?:json)?\s*/i, "").replace(/\s*\`\`\`$/, "")) as { experts?: unknown[]; review?: boolean };
      const experts = (plan.experts ?? []).map((value) => typeof value === "number" && Number.isInteger(value) ? team[value]?.id : undefined).filter((id): id is string => Boolean(id));
      return { experts, review: plan.review === true };
    },
    ask: (expert) => modelText(`${noTools}\nتخصصك: ${expert.department} / ${expert.job_title}. لا تدّع استخدام نموذج الموظف غير المتحقق منه.`, shared, [], context),
    review: (_request, responses) => modelText(`${noTools} راجع الآراء التالية وحدد التعارض الحقيقي وحله بالدليل أو صرّح بعدم اليقين.`, `${shared}\n${responses.join("\n\n")}`, parts, context),
    synthesize: (_request, responses, errors) => modelText(`أنت AbanoubAI. اعرض جوابًا عربيًا موحدًا، أزل التكرار وعالج التعارضات، لا تعرض قائمة الموظفين. لا تدّع تنفيذ أي أداة قبل نتيجتها. اطلب الأدوات بصيغة [[CAPABILITY:tool.id|{"key":"value"}]] في سطر مستقل. الحساسة تحتاج موافقة المستخدم وليس موافقة النموذج. الأدوات المتاحة فعليًا: ${JSON.stringify(discoverCapabilities())}`, `${shared}\nآراء داخلية:\n${responses.join("\n\n")}\nالقيود: ${errors.join("؛ ")}`, parts, context),
  });
  progress("التحقق من الأدوات والنتيجة");
  const calls = parseCapabilityCalls(result.text);
  const execution = await executeCapabilityText(result.text, { ...context, actor: "AbanoubAI orchestrator", modelCall: (_id: string, system: string, messages: { content: string }[]) => modelText(system, messages.map((m) => m.content).join("\n"), [], context) }, 4);
  const tools = execution.executions.map((item) => ({ tool: item.id, ok: item.status === "succeeded", text: item.output, ...(item.link ? { link: item.link } : {}) }));
  const text = calls.length ? tools.map((tool) => `${tool.ok ? "تم التحقق" : "لم ينفذ"} — ${tool.tool}: ${tool.text}`).join("\n\n") : execution.clean;
  return { text: text || "لم يُرجع التنفيذ نتيجة قابلة للتحقق.", tools, errors: result.errors, expertCount: result.experts.length, reviewed: result.reviewed, rosterAvailable: roster.length };
}
