import { z } from "zod";
import {
  createCapabilityDraft,
  defineCapability,
  discoverCapabilities,
  type CapabilityObservation,
  type JsonSchema,
  type RiskClass,
} from "@/core/capability-registry";
import { expandSkill, AGENT_SKILLS } from "./agent-skills";
import { NET_MODELS, WORK_BRANCH } from "./models30";
import * as network from "./network.server";

export type CapabilityContext = {
  supabase: any;
  userId: string;
  accessToken: string;
  actor: string;
  approvedCapabilities?: string[];
  modelCall: (id: string, system: string, messages: { role: "user" | "assistant"; content: string }[]) => Promise<string>;
};

const objectSchema = { type: "object", additionalProperties: false } as const;
const tests = (id: string) => [
  { id: `${id}.schema`, description: "التحقق من المدخلات" },
  { id: `${id}.execution`, description: "النجاح والفشل والتحقق من النتيجة" },
];

type DefinitionInput = {
  id: string;
  kind?: "tool" | "command" | "skill" | "workflow";
  description: string;
  inputSchema: z.ZodTypeAny;
  inputJsonSchema?: JsonSchema;
  permissions?: string[];
  risk?: RiskClass;
  handler: (input: any, context: CapabilityContext) => Promise<CapabilityObservation>;
};

function capability(definition: DefinitionInput) {
  defineCapability({
    id: definition.id,
    kind: definition.kind ?? "tool",
    description: definition.description,
    inputSchema: definition.inputSchema,
    inputJsonSchema: definition.inputJsonSchema ?? objectSchema,
    permissions: definition.permissions ?? ["authenticated"],
    risk: definition.risk ?? "safe",
    version: "1.0.0",
    tests: tests(definition.id),
    handler: definition.handler as (input: unknown, context: unknown) => Promise<CapabilityObservation>,
  });
}

const verified = (output: string, verification: string, extra: Partial<CapabilityObservation> = {}): CapabilityObservation => ({
  output,
  verified: true,
  verification,
  ...extra,
});

const READ_TABLES = new Set([
  "profiles", "tasks", "mood_checkins", "network_messages", "companion_devices", "companion_commands",
  "companion_events", "daily_reports", "agent_workspace_actions", "scheduled_jobs", "command_catalog", "skill_catalog", "path_catalog",
]);
const WRITE_TABLES = new Set(["tasks", "network_messages", "mood_checkins", "agent_workspace_actions", "scheduled_jobs"]);
const EDITABLE_TABLES = new Set(["tasks", "agent_workspace_actions", "scheduled_jobs"]);

function scopeOwnRows(db: any, table: string, userId: string) {
  if (table === "profiles") return db.eq("id", userId);
  if (["command_catalog", "skill_catalog", "path_catalog"].includes(table)) return db;
  return db.eq("user_id", userId);
}

