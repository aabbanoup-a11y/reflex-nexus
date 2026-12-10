/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import { consumeChatStream, ownsAttachment, withModelFallback, type ChatEvent } from "./chat-policy";

describe("unified chat transport and isolation", () => {
  it("uses the owner's first storage folder and rejects cross-account paths", () => {
    expect(ownsAttachment("alice/photo.png", "alice")).toBe(true);
    for (const path of ["bob/photo.png", "u/alice/photo.png", "alice/../photo.png", "alice/%2e%2e", "alice/a\\b", "alice/"]) expect(ownsAttachment(path, "alice")).toBe(false);
  });
  it("reassembles Arabic UTF-8 and CRLF and reads an undelimited final result", async () => {
    const bytes = new TextEncoder().encode('data: {"type":"progress","stage":"يعمل"}\r\n\r\ndata: {"type":"result","id":"reply","text":"أهلًا"}');
    const events: ChatEvent[] = [];
    const stream = new ReadableStream<Uint8Array>({ start(c) { for (const byte of bytes) c.enqueue(Uint8Array.of(byte)); c.close(); } });
    await consumeChatStream(stream, (event) => events.push(event));
    expect(events).toEqual([{ type: "progress", stage: "يعمل" }, { type: "result", id: "reply", text: "أهلًا" }]);
  });
  it("rejects streams that finish without a result", async () => {
    const stream = new ReadableStream<Uint8Array>({ start(c) { c.close(); } });
    await expect(consumeChatStream(stream, () => {})).rejects.toThrow("انقطع الاتصال");
  });
});

describe("automatic model replacement", () => {
  it("substitutes an unavailable model with a working model", async () => {
    const calls: string[] = [];
    const result = await withModelFallback(["missing", "working", "unused"], async (model) => {
      calls.push(model); if (model === "missing") throw new Error("OpenAI 404: model not found"); return "verified answer";
    });
    expect(result).toBe("verified answer"); expect(calls).toEqual(["missing", "working"]);
  });
  for (const reason of ["OpenAI 402: payment required", "OpenAI 403: denied", "OpenAI 429: limited", "OpenAI 500: unknown outcome", "network interrupted", "provider refusal"]) {
    it(`does not replay ${reason}`, async () => {
      let calls = 0;
      await expect(withModelFallback(["first", "second"], async () => { calls++; throw new Error(reason); })).rejects.toThrow(reason);
      expect(calls).toBe(1);
    });
  }
});