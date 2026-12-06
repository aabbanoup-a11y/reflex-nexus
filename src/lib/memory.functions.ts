import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireCloudAuth } from "@/integrations/supabase/runtime-auth";

async function getKey() {
  const secret = process.env["MEMORY_ENCRYPTION_KEY"];
  if (!secret) throw new Error("مفتاح تشفير الذاكرة غير مضبوط في الخادم");
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", hash, "AES-GCM", false, ["encrypt", "decrypt"]);
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function encrypt(text: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await getKey(), new TextEncoder().encode(text)));
  return `${b64(iv)}.${b64(ct)}`;
}
async function decrypt(enc: string) {
  const [iv, ct] = enc.split(".");
  if (!iv || !ct) throw new Error("صيغة ذاكرة غير صالحة");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await getKey(), unb64(ct));
  return new TextDecoder().decode(pt);
}

type MemoryItem = { id: string; category: "preference" | "trait" | "goal" | "habit"; content: string; created_at: string };
type MemoryState = { consent: boolean; enabled: boolean; items: MemoryItem[]; updated_at: string };

const BRANCH_NAME = "AbanoubAI Personal Memory";
async function readState(db: any, userId: string): Promise<{ id: string | null; state: MemoryState }> {
  const { data, error } = await db.from("memory_branches")
    .select("id,root_context,created_at")
    .eq("user_id", userId)
    .eq("name", BRANCH_NAME)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("تعذر قراءة ذاكرة المستخدم.");
  if (!data) return { id: null, state: { consent: false, enabled: false, items: [], updated_at: new Date(0).toISOString() } };
  try {
    const parsed = JSON.parse(await decrypt(String(data.root_context))) as Partial<MemoryState>;
    return {
      id: String(data.id),
      state: {
        consent: parsed.consent === true,
        enabled: parsed.enabled === true,
        items: Array.isArray(parsed.items) ? parsed.items.filter((x): x is MemoryItem => Boolean(x && typeof x.id === "string" && typeof x.content === "string" && typeof x.category === "string" && typeof x.created_at === "string")) : [],
        updated_at: typeof parsed.updated_at === "string" ? parsed.updated_at : String(data.created_at),
      },
    };
  } catch {
    return { id: String(data.id), state: { consent: false, enabled: false, items: [], updated_at: String(data.created_at) } };
  }
}
async function writeState(db: any, userId: string, current: { id: string | null; state: MemoryState }, state: MemoryState) {
  const root_context = await encrypt(JSON.stringify(state));
  if (current.id) {
    const { error } = await db.from("memory_branches").update({ root_context, name: BRANCH_NAME }).eq("id", current.id).eq("user_id", userId);
    if (error) throw new Error("تعذر تحديث الذاكرة.");
  } else {
    const { error } = await db.from("memory_branches").insert({ user_id: userId, name: BRANCH_NAME, root_context });
    if (error) throw new Error("تعذر إنشاء الذاكرة.");
  }
}

