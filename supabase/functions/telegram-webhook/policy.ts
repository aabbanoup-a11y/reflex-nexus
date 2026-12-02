export type TelegramMessage = {
  chat?: { id?: number | string; type?: string };
  from?: { id?: number | string };
  text?: string;
};

/**
 * The Telegram bridge is intentionally paused until a separately reviewed
 * capability/consent release. These are hard-off, not user-editable flags.
 */
export const TELEGRAM_CAPABILITIES = Object.freeze({
  aiRouting: false,
  browserActions: false,
  messagePersistence: false,
});

export function constantTimeEqual(expected: string, actual: string): boolean {
  if (!expected || !actual) return false;
  const a = new TextEncoder().encode(expected);
  const b = new TextEncoder().encode(actual);
  let mismatch = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    mismatch |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return mismatch === 0;
}

export function isAuthorizedPrivateOwner(
  message: TelegramMessage | null | undefined,
  expectedChatId: string,
  expectedUserId: string,
): boolean {
  if (!message || message.chat?.type !== "private") return false;
  if (!expectedChatId.trim() || !expectedUserId.trim()) return false;
  const chatId = String(message.chat.id ?? "");
  const userId = String(message.from?.id ?? "");
  return chatId === expectedChatId.trim() && userId === expectedUserId.trim();
}

export function commandName(text: string): string | null {
  const match = text.trim().match(/^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s|$)/i);
  return match?.[1]?.toLowerCase() ?? null;
}

export function responseFor(text: string): string {
  const command = commandName(text);
  if (command === "start" || command === "help") {
    return [
      "AbanoubAI Telegram bridge is currently in safe, read-only mode.",
      "/status — show the bridge status.",
      "AI requests are paused. No message is sent to a model or stored.",
      "Chrome/device actions are paused. No command is queued or executed.",
    ].join("\n");
  }
  if (command === "status") {
    return "Status: AI routing paused; browser/device actions paused; message persistence disabled.";
  }
  if (command === "chrome") {
    return "Chrome/device actions are paused. No command was queued or executed.";
  }
  return "AI routing is paused. This message was not sent to a model and was not stored.";
}
