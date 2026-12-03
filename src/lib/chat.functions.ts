import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { hasCrisisSignal } from "./safety";

const Attachment = z.object({ path: z.string().min(1), mime: z.string().min(1), name: z.string().min(1) });

const Input = z.object({
  system: z.string().min(1),
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1) }))
    .min(1),
  model: z.string().min(1),
  fallbacks: z.array(z.string()).default([]),
  attachments: z.array(Attachment).default([]),
  memories: z.array(z.string()).default([]),
  skipSafety: z.boolean().default(false),
});

export type ChatReply = { text: string; model: string; switched: boolean; crisis?: boolean };
type Msg = { role: "user" | "assistant"; content: string };
type Part = { kind: "image" | "file"; url: string; mime: string; name: string };

const styleHint = "اكتب نص عادي واضح بدون رموز تنسيق زي ** أو ## أو جداول.";

function toBase64(buf: ArrayBuffer) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}


// يعرّف النموذج السحابي بالـ500 أمر والـ100 مهارة والـ50 مسار من قاعدة البيانات،
let catalogCache: { text: string; at: number } | undefined;
async function capabilityCatalogPrompt(admin: any): Promise<string> {
  if (catalogCache && Date.now() - catalogCache.at < 10 * 60_000) return catalogCache.text;
  try {
    const [cmd, skl, pth] = await Promise.all([
      admin.from("command_catalog").select("domain, action, requires_approval").limit(1000),
      admin.from("skill_catalog").select("slug").limit(500),
      admin.from("path_catalog").select("slug").limit(500),
    ]);
    if (cmd.error || skl.error || pth.error) throw cmd.error ?? skl.error ?? pth.error;
    const byDomain = new Map<string, string[]>();
    for (const c of cmd.data ?? []) {
      const list = byDomain.get(c.domain) ?? [];
      list.push(c.requires_approval ? `${c.action}*` : c.action);
      byDomain.set(c.domain, list);
    }
    const commands = [...byDomain].map(([domain, actions]) => `${domain}: ${actions.join(", ")}`).join("\n");
    const text = [
      `قدراتك: ${cmd.data?.length ?? 0} أمر، ${skl.data?.length ?? 0} مهارة، ${pth.data?.length ?? 0} مسار.`,
      `الأوامر (مجال: أفعال):\n${commands}`,
      `المهارات: ${(skl.data ?? []).map((skill: any) => skill.slug).join(", ")}`,
      `المسارات: ${(pth.data ?? []).map((path: any) => path.slug).join(", ")}`,
      "نفّذ الطلبات المسموح بها ضمن صلاحيات المستخدم. اطلب موافقة صريحة قبل الحذف أو النشر أو الدمج أو مشاركة البيانات أو أي إجراء حساس.",
      "لا تدّعِ تنفيذ قدرة لا يملك النظام معالجًا فعليًا لها.",
    ].join("\n\n");
    catalogCache = { text, at: Date.now() };
    return text;
  } catch (err) {
    console.error("capability catalog unavailable", err);
    return "";
  }
}

export const askAssistant = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => Input.parse(input))
  .handler(async ({ data }): Promise<ChatReply> => {
    const lastUser = [...data.messages].reverse().find((message) => message.role === "user")?.content ?? "";
    if (!data.skipSafety && hasCrisisSignal(lastUser)) {
      return { text: "", model: "safety", switched: false, crisis: true };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const chain = [...new Set([data.model, ...data.fallbacks].filter(Boolean))];
    if (chain.length === 0) throw new Error("مفيش نموذج مفعّل يقدر يعالج الطلب ده.");

    const parts: Part[] = [];
    for (const attachment of data.attachments.slice(0, 10)) {
      if (!attachment.path.startsWith("u/")) continue;
      if (attachment.mime.startsWith("image/")) {
        const { data: signed } = await supabaseAdmin.storage.from("chat-uploads").createSignedUrl(attachment.path, 3600);
        if (signed?.signedUrl) parts.push({ kind: "image", url: signed.signedUrl, mime: attachment.mime, name: attachment.name });
      } else {
        const { data: blob, error } = await supabaseAdmin.storage.from("chat-uploads").download(attachment.path);
        if (error || !blob) continue;
        parts.push({ kind: "file", url: `data:${attachment.mime};base64,${toBase64(await blob.arrayBuffer())}`, mime: attachment.mime, name: attachment.name });
      }
    }

    const catalog = await capabilityCatalogPrompt(supabaseAdmin);
    const baseSystem = catalog ? `${data.system}\n\n${catalog}` : data.system;
    const system = data.memories.length
      ? `${baseSystem}\n\nمعلومات وافق المستخدم إنك تفتكرها عنه (استخدمها بلطف ولا تذكرها حرفياً):\n- ${data.memories.slice(0, 40).join("\n- ")}`
      : baseSystem;

    let lastError = "";
    for (const model of chain) {
      try {
        const text = await (await import("./network.server")).callModel(
          model,
          `${system}\\n${styleHint}`,
          data.messages,
          undefined,
          parts,
        );
        return { text, model, switched: model !== data.model };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        console.error("model failed", model, lastError);
        if (lastError.startsWith("402")) throw new Error("رصيد الذكاء الاصطناعي خلص.");
      }
    }
    throw new Error(
      lastError.startsWith("429") ? "كل النماذج مشغولة دلوقتي، جرّب بعد شوية." : "تعذر الحصول على رد من أي نموذج، جرّب تاني.",
    );
  });