export async function loadConsentedMemoryContext(db: any, userId: string) {
  const { state } = await readState(db, userId);
  if (!state.consent || !state.enabled) return "لا توجد ذاكرة مشتركة مفعلة بموافقة المستخدم.";
  const items = state.items.slice(0, 40).map((item) => `- ${item.category}: ${item.content.slice(0, 500)}`).join("\n");
  const { data: events } = await db.from("companion_events")
    .select("event_type,message,created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(12);
  const log = (events ?? []).map((event: any) => `- سجل الهاتف ${String(event.event_type)}: ${String(event.message ?? "").slice(0, 300)}`).join("\n");
  return [items || "لا توجد ذكريات محفوظة.", log ? `سجل الهاتف الحديث المصرح به:\n${log}` : ""].filter(Boolean).join("\n\n");
}

export type Memory = MemoryItem;
const Category = z.enum(["preference", "trait", "goal", "habit"]);

export const getMemoryState = createServerFn({ method: "POST" })
  .middleware([requireCloudAuth])
  .handler(async ({ context }) => {
    const { state } = await readState(context.supabase, context.userId);
    return { consent: state.consent, enabled: state.enabled, memories: state.items };
  });

export const setMemorySettings = createServerFn({ method: "POST" })
  .middleware([requireCloudAuth])
  .inputValidator((i: unknown) => z.object({ consent: z.boolean(), enabled: z.boolean() }).parse(i))
  .handler(async ({ data, context }) => {
    const current = await readState(context.supabase, context.userId);
    const state: MemoryState = {
      ...current.state,
      consent: data.consent,
      enabled: data.consent && data.enabled,
      updated_at: new Date().toISOString(),
      items: data.consent ? current.state.items : [],
    };
    await writeState(context.supabase, context.userId, current, state);
    return { ok: true };
  });

export const saveMemory = createServerFn({ method: "POST" })
  .middleware([requireCloudAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid().nullable(), category: Category, content: z.string().min(1).max(500) }).parse(i))
  .handler(async ({ data, context }) => {
    const current = await readState(context.supabase, context.userId);
    if (!current.state.consent || !current.state.enabled) throw new Error("فعّل الذاكرة ووافق على حفظها أولًا.");
    const now = new Date().toISOString();
    const item: MemoryItem = { id: data.id ?? crypto.randomUUID(), category: data.category, content: data.content.trim(), created_at: now };
    const items = data.id
      ? current.state.items.map((entry) => entry.id === data.id ? item : entry)
      : [item, ...current.state.items].slice(0, 100);
    await writeState(context.supabase, context.userId, current, { ...current.state, items, updated_at: now });
    return { ok: true };
  });

export const deleteMemory = createServerFn({ method: "POST" })
  .middleware([requireCloudAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid().nullable() }).parse(i))
  .handler(async ({ data, context }) => {
    const current = await readState(context.supabase, context.userId);
    const items = data.id ? current.state.items.filter((item) => item.id !== data.id) : [];
    await writeState(context.supabase, context.userId, current, { ...current.state, items, updated_at: new Date().toISOString() });
    return { ok: true };
  });

export const suggestMemories = createServerFn({ method: "POST" })
  .middleware([requireCloudAuth])
  .inputValidator((i: unknown) => z.object({ text: z.string().min(1).max(8000) }).parse(i))
  .handler(async ({ data, context }) => {
    const { data: models } = await context.supabase.from("models").select("name,task_class,status").eq("status", "AVAILABLE");
    const preferred = (models ?? []).find((model) => model.task_class === "GENERAL")?.name;
    const key = process.env["CLOUDFLARE_API_TOKEN"];
    const account = process.env["CLOUDFLARE_ACCOUNT_ID"];
    if (!key || !account) throw new Error("خدمة النماذج السحابية غير متاحة");
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/@cf/qwen/qwen3-30b-a3b-fp8`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [
        { role: "system", content: 'استخرج من كلام المستخدم حتى 5 معلومات مفيدة يفتكرها المساعد عنه (تفضيلات، صفات، أهداف، عادات). لا تستنتج أي تشخيص طبي أو نفسي. رد JSON بالشكل {"items":[{"category":"preference|trait|goal|habit","content":"جملة قصيرة بالعربية"}]}' },
        { role: "user", content: data.text },
      ], max_tokens: 700 }),
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`فشل اقتراح الذاكرة (${response.status})`);
    const payload = await response.json() as { result?: { response?: string } };
    try {
      const parsed = JSON.parse(String(payload.result?.response ?? "{}").replace(/^\`\`\`(?:json)?\s*/i, "").replace(/\s*\`\`\`$/, "")) as { items?: { category: string; content: string }[] };
      return (parsed.items ?? []).filter((x) => ["preference", "trait", "goal", "habit"].includes(x.category) && x.content).slice(0, 5)
        .map((x) => ({ category: x.category as z.infer<typeof Category>, content: String(x.content).slice(0, 300) }));
    } catch { return []; }
  });
