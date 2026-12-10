import { z } from "zod";

export const CHAT_BUCKET = "chat-uploads";
export const MAX_CHAT_ATTACHMENTS = 10;
export const MAX_CHAT_BYTES = 12 * 1024 * 1024;
export const attachmentSchema = z.object({
  path: z.string().min(1).max(512), mime: z.string().min(1).max(128), name: z.string().min(1).max(255),
});
export type AttachmentMetadata = z.infer<typeof attachmentSchema>;

export function ownsAttachment(path: string, owner: string) {
  const segments = path.split("/");
  return Boolean(owner) && segments[0] === owner && segments.length === 2 && Boolean(segments[1])
    && !path.includes("..") && !path.includes("\\") && !path.includes("%") && !path.includes("?") && !path.includes("#");
}

export function supportedChatMime(mime: string) {
  return ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf", "text/plain"].includes(mime)
    || mime.startsWith("video/") || mime.startsWith("audio/");
}

/** Only definite pre-execution model absence permits automatic substitution. */
export function maySubstituteModel(error: unknown) {
  if (!(error instanceof Error)) return false;
  return /(?:Cloudflare AI|OpenAI|Anthropic|Google AI) 404\b/.test(error.message)
    || /(?:Cloudflare AI|OpenAI|Anthropic|Google AI) 400\b.*(?:model.*(?:not found|not supported|does not exist)|unknown model)/i.test(error.message)
    || error.message === "MODEL_MEDIA_UNSUPPORTED";
}

export async function withModelFallback<T>(models: string[], call: (model: string) => Promise<T>) {
  for (const model of models) {
    try { return await call(model); }
    catch (error) { if (!maySubstituteModel(error)) throw error; }
  }
  return undefined;
}

export const chatEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("progress"), stage: z.string().optional() }),
  z.object({ type: z.literal("result"), id: z.string().optional(), text: z.string().min(1), errors: z.array(z.string()).optional(), tools: z.unknown().optional() }),
  z.object({ type: z.literal("error"), text: z.string() }),
]);
export type ChatEvent = z.infer<typeof chatEventSchema>;

/** Handles split UTF-8, CRLF, multiline data and a final frame without a delimiter. */
export async function consumeChatStream(body: ReadableStream<Uint8Array>, receive: (event: ChatEvent) => void) {
  const reader = body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let terminal = false;
  const frame = (value: string) => {
    const data = value.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
    if (!data) return;
    const event = chatEventSchema.parse(JSON.parse(data));
    receive(event); if (event.type !== "progress") terminal = true;
  };
  try {
    while (true) {
      const next = await reader.read();
      buffer += next.done ? decoder.decode() : decoder.decode(next.value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/); buffer = frames.pop() ?? "";
      for (const value of frames) frame(value);
      if (next.done) { if (buffer.trim()) frame(buffer); break; }
    }
    if (!terminal) throw new Error("انقطع الاتصال قبل وصول النتيجة؛ لا يُعاد تنفيذ الطلب تلقائيًا.");
  } finally { reader.releaseLock(); }
}