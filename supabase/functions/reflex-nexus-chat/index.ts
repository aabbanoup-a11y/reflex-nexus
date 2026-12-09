import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: cors });
const env = (name: string) => Deno.env.get(name)?.trim() ?? "";
type Message = { role: "user" | "assistant"; content: string };
type ImageAttachment = { name: string; mime: string; dataUrl: string };

function withImages(messages: Message[], images: ImageAttachment[]) {
  if (!images.length) return messages;
  return messages.map((item, index) => index === messages.length - 1
    ? {
        role: item.role,
        content: [
          { type: "text", text: item.content },
          ...images.map((image) => ({ type: "image_url", image_url: { url: image.dataUrl } })),
        ],
      }
    : item);
}

async function cloudflareChat(model: string, messages: Message[], system: string, images: ImageAttachment[] = []) {
  const token = env("CLOUDFLARE_API_TOKEN");
  const account = env("CLOUDFLARE_ACCOUNT_ID");
  if (!token || !account) throw new Error("Cloudflare AI is not configured");
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(images.length
      ? { messages: [{ role: "system", content: system }, ...messages], image: images[0]!.dataUrl, max_tokens: 1400 }
      : { messages: [{ role: "system", content: system }, ...messages], max_tokens: 1400 }),
    signal: AbortSignal.timeout(30000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) throw new Error(`Cloudflare AI ${response.status}: ${JSON.stringify(data.errors ?? "request failed").slice(0, 180)}`);
  const text = String(data.result?.response ?? data.result?.choices?.[0]?.message?.content ?? "").trim();
  if (!text) throw new Error("Cloudflare AI returned an empty response");
  return text;
}

