import {
  commandName,
  constantTimeEqual,
  isAuthorizedPrivateOwner,
  responseFor,
  TELEGRAM_CAPABILITIES,
} from "./policy.ts";

Deno.test("webhook secret comparison rejects missing and mismatched values", () => {
  if (constantTimeEqual("", "secret")) throw new Error("empty expected secret accepted");
  if (constantTimeEqual("secret", "")) throw new Error("empty supplied secret accepted");
  if (constantTimeEqual("secret", "secreu")) throw new Error("wrong secret accepted");
  if (!constantTimeEqual("secret", "secret")) throw new Error("matching secret rejected");
});

Deno.test("only the configured owner in a private chat is authorized", () => {
  const owner = { chat: { id: 123, type: "private" }, from: { id: 456 }, text: "/status" };
  if (!isAuthorizedPrivateOwner(owner, "123", "456")) throw new Error("configured private owner rejected");
  if (isAuthorizedPrivateOwner(owner, "123", "")) throw new Error("missing owner id accepted");
  if (isAuthorizedPrivateOwner(owner, "999", "456")) throw new Error("wrong chat accepted");
  if (isAuthorizedPrivateOwner(owner, "123", "999")) throw new Error("wrong sender accepted");
  if (isAuthorizedPrivateOwner({ ...owner, chat: { id: -100, type: "group" } }, "-100", "456")) {
    throw new Error("group chat accepted");
  }
});

Deno.test("bot command parsing handles bot suffixes without parsing arbitrary text", () => {
  if (commandName("/help@AbanoubBot") !== "help") throw new Error("bot suffix not parsed");
  if (commandName("hello /help") !== null) throw new Error("embedded command accepted");
});

Deno.test("AI, browser actions and message persistence remain hard-disabled", () => {
  if (TELEGRAM_CAPABILITIES.aiRouting) throw new Error("AI routing unexpectedly enabled");
  if (TELEGRAM_CAPABILITIES.browserActions) throw new Error("browser actions unexpectedly enabled");
  if (TELEGRAM_CAPABILITIES.messagePersistence) throw new Error("message persistence unexpectedly enabled");
});

Deno.test("responses never echo private message content or claim execution", () => {
  const marker = "private-content-must-not-be-echoed";
  const answer = responseFor(marker);
  if (answer.includes(marker)) throw new Error("private message content was echoed");
  if (/تم التنفيذ|executed successfully|queued successfully/i.test(answer)) {
    throw new Error("paused bridge claimed execution");
  }
  if (!answer.includes("not sent to a model")) throw new Error("AI pause is not explicit");
  if (!responseFor("/chrome open").includes("No command was queued")) {
    throw new Error("browser action pause is not explicit");
  }
});
