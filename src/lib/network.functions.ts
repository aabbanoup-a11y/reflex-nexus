import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { requireCloudAuth } from "@/integrations/supabase/runtime-auth";
import { z } from "zod";
import { MANAGER_ID, MANAGER_LABEL, NET_MODELS, REPOS } from "./models30";
import { loadConsentedMemoryContext } from "./memory.functions";
import { discoverCapabilities } from "@/core/capability-registry";
import { executeCapabilityText, type CapabilityExecution } from "@/core/capability-executor";

const Turn = z.object({
  accessToken: z.string().min(20).max(4096),
  model: z.string().min(1),
  thread: z.array(z.object({ who: z.string(), text: z.string() })).max(200),
  mode: z.enum(["execute", "opinion"]).default("execute"),
});

export type ToolEvent = { tool: string; ok: boolean; text: string; link?: string | undefined; shot?: string | undefined };
export type TurnReply = { model: string; text: string; tools: ToolEvent[]; usedModel: string };

function capabilityInstructions(me: string, memory: string, manager: boolean) {
  const tools = discoverCapabilities().map((capability) =>
    `${capability.id} (${capability.kind}, ${capability.risk}, ${capability.status}, v${capability.version})\n${capability.description}\nالمدخلات: ${JSON.stringify(capability.inputSchema)}`,
  ).join("\n\n");
  return `${manager ? `أنت ${MANAGER_LABEL} ومنسق شبكة النماذج.` : `أنت "${me}" ضمن شبكة نماذج AbanoubAI.`}
الذاكرة المشتركة المصرح بها من أبانوب:
${memory}
رد بالعربية المصرية، مختصرًا وعمليًا، دون Markdown. المحادثة المشتركة أدناه تتضمن ردود أبانوب والنماذج.
كل أداة تُطلب فقط بهذه الصيغة في سطر مستقل:
[[CAPABILITY:tool.id|{"input":"value"}]]
لا تستخدم أي وسوم قديمة مثل PHONE أو GH_WRITE أو DB_READ. لا تدّع نجاح أداة؛ نظام التنفيذ يضيف التقرير الموثق بعد النتيجة.
استخدم tool.discover عندما لا تعرف معرف الأداة أو مخططها. إذا لم توجد الأداة استخدم tool.draft لإنشاء مسودة معزولة؛ المسودة ليست قابلة للتنفيذ ولا تتحول إلى implemented تلقائيًا.
الأدوات المتاحة ومخططاتها الحقيقية:
${tools}`;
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

async function createUserContext(accessToken: string) {
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["SUPABASE_ANON_KEY"];
  if (!url || !key) throw new Error("Supabase server connection is not configured");

  const userClient = createClient<Database>(url, key, {
    global: {
      fetch: (input, init) => {
        const headers = new Headers(
          typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
        );
        if (init?.headers) new Headers(init.headers).forEach((value, name) => headers.set(name, value));
        headers.set("apikey", key);
        headers.set("Authorization", `Bearer ${accessToken}`);
        return fetch(input, { ...init, headers });
      },
    },
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await userClient.auth.getUser(accessToken);
  if (error || !data.user) throw new Error("Unauthorized");
  return { supabase: userClient, userId: data.user.id, accessToken };
}

export const networkTurn = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => Turn.parse(input))
  .handler(async ({ data }): Promise<TurnReply> => {
    const context = await createUserContext(data.accessToken);
    const n = await import("./network.server");
    // Importing the runtime registers exactly the same executable registry for every model.
    await import("./capability-runtime.server");
    const modelCall = (id: string, system: string, messages: { role: "user" | "assistant"; content: string }[]) =>
      n.callModel(id, system, messages, context.accessToken);
    if (!n.knownModel(data.model)) throw new Error("نموذج غير معروف");
    const isManager = data.model === MANAGER_ID;
    const me = isManager ? { label: MANAGER_LABEL } : NET_MODELS.find((model) => model.id === data.model)!;
    const memoryText = await loadConsentedMemoryContext(context.supabase, context.userId);
    const { data: rows } = await context.supabase
      .from("network_messages").select("who,content,created_at").eq("user_id", context.userId)
      .order("created_at", { ascending: false }).limit(40);
    const dbThread = (rows ?? []).reverse().map((row) => ({
      who: row.who === "me" ? "me" : (NET_MODELS.find((model) => model.id === row.who)?.label ?? row.who),
      text: row.content,
    }));
    const lastClient = data.thread[data.thread.length - 1];
    const base = dbThread.length ? dbThread : [...data.thread];
    if (lastClient && !base.some((item) => item.text === lastClient.text)) base.push(lastClient);
    const { data: devices } = await context.supabase
      .from("companion_devices").select("id,device_name,platform,status,last_seen_at").eq("user_id", context.userId).limit(5);
    const { data: events } = await context.supabase
      .from("companion_events").select("event_type,message,created_at").eq("user_id", context.userId)
      .order("created_at", { ascending: false }).limit(8);
    const deviceInfo = devices?.length
      ? `الأجهزة: ${devices.map((device) => `${device.device_name} (${device.status})`).join("؛ ")}\n${(events ?? []).map((event) => `${event.event_type}: ${(event.message ?? "").slice(0, 300)}`).join("\n")}`
      : "لا يوجد جهاز مرتبط حاليًا.";
    const transcript = base.slice(-30).map((item) => `${item.who === "me" ? "أبانوب" : item.who}: ${item.text.slice(0, 2500)}`).join("\n\n");
    const messages = [{ role: "user" as const, content: `المحادثة المشتركة:\n${transcript}\n\nدورك الآن يا ${me.label}.` }];
    const instructions = capabilityInstructions(me.label, `${memoryText}\n${deviceInfo}`, isManager);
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
    const tools = executions.map(executionEvent);
    const legacyTags = [...clean.matchAll(/\[\[([A-Z][A-Z0-9_]*)(?::[^\]]*)?\]\]/g)].map((match) => match[1] ?? "UNKNOWN");
    for (const tag of new Set(legacyTags)) tools.push({ tool: tag, ok: false, text: "وسم قديم أو غير مدعوم؛ استخدم CAPABILITY وtool.discover" });
    const reports = executions.map((execution) => `${execution.id}: ${execution.status === "succeeded" ? "تم التحقق من النجاح" : execution.status === "unsupported" ? "غير مدعومة" : "لم تنجح"} — ${execution.output}`);
    const finalText = [clean.replace(/\[\[[\s\S]*?\]\]/g, "").trim(), reports.length ? `تقرير التنفيذ الموثق:\n${reports.join("\n")}` : ""].filter(Boolean).join("\n\n");
    return { model: data.model, usedModel: used, text: finalText, tools };
  });

export const createDailyReport = createServerFn({ method: "POST" })
  .middleware([requireCloudAuth])
  .handler(async ({ context }) => {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const [{ data: messages }, { data: events }] = await Promise.all([
      context.supabase.from("network_messages").select("who,content,created_at").eq("user_id", context.userId).gte("created_at", since).order("created_at", { ascending: true }).limit(100),
      context.supabase.from("companion_events").select("event_type,message,created_at").eq("user_id", context.userId).gte("created_at", since).order("created_at", { ascending: true }).limit(100),
    ]);
    const lines = (events ?? []).slice(-12).map((event) => `- ${event.event_type}: ${(event.message ?? "").slice(0, 240)}`);
    const content = [
      "تقرير AbanoupAi لآخر 24 ساعة",
      `المحادثات المسجلة: ${messages?.length ?? 0}`,
      `أحداث الهاتف: ${events?.length ?? 0}`,
      `الأخطاء: ${(events ?? []).filter((event) => event.event_type === "error").length}`,
      lines.length ? `آخر الأحداث:\n${lines.join("\n")}` : "لا توجد أحداث هاتف مسجلة.",
    ].join("\n\n");
    const { data, error } = await context.supabase.from("daily_reports").insert({
      user_id: context.userId,
      report_date: new Date().toISOString().slice(0, 10),
      content,
    }).select("id,report_date,content,created_at").single();
    if (error) throw new Error(error.message);
    return data;
  });

export const mergeRepo = createServerFn({ method: "POST" })
  .middleware([requireCloudAuth])
  .inputValidator((input: unknown) => z.object({ repo: z.enum(REPOS) }).parse(input))
  .handler(async ({ data }) => {
    const n = await import("./network.server");
    return { url: await n.ghMerge(data.repo) };
  });