async function submitPhone(context: CapabilityContext, kind: string, payload: Record<string, unknown>): Promise<CapabilityObservation> {
  const { data: device, error: deviceError } = await context.supabase
    .from("companion_devices").select("id,status").eq("user_id", context.userId).eq("platform", "android")
    .order("last_seen_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
  if (deviceError) throw new Error(deviceError.message);
  if (!device) throw new Error("لا يوجد هاتف مربوط بهذا الحساب");
  const sensitive = new Set(["open_url", "open_settings", "open_camera", "download_file", "speak", "listen", "type_text", "tap_text", "tap_id", "tap_description", "tap_coordinates", "long_press", "swipe", "scroll", "screenshot", "screen_text", "read_screen", "device_inventory", "app_inventory", "app_permissions", "notification_inventory", "file_inventory", "file_read", "open_file", "open_document", "batch", "workflow"]);
  const approvalRequired = sensitive.has(kind);
  const command = {
    device_id: device.id,
    user_id: context.userId,
    kind,
    payload,
    requires_approval: approvalRequired,
    status: approvalRequired ? "queued" : "approved",
    ...(approvalRequired ? {} : { approved_at: new Date().toISOString() }),
  };
  const { data: inserted, error } = await context.supabase.from("companion_commands").insert(command).select("id").single();
  if (error) throw new Error(error.message);
  if (!inserted?.id) throw new Error("لم تُنشأ قيادة هاتف قابلة للتتبع");
  for (let attempt = 0; attempt < 18; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const [{ data: state }, { data: event }] = await Promise.all([
      context.supabase.from("companion_commands").select("status,error").eq("id", inserted.id).eq("user_id", context.userId).maybeSingle(),
      context.supabase.from("companion_events").select("event_type,message").eq("command_id", inserted.id).eq("user_id", context.userId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (state?.status === "succeeded") return verified(event?.message?.slice(0, 12000) || "تم التنفيذ على الهاتف", `أكد الهاتف نجاح الأمر ${inserted.id}`);
    if (["failed", "rejected"].includes(state?.status ?? "")) throw new Error(state?.error || event?.message || "فشل تنفيذ الأمر على الهاتف");
  }
  return { output: `أُرسل الأمر ${inserted.id} ولم تصل نتيجته بعد`, verified: false, verification: "الإرسال ليس إثباتًا للتنفيذ؛ لا تزال النتيجة معلقة" };
}

capability({
  id: "tool.discover",
  description: "يكتشف الأدوات المسجلة ويعيد مخططات المدخلات والصلاحيات والحالة والإصدار.",
  inputSchema: z.object({ query: z.string().max(200).default(""), kind: z.enum(["tool", "command", "skill", "workflow"]).optional() }),
  inputJsonSchema: { ...objectSchema, properties: { query: { type: "string" }, kind: { enum: ["tool", "command", "skill", "workflow"] } } },
  handler: async (input) => verified(JSON.stringify(discoverCapabilities(input.query, input.kind)), "النتيجة مقروءة مباشرة من السجل المركزي"),
});

capability({
  id: "tool.draft",
  description: "ينشئ مسودة أداة معزولة مع اختبارات مطلوبة؛ لا يسجل handler ولا يفعّلها.",
  inputSchema: z.object({ id: z.string().min(3).max(80), kind: z.enum(["tool", "command", "skill", "workflow"]).default("tool"), description: z.string().min(5).max(1000), inputSchema: z.record(z.string(), z.unknown()).optional() }),
  risk: "safe",
  handler: async (input, context) => {
    const draft = createCapabilityDraft({ id: input.id, kind: input.kind, description: input.description, ...(input.inputSchema ? { inputSchema: input.inputSchema } : {}) });
    const { data, error } = await context.supabase.from("agent_workspace_actions").insert({
      user_id: context.userId,
      action_type: "proposal",
      title: `مسودة قدرة: ${draft.id}`,
      content: JSON.stringify(draft),
      status: "proposed",
    }).select("id,status").single();
    if (error) throw new Error(error.message);
    return verified(JSON.stringify({ draft, workspaceId: data.id }), "حُفظت مسودة غير قابلة للتنفيذ في مساحة عمل المستخدم");
  },
});

capability({
  id: "integration.status",
  description: "يعرض تهيئة التكاملات دون كشف قيم الأسرار.",
  inputSchema: z.object({}).strict(),
  handler: async () => verified(JSON.stringify(network.integrationStatus()), "قُرئت أسماء متغيرات البيئة فقط دون قيمها"),
});

capability({
  id: "browser.browse",
  description: "يقرأ صفحة ويب عبر Cloudflare Browser Rendering ويعيد النص ولقطة الشاشة عند توفرها.",
  inputSchema: z.object({ url: z.string().url().max(2000) }),
  inputJsonSchema: { ...objectSchema, required: ["url"], properties: { url: { type: "string", format: "uri" } } },
  permissions: ["authenticated", "cloudflare:browser"],
  handler: async (input) => {
    const page = await network.browse(input.url);
    return { output: page.text || "لم يُستخرج نص من الصفحة", verified: Boolean(page.text || page.shot), verification: page.text || page.shot ? "أعاد Browser Rendering محتوى أو لقطة فعلية" : "لم تُرجع الخدمة محتوى يمكن التحقق منه", ...(page.shot ? { shot: page.shot } : {}) };
  },
});

capability({
  id: "model.ask",
  description: "يرسل سؤالًا إلى نموذج آخر مسجل ويعيد رده الفعلي.",
  inputSchema: z.object({ model: z.string().min(1), question: z.string().min(1).max(8000) }),
  inputJsonSchema: { ...objectSchema, required: ["model", "question"], properties: { model: { type: "string" }, question: { type: "string" } } },
  handler: async (input, context) => {
    if (!network.knownModel(input.model)) throw new Error("النموذج المطلوب غير مسجل");
    const output = await context.modelCall(input.model, `سألك ${context.actor} سؤالًا داخل شبكة AbanoubAI. أجب بالعربية باختصار ولا تدّع تنفيذ أدوات.`, [{ role: "user", content: input.question }]);
    return verified(output, `وصل رد فعلي من ${input.model}`);
  },
});

capability({
  id: "github.read",
  description: `يقرأ ملفًا أو مجلدًا من فرع ${WORK_BRANCH} في مستودع مسموح.`,
  inputSchema: z.object({ repo: z.string().min(3), path: z.string().max(1000).default("") }),
  permissions: ["authenticated", "github:read"],
  handler: async (input) => verified(await network.ghRead(input.repo, input.path), `قُرئ المحتوى من ${input.repo} على ${WORK_BRANCH}`),
});

capability({
  id: "github.write",
  description: `يكتب ملفًا في فرع ${WORK_BRANCH} فقط ولا يدمجه تلقائيًا.`,
  inputSchema: z.object({ repo: z.string().min(3), path: z.string().min(1).max(1000), content: z.string().max(200000) }),
  permissions: ["authenticated", "github:write:work-branch"],
  risk: "sensitive",
  handler: async (input, context) => {
    const link = await network.ghWrite(input.repo, input.path, input.content, context.actor);
    if (!link) throw new Error("لم يُرجع GitHub رابط commit يؤكد الكتابة");
    return verified(`حُفظ ${input.path} في ${WORK_BRANCH}`, `أكد GitHub إنشاء commit: ${link}`, { link });
  },
});

capability({
  id: "github.build",
  description: "يقرأ نتيجة أحدث بناء لفرع العمل وروابط المخرجات المتاحة.",
  inputSchema: z.object({ repo: z.string().min(3) }),
  permissions: ["authenticated", "github:actions:read"],
  handler: async (input) => {
    const result = await network.latestBuild(input.repo);
    return { output: result.text, verified: result.status === "success", verification: result.status === "success" ? "أكد GitHub Actions نجاح البناء" : `حالة البناء ${result.status} وليست نجاحًا`, ...(result.link ? { link: result.link } : {}) };
  },
});

capability({
  id: "github.merge",
  description: "يدمج فرع العمل بعد نجاح البناء فقط ويعيد commit الدمج الفعلي.",
  inputSchema: z.object({ repo: z.string().min(3) }),
  permissions: ["authenticated", "github:merge"],
  risk: "destructive",
  handler: async (input) => {
    const result = await network.ghMerge(input.repo);
    return verified(`تم الدمج بعد نجاح البناء: ${result.merge_commit_sha}`, "أكد GitHub عملية الدمج", { link: result.url });
  },
});

capability({
  id: "cloudflare.read",
  description: "يقرأ موردًا مسموحًا من حساب Cloudflare المتصل.",
  inputSchema: z.object({ path: z.string().min(1).max(1000) }),
  permissions: ["authenticated", "cloudflare:read"],
  handler: async (input) => verified(await network.cfGet(input.path), "أعاد Cloudflare نتيجة ناجحة للمسار المطلوب"),
});

capability({
  id: "cloudflare.write",
  description: "يعدل مسار Cloudflare مسموحًا ولا يعد نجاحًا دون استجابة ناجحة من الخدمة.",
  inputSchema: z.object({ method: z.enum(["POST", "PUT", "PATCH", "DELETE"]), path: z.string().min(1).max(1000), body: z.record(z.string(), z.unknown()).default({}) }),
  permissions: ["authenticated", "cloudflare:write"],
  risk: "destructive",
  handler: async (input) => verified(await network.cfWrite(input.path, input.method, JSON.stringify(input.body)), `أكد Cloudflare ${input.method} على المورد المحدد`),
});

capability({
  id: "data.read",
  description: "يقرأ جدولًا مسموحًا عبر جلسة المستخدم وRLS، مع عزل سجلات المالك.",
  inputSchema: z.object({ table: z.string().min(1), limit: z.number().int().min(1).max(100).default(20) }),
  permissions: ["authenticated", "database:own-rows"],
  handler: async (input, context) => {
    if (!READ_TABLES.has(input.table)) throw new Error("الجدول غير مسموح");
    let query = context.supabase.from(input.table).select("*").order("created_at", { ascending: false }).limit(input.limit);
    query = scopeOwnRows(query, input.table, context.userId);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return verified(JSON.stringify(data ?? []).slice(0, 12000), "نفذت القراءة بجلسة المستخدم وسياسات RLS");
  },
});

capability({
  id: "data.insert",
  description: "يضيف سجلًا في جدول حساب مسموح ويفرض user_id للمستخدم الحالي.",
  inputSchema: z.object({ table: z.string().min(1), data: z.record(z.string(), z.unknown()) }),
  permissions: ["authenticated", "database:own-rows"],
  risk: "sensitive",
  handler: async (input, context) => {
    if (!WRITE_TABLES.has(input.table)) throw new Error("الكتابة في هذا الجدول غير مسموحة");
    const row = { ...input.data, user_id: context.userId };
    delete row.id;
    const { data, error } = await context.supabase.from(input.table).insert(row).select("*").single();
    if (error) throw new Error(error.message);
    if (!data?.id) throw new Error("لم تؤكد قاعدة البيانات إنشاء سجل بمعرف");
    return verified(JSON.stringify(data).slice(0, 5000), `أكدت قاعدة البيانات السجل ${data.id}`);
  },
});

capability({
  id: "data.update",
  description: "يعدل سجلًا مملوكًا للمستخدم في جدول مسموح دون تغيير المالك أو المعرف.",
  inputSchema: z.object({ table: z.string().min(1), id: z.string().uuid(), data: z.record(z.string(), z.unknown()) }),
  permissions: ["authenticated", "database:own-rows"],
  risk: "sensitive",
  handler: async (input, context) => {
    if (!EDITABLE_TABLES.has(input.table)) throw new Error("التعديل في هذا الجدول غير مسموح");
    const patch = { ...input.data };
    delete patch.id;
    delete patch.user_id;
    const { data, error } = await context.supabase.from(input.table).update(patch).eq("id", input.id).eq("user_id", context.userId).select("id").single();
    if (error) throw new Error(error.message);
    return verified(`تم تعديل السجل ${data.id}`, "أكد الاستعلام المملوك للمستخدم تعديل السجل");
  },
});

capability({
  id: "data.delete",
  description: "يحذف سجلًا مملوكًا للمستخدم من جدول مسموح ويتطلب معرفًا محددًا.",
  inputSchema: z.object({ table: z.string().min(1), id: z.string().uuid() }),
  permissions: ["authenticated", "database:own-rows"],
  risk: "destructive",
  handler: async (input, context) => {
    if (!EDITABLE_TABLES.has(input.table)) throw new Error("الحذف من هذا الجدول غير مسموح");
    const { data, error } = await context.supabase.from(input.table).delete().eq("id", input.id).eq("user_id", context.userId).select("id").single();
    if (error) throw new Error(error.message);
    return verified(`تم حذف السجل ${data.id}`, "أكد الاستعلام المملوك للمستخدم حذف السجل");
  },
});

capability({
  id: "workspace.write",
  description: "يحفظ ملاحظة أو مهمة أو مقترحًا كمسودة في مساحة عمل المستخدم.",
  inputSchema: z.object({ type: z.enum(["note", "task", "proposal"]), title: z.string().min(1).max(200), content: z.string().min(1).max(4000) }),
  risk: "sensitive",
  handler: async (input, context) => {
    const { data, error } = await context.supabase.from("agent_workspace_actions").insert({ user_id: context.userId, action_type: input.type, title: input.title, content: input.content, status: "proposed" }).select("id,status").single();
    if (error) throw new Error(error.message);
    return verified(`حُفظ ${data.id} كمسودة`, "أكدت قاعدة البيانات حفظ المسودة وليس تنفيذها");
  },
});

const PHONE_KINDS = [
  "open_chrome", "open_url", "open_app", "open_settings", "open_camera", "download_file", "speak", "listen", "back", "home", "recents", "tap_text", "tap_id", "tap_description", "tap_coordinates", "long_press", "type_text", "clear_text", "swipe", "scroll", "wait", "wait_for_text", "screenshot", "read_screen", "screen_text", "press_back", "press_home", "open_notifications", "quick_settings", "device_inventory", "app_inventory", "app_permissions", "notification_inventory", "file_inventory", "file_read", "open_file", "open_document", "stop",
] as const;

capability({
  id: "phone.command",
  kind: "command",
  description: "ينفذ أمرًا واحدًا على هاتف المستخدم المرتبط وينتظر تأكيد الجهاز.",
  inputSchema: z.object({ kind: z.enum(PHONE_KINDS), payload: z.record(z.string(), z.unknown()).default({}) }),
  inputJsonSchema: { ...objectSchema, required: ["kind"], properties: { kind: { enum: [...PHONE_KINDS] }, payload: { type: "object" } } },
  permissions: ["authenticated", "android:companion"],
  risk: "sensitive",
  handler: async (input, context) => submitPhone(context, input.kind, input.payload),
});

const batchInput = z.object({ steps: z.array(z.object({ kind: z.enum(PHONE_KINDS), payload: z.record(z.string(), z.unknown()).default({}), if_text: z.string().max(500).optional() })).min(1).max(50) });
for (const kind of ["batch", "workflow"] as const) {
  capability({
    id: `phone.${kind}`,
    kind: kind === "batch" ? "command" : "workflow",
    description: kind === "batch" ? "ينفذ دفعة أوامر هاتف مع نتيجة مؤكدة واحدة." : "ينفذ مسار عمل هاتف متعدد الخطوات مع نتيجة مؤكدة.",
    inputSchema: batchInput,
    permissions: ["authenticated", "android:companion"],
    risk: "sensitive",
    handler: async (input, context) => submitPhone(context, kind, input),
  });
}

capability({
  id: "skill.run",
  kind: "skill",
  description: "يوسع مهارة هاتف مسجلة إلى دفعة أوامر ثم ينفذها عبر نفس دورة التحقق.",
  inputSchema: z.object({ id: z.string().min(1), args: z.record(z.string(), z.unknown()).default({}) }),
  inputJsonSchema: { ...objectSchema, required: ["id"], properties: { id: { enum: AGENT_SKILLS.map((skill) => skill.id) }, args: { type: "object" } } },
  permissions: ["authenticated", "android:companion"],
  risk: "sensitive",
  handler: async (input, context) => {
    const steps = expandSkill(input.id, input.args);
    return submitPhone(context, "batch", { steps });
  },
});
