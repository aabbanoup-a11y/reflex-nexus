import { z } from "zod";
import { MANAGER_ID, MANAGER_LABEL, NET_MODELS } from "./models30";
import { loadConsentedMemoryContext } from "./memory.functions";
import { getCapability } from "@/core/capability-registry";
import { executeCapability, executeCapabilityText, type CapabilityExecution } from "@/core/capability-executor";
import type { CapabilityContext } from "./capability-runtime.server";

export const NetworkTurnInput = z.object({
  accessToken: z.string().min(20).max(4096),
  model: z.string().min(1).max(160),
  thread: z.array(z.object({ who: z.string().max(160), text: z.string().max(20000) })).max(200),
  mode: z.enum(["execute", "opinion"]).default("execute"),
});
export type NetworkTurnInput = z.infer<typeof NetworkTurnInput>;
export type ToolEvent = { tool: string; ok: boolean; text: string; link?: string | undefined; shot?: string | undefined };
export type TurnReply = { model: string; text: string; tools: ToolEvent[]; usedModel: string };
export type AgentContext = Omit<CapabilityContext, "actor" | "modelCall" | "approvedCapabilities">;

function capabilityInstructions(me: string, memory: string, manager: boolean, tools: ReturnType<typeof import("@/core/capability-registry").discoverCapabilities>) {
  const definitions = tools.map((capability) =>
    `${capability.id} (${capability.kind}, ${capability.risk}, ${capability.status}, v${capability.version})\n${capability.description}\nالمدخلات: ${JSON.stringify(capability.inputSchema)}`,
  ).join("\n\n");
  return `${manager ? `أنت ${MANAGER_LABEL} ومنسق شبكة النماذج.` : `أنت "${me}" ضمن شبكة نماذج AbanoubAI.`}
الذاكرة المشتركة المصرح بها من أبانوب:
${memory}
رد بالعربية المصرية، مختصرًا وعمليًا، دون Markdown. المحادثة المشتركة أدناه تتضمن ردود أبانوب والنماذج.
كل أداة تُطلب فقط بهذه الصيغة في سطر مستقل:
[[CAPABILITY:tool.id|{"input":"value"}]]
لا تستخدم أي وسوم قديمة مثل PHONE أو GH_WRITE أو DB_READ. لا تدّع نجاح أداة؛ نظام التنفيذ يضيف التقرير الموثق بعد النتيجة.
الأدوات الحساسة أو المدمرة لا تُنفذ من نص النموذج؛ تتطلب تأكيدًا مباشرًا من المستخدم عبر مسار التنفيذ المؤكد.
استخدم tool.discover عندما لا تعرف معرف الأداة أو مخططها. إذا لم توجد الأداة استخدم tool.draft لإنشاء مسودة معزولة؛ المسودة ليست قابلة للتنفيذ ولا تتحول إلى implemented تلقائيًا.
الأدوات المتاحة ومخططاتها الحقيقية:
${definitions}`;
}

function executionEvent(execution: CapabilityExecution): ToolEvent {
  const stageText = execution.stages.map((item) => `${item.name}:${item.status}`).join(" → ");
  return {
    tool: execution.id,
    ok: execution.status === "succeeded",
    text: `${execution.output}\n${stageText}`,
    ...(execution.link ? { link: execution.link } : {}),
    ...(execution.shot ? { shot: execution.shot } : {}),
  };
}