async function openAiChat(messages: Message[], system: string, images: ImageAttachment[] = []) {
  const key = env("OPENAI_API_KEY");
  if (!key) throw new Error("OpenAI is not configured");
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "gpt-4.1-mini", messages: [{ role: "system", content: system }, ...withImages(messages, images)], max_tokens: 1400 }),
    signal: AbortSignal.timeout(30000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`OpenAI ${response.status}: ${String(data.error?.message ?? "request failed").slice(0, 180)}`);
  const text = String(data.choices?.[0]?.message?.content ?? "").trim();
  if (!text) throw new Error("OpenAI returned an empty response");
  return text;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "POST_REQUIRED" });

  try {
    const raw = await req.text();
    if (raw.length > 18 * 1024 * 1024) return reply(413, { error: "REQUEST_TOO_LARGE" });
    const url = env("SUPABASE_URL");
    const apiKey = env("SUPABASE_ANON_KEY") || env("SUPABASE_PUBLISHABLE_KEY");
    const authorization = req.headers.get("Authorization") ?? "";
    if (!url || !apiKey) return reply(503, { error: "AUTH_NOT_CONFIGURED" });
    if (!authorization.startsWith("Bearer ")) return reply(401, { error: "SIGN_IN_REQUIRED" });

    const userResponse = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: apiKey, Authorization: authorization },
      signal: AbortSignal.timeout(10000),
    });
    if (!userResponse.ok) return reply(401, { error: "SESSION_INVALID_OR_EXPIRED" });

    let input: unknown;
    try { input = JSON.parse(raw); } catch { return reply(400, { error: "INVALID_JSON" }); }
    if (!input || typeof input !== "object" || Array.isArray(input)) return reply(400, { error: "INVALID_BODY" });
    const body = input as Record<string, unknown>;
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (message.length > 12000) return reply(400, { error: "MESSAGE_LENGTH_INVALID" });
    const images: ImageAttachment[] = Array.isArray(body.attachments) ? body.attachments.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const file = item as Record<string, unknown>;
      if (typeof file.name !== "string" || typeof file.mime !== "string" || typeof file.dataUrl !== "string") return [];
      if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.mime)) return [];
      if (!file.dataUrl.startsWith(`data:${file.mime};base64,`) || file.dataUrl.length > 16_000_000) return [];
      return [{ name: file.name.slice(0, 180), mime: file.mime, dataUrl: file.dataUrl }];
    }) : [];
    if (Array.isArray(body.attachments) && body.attachments.length !== images.length) return reply(400, { error: "ATTACHMENT_INVALID" });
    if (!message && !images.length) return reply(400, { error: "MESSAGE_OR_IMAGE_REQUIRED" });

    const history: Message[] = Array.isArray(body.history)
      ? body.history.slice(-12).flatMap((item): Message[] => {
          if (!item || typeof item !== "object") return [];
          const entry = item as Record<string, unknown>;
          if ((entry.role !== "user" && entry.role !== "assistant") || typeof entry.content !== "string") return [];
          const content = entry.content.trim().slice(0, 5000);
          return content ? [{ role: entry.role, content }] : [];
        })
      : [];
    const messages = [...history, { role: "user" as const, content: message || "حلل الصور المرفقة وأجب عنها." }];
    const system = typeof body.system === "string" && body.system.trim()
      ? body.system.trim().slice(0, 8000)
      : "أنت AbanoubAI، مساعد عملي يجيب بلغة المستخدم. كن دقيقًا، صرّح بعدم اليقين، ولا تدّع تنفيذ إجراء ما لم يتم التحقق منه.";

    if (images.length) {
      const visionModel = "@cf/meta/llama-3.2-11b-vision-instruct";
      const imageResults = await Promise.all(images.map(async (image) => {
        try { return { name: image.name, ok: true, answer: await cloudflareChat(visionModel, messages, system, [image]) }; }
        catch (error) { return { name: image.name, ok: false, error: error instanceof Error ? error.message : "vision request failed" }; }
      }));
      const readable = imageResults.filter((item): item is { name: string; ok: true; answer: string } => item.ok);
      if (readable.length) {
        const answer = readable.length === 1
          ? readable[0]!.answer
          : await cloudflareChat("@cf/meta/llama-3.3-70b-instruct-fp8-fast", [{
              role: "user",
              content: JSON.stringify({ question: message, imageAnalyses: readable.map((item) => ({ file: item.name, analysis: item.answer })) }),
            }], "ادمج تحليلات الصور في إجابة واحدة بلغة المستخدم. لا تخمن محتوى لم يظهر في التحليلات.").catch(() => readable.map((item) => `[${item.name}] ${item.answer}`).join("\\n\\n"));
        return reply(200, { answer, provider: "cloudflare-vision", models: [{ model: visionModel, ok: true, imagesRead: readable.length, imagesFailed: images.length - readable.length }] });
      }
      try {
        const answer = await openAiChat(messages, system, images);
        return reply(200, { answer, provider: "openai-vision", models: [{ model: visionModel, ok: false }] });
      } catch (error) {
        return reply(503, { error: "NO_VISION_MODEL_AVAILABLE", detail: error instanceof Error ? error.message.slice(0, 180) : "vision provider unavailable" });
      }
    }

    const cloudModels = ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/qwen/qwen3-30b-a3b-fp8"];
    const attempts = await Promise.all(cloudModels.map(async (model) => {
      try { return { model, ok: true, text: await cloudflareChat(model, messages, system) }; }
      catch (error) { return { model, ok: false, error: error instanceof Error ? error.message : "request failed" }; }
    }));
    const successful = attempts.filter((item): item is { model: string; ok: true; text: string } => item.ok);

    if (!successful.length) {
      try {
        const text = await openAiChat(messages, system);
        return reply(200, { answer: text, provider: "openai", models: attempts.map(({ model, ok }) => ({ model, ok })) });
      } catch (error) {
        return reply(503, {
          error: "NO_CLOUD_MODEL_AVAILABLE",
          detail: error instanceof Error ? error.message.slice(0, 180) : "provider unavailable",
          models: attempts.map(({ model, ok }) => ({ model, ok })),
        });
      }
    }

    const answer = successful.length === 1
      ? successful[0]!.text
      : await cloudflareChat(cloudModels[0]!, [{
          role: "user",
          content: JSON.stringify({ question: message, responses: successful.map((item) => ({ model: item.model, answer: item.text })) }),
        }], "ادمج إجابات النماذج في إجابة واحدة دقيقة بلغة المستخدم. عالج الاختلافات واحذف التكرار ولا تضف ادعاءات غير موجودة.").catch(() => successful[0]!.text);

    return reply(200, { answer, provider: "cloudflare", synthesized: successful.length > 1, models: attempts.map((item) => ({ model: item.model, ok: item.ok })) });
  } catch (error) {
    console.error("reflex-nexus-chat failed", error instanceof Error ? error.message : "unknown");
    return reply(500, { error: "CHAT_REQUEST_FAILED" });
  }
});
