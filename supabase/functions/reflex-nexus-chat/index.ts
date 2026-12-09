import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: cors });
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

type ImageAttachment = { name: string; mime: string; dataUrl: string };
type ChatMessage = { role: "user" | "assistant"; content: string | unknown[] };

function validImage(value: unknown): value is ImageAttachment {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return typeof item.name === "string" && item.name.length <= 180
    && typeof item.mime === "string" && IMAGE_MIMES.has(item.mime)
    && typeof item.dataUrl === "string"
    && item.dataUrl.startsWith(`data:${item.mime};base64,`);
}

function imageBytes(item: ImageAttachment) {
  const encoded = item.dataUrl.slice(item.dataUrl.indexOf(",") + 1);
  return Math.floor(encoded.length * 3 / 4);
}

function userContent(message: string, attachments: ImageAttachment[]) {
  return [
    { type: "text", text: message || "حلل الصور المرفقة وأجب عنها." },
    ...attachments.map((item) => ({
      type: "image_url",
      image_url: { url: item.dataUrl },
    })),
  ];
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "POST required" });

  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const ai = Deno.env.get("LOVABLE_API_KEY");
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return json(401, { error: "Sign in required" });
  if (!url || !key) return json(503, { error: "Server auth is not configured" });

  const checked = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: key, Authorization: auth },
  });
  if (!checked.ok) return json(401, { error: "Session is invalid or expired" });

  let input: Record<string, unknown>;
  try {
    const value = await req.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) return json(400, { error: "Invalid JSON" });
    input = value as Record<string, unknown>;
  } catch {
    return json(400, { error: "Invalid JSON" });
  }

  const message = typeof input.message === "string" ? input.message.trim() : "";
  const system = typeof input.system === "string" ? input.system.slice(0, 16000) : "أجب بالعربية بدقة ووضوح.";
  if (message.length > 12000) return json(400, { error: "Message must be at most 12000 characters" });
  const rawAttachments = Array.isArray(input.attachments) ? input.attachments : [];
  if (rawAttachments.length > 10 || rawAttachments.some((item) => !validImage(item))) {
    return json(400, { error: "Unsupported image attachment" });
  }
  const attachments = rawAttachments as ImageAttachment[];
  const totalBytes = attachments.reduce((sum, item) => sum + imageBytes(item), 0);
  if (totalBytes > MAX_IMAGE_BYTES) return json(413, { error: "Image attachments exceed 12 MB" });
  if (!message && !attachments.length) return json(400, { error: "A message or image is required" });
  if (!ai) return json(503, { error: "AI provider key is not configured. Add LOVABLE_API_KEY to Supabase Edge Function secrets." });

  const history: ChatMessage[] = Array.isArray(input.history)
    ? input.history.slice(-12).filter((item: unknown) => {
      if (!item || typeof item !== "object") return false;
      const row = item as Record<string, unknown>;
      return ["user", "assistant"].includes(String(row.role)) && typeof row.content === "string";
    }).map((item: unknown) => {
      const row = item as Record<string, string>;
      return { role: row.role as "user" | "assistant", content: row.content.slice(0, 6000) };
    })
    : [];

  const endpoint = "https://ai.gateway.lovable.dev/v1/chat/completions";
  const headers = { Authorization: `Bearer ${ai}`, "Content-Type": "application/json" };
  const models = ["google/gemini-2.5-flash", "openai/gpt-4.1-mini", "anthropic/claude-sonnet-4"];
  const current: ChatMessage = {
    role: "user",
    content: attachments.length ? userContent(message, attachments) : message,
  };

  const answers = await Promise.all(models.map(async (model) => {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          messages: [{ role: "system", content: system }, ...history, current],
          max_tokens: 1400,
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (!response.ok) return { model, ok: false, error: `provider returned ${response.status}` };
      const payload = await response.json();
      const content = payload?.choices?.[0]?.message?.content;
      return typeof content === "string" && content.trim()
        ? { model, ok: true, content: content.trim() }
        : { model, ok: false, error: "empty response" };
    } catch (error) {
      return { model, ok: false, error: error instanceof Error ? error.message : "request failed" };
    }
  }));

  const good = answers.filter((answer): answer is typeof answers[number] & { ok: true; content: string } => answer.ok);
  if (!good.length) return json(502, { error: "All model requests failed", models: answers });

  let answer = good.length === 1 ? good[0].content : "";
  let synthesized = false;
  if (good.length > 1) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: "google/gemini-2.5-flash",
          messages: [
            { role: "system", content: "Synthesize the model responses into one accurate answer. Reconcile disagreements, avoid repetition, express uncertainty honestly, and respond in Arabic." },
            { role: "user", content: JSON.stringify({ question: message, responses: good.map((item) => ({ model: item.model, answer: item.content })) }) },
          ],
          max_tokens: 1600,
        }),
        signal: AbortSignal.timeout(20000),
      });
      if (response.ok) {
        const payload = await response.json();
        const content = payload?.choices?.[0]?.message?.content;
        if (typeof content === "string" && content.trim()) {
          answer = content.trim();
          synthesized = true;
        }
      }
    } catch {
      // Fall back to the successful model responses below.
    }
  }
  if (!answer) answer = good.map((item) => `[${item.model}]\n${item.content}`).join("\n\n");

  return json(200, {
    answer,
    synthesized,
    models: answers.map((item) => ({ model: item.model, ok: item.ok, ...(!item.ok ? { error: item.error } : {}) })),
    successfulModels: good.length,
  });
});
