import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  constantTimeEqual,
  isAuthorizedPrivateOwner,
  responseFor,
  TELEGRAM_CAPABILITIES,
} from "./policy.ts";

const env = (name: string) => Deno.env.get(name)?.trim() ?? "";
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
const MAX_BODY_BYTES = 64 * 1024;

async function sendTelegramMessage(chatId: string, text: string): Promise<void> {
  const token = env("TELEGRAM_BOT_TOKEN");
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN_MISSING");
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error("TELEGRAM_SEND_FAILED");
  const payload = await response.json().catch(() => null);
  if (payload?.ok !== true) throw new Error("TELEGRAM_SEND_FAILED");
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json(405, { error: "POST_REQUIRED" });

  const expectedSecret = env("TELEGRAM_WEBHOOK_SECRET");
  const suppliedSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
  if (!constantTimeEqual(expectedSecret, suppliedSecret)) {
    return json(401, { error: "INVALID_WEBHOOK_SECRET" });
  }

  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
    return json(413, { error: "REQUEST_TOO_LARGE" });
  }

  let update: any;
  try {
    update = JSON.parse(raw);
  } catch {
    return json(400, { error: "INVALID_JSON" });
  }

  const message = update?.message;
  if (!message || typeof message.text !== "string") {
    return json(200, { ok: true, ignored: true });
  }

  const authorized = isAuthorizedPrivateOwner(
    message,
    env("TELEGRAM_OWNER_CHAT_ID"),
    env("TELEGRAM_OWNER_USER_ID"),
  );
  if (!authorized) {
    // Do not reveal whether the configured owner chat or sender matched.
    return json(200, { ok: true, ignored: true });
  }

  const chatId = String(message.chat.id);
  try {
    await sendTelegramMessage(chatId, responseFor(message.text));
  } catch {
    // Never log webhook bodies, chat identifiers, bot tokens or provider data.
    return json(502, { error: "TELEGRAM_DELIVERY_FAILED" });
  }

  return json(200, {
    ok: true,
    capabilities: TELEGRAM_CAPABILITIES,
    persisted: false,
  });
});