function deterministicPhoneCall(request: string) {
  const text = request.trim();
  const url = text.match(/https?:\/\/\S+|www\.\S+/i)?.[0]?.replace(/[،.,)]+$/g, "");
  if (url && /(افتح|شغل|اذهب|رابط|open|go)/i.test(text)) {
    return `[[CAPABILITY:phone.command|${JSON.stringify({ kind: "open_url", payload: { url: url.startsWith("www.") ? `https://${url}` : url } })}]]`;
  }
  if (!/(افتح|شغل|شغّل|open|launch)/i.test(text)) return "";
  const app = text.match(/(يوتيوب|youtube|كروم|chrome|واتساب|whatsapp|تليجرام|telegram|جيميل|gmail|الإعدادات|settings)/i)?.[0];
  if (!app) return "";
  const packages: Record<string, string> = {
    youtube: "com.google.android.youtube", "يوتيوب": "com.google.android.youtube",
    chrome: "com.android.chrome", "كروم": "com.android.chrome",
    whatsapp: "com.whatsapp", "واتساب": "com.whatsapp", telegram: "org.telegram.messenger", "تليجرام": "org.telegram.messenger",
    gmail: "com.google.android.gm", "جيميل": "com.google.android.gm", settings: "com.android.settings", "الإعدادات": "com.android.settings",
  };
  return `[[CAPABILITY:phone.command|${JSON.stringify({ kind: "open_app", payload: { package: packages[app.toLowerCase()] ?? app } })}]]`;
}

async function recordAudits(context: AgentContext, actor: string, executions: CapabilityExecution[]) {
  for (const execution of executions) {
    const { error } = await context.supabase.from("ai_runs").insert({
      user_id: context.userId,
      agent_kind: "capability",
      agent_key: execution.id,
      agent_name: actor,
      model: execution.id,
      prompt: "Central capability execution; input intentionally omitted from audit text.",
      reply: execution.output.slice(0, 4000),
      status: execution.status,
    });
    if (error) console.error("capability audit failed", execution.id, error.message);
  }
}

export async function runNetworkTurn(rawData: unknown, context: AgentContext): Promise<TurnReply> {
  const data = NetworkTurnInput.parse(rawData);
  const n = await import("./network.server");
  await import("./capability-runtime.server");
  const { discoverCapabilities } = await import("@/core/capability-registry");
  const modelCall = (id: string, system: string, messages: { role: "user" | "assistant"; content: string }[]) =>
    n.callModel(id, system, messages, context.accessToken);
  if (!n.knownModel(data.model)) throw new Error("نموذج غير معروف");
  const isManager = data.model === MANAGER_ID;
  const me = isManager ? { label: MANAGER_LABEL } : NET_MODELS.find((model) => model.id === data.model)!;
  const memoryText = await loadConsentedMemoryContext(context.supabase, context.userId);
  const { data: rows, error: threadError } = await context.supabase
    .from("network_messages").select("who,content,created_at").eq("user_id", context.userId)
    .order("created_at", { ascending: false }).limit(40);
  if (threadError) throw new Error(threadError.message);
  const dbThread = (rows ?? []).reverse().map((row: any) => ({
    who: row.who === "me" ? "me" : (NET_MODELS.find((model) => model.id === row.who)?.label ?? row.who),
    text: row.content,
  }));
  const lastClient = data.thread[data.thread.length - 1];
  const base = dbThread.length ? dbThread : [...data.thread];
  if (lastClient && !base.some((item: { who: string; text: string }) => item.text === lastClient.text)) base.push(lastClient);
  const { data: devices } = await context.supabase
    .from("companion_devices").select("id,device_name,platform,status,last_seen_at").eq("user_id", context.userId).limit(5);
  const { data: events } = await context.supabase
    .from("companion_events").select("event_type,message,created_at").eq("user_id", context.userId)
    .order("created_at", { ascending: false }).limit(8);
  const deviceInfo = devices?.length
    ? `الأجهزة: ${devices.map((device: any) => `${device.device_name} (${device.status})`).join("؛ ")}\n${(events ?? []).map((event: any) => `${event.event_type}: ${(event.message ?? "").slice(0, 300)}`).join("\n")}`
    : "لا يوجد جهاز مرتبط حاليًا.";
  const transcript = base.slice(-30).map((item: { who: string; text: string }) => `${item.who === "me" ? "أبانوب" : item.who}: ${item.text.slice(0, 2500)}`).join("\n\n");
  const messages = [{ role: "user" as const, content: `المحادثة المشتركة:\n${transcript}\n\nدورك الآن يا ${me.label}.` }];
  const instructions = capabilityInstructions(me.label, `${memoryText}\n${deviceInfo}`, isManager, discoverCapabilities());
  const fallbacks = ["cf/@cf/meta/llama-3.3-70b-instruct-fp8-fast", "google/gemini-3.8-flash", "openai/chat-latest", "anthropic/claude-haiku-4-5"];
  let used = isManager ? fallbacks[0]! : data.model;
  let text = "";
  let recovered = false;
  for (const candidate of [used, ...fallbacks]) {
    if (candidate !== used && recovered) break;
    try {
      used = candidate;
      text = await modelCall(candidate, instructions, messages);
      recovered = true;
      break;
    } catch (error) {
      console.error("model failed", candidate, error);
    }
  }
  if (!recovered) throw new Error("تعذر الاتصال بالمصادر السحابية الآن؛ لم تُنفذ أي أداة.");
  if (data.mode === "opinion") {
    return { model: data.model, usedModel: used, text: text.replace(/\[\[[\s\S]*?\]\]/g, "").trim(), tools: [] };
  }

  const inferred = deterministicPhoneCall(lastClient?.text ?? "");
  if (inferred && !text.includes("[[CAPABILITY:phone.command|")) text = `${text.trim()}\n${inferred}`;
  const { clean, executions } = await executeCapabilityText(text, {
    supabase: context.supabase,
    userId: context.userId,
    accessToken: context.accessToken,
    actor: me.label,
    modelCall,
  });
  await recordAudits(context, me.label, executions);
  const tools = executions.map(executionEvent);
  const legacyTags = [...clean.matchAll(/\[\[([A-Z][A-Z0-9_]*)(?::[^\]]*)?\]\]/g)].map((match) => match[1] ?? "UNKNOWN");
  for (const tag of new Set(legacyTags)) tools.push({ tool: tag, ok: false, text: "وسم قديم أو غير مدعوم؛ استخدم CAPABILITY وtool.discover" });
  const reports = executions.map((execution) => `${execution.id}: ${execution.status === "succeeded" ? "تم التحقق من النجاح" : execution.status === "unsupported" ? "غير مدعومة" : "لم تنجح"} — ${execution.output}`);
  const finalText = [clean.replace(/\[\[[\s\S]*?\]\]/g, "").trim(), reports.length ? `تقرير التنفيذ الموثق:\n${reports.join("\n")}` : ""].filter(Boolean).join("\n\n");
  return { model: data.model, usedModel: used, text: finalText, tools };
}

export async function executeConfirmedCapability(raw: unknown, context: AgentContext): Promise<CapabilityExecution> {
  const input = z.object({
    id: z.string().min(3).max(160),
    input: z.unknown().default({}),
    confirmation: z.string().max(240).default(""),
  }).parse(raw);
  await import("./capability-runtime.server");
  const definition = getCapability(input.id);
  if (!definition) return executeCapability(input.id, input.input, { ...context, actor: "native-client", modelCall: async () => { throw new Error("Model calls are unavailable here"); } });
  if (definition.risk !== "safe" && input.confirmation !== `I approve ${input.id}`) {
    return {
      id: input.id,
      status: "failed",
      output: `التأكيد المطلوب هو: I approve ${input.id}`,
      stages: [
        { name: "plan", status: "completed", detail: "تم اختيار القدرة" },
        { name: "validate", status: "failed", detail: "لم يقدم المستخدم الموافقة الصريحة المطلوبة" },
        { name: "report", status: "completed", detail: "لم يبدأ التنفيذ" },
      ],
    };
  }
  const execution = await executeCapability(input.id, input.input, {
    ...context,
    actor: "confirmed-user",
    approvedCapabilities: [input.id],
    modelCall: async () => { throw new Error("Model-to-model calls require the turn endpoint"); },
  });
  await recordAudits(context, "confirmed-user", [execution]);
  return execution;
}
