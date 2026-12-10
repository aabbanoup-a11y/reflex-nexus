import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("askAssistant is authenticated and scopes attachments to the caller", async () => {
  const source = await readFile("src/lib/chat.functions.ts", "utf8");
  assert.match(source, /\.middleware\(\[requireCloudAuth\]\)/);
  assert.match(source, /const ownerPrefix = "u\/" \+ context\.userId \+ "\/"/);
  assert.match(source, /storage\.from\("artifacts"\)/);
  assert.doesNotMatch(source, /supabaseAdmin|skipSafety|chat-uploads/);
  assert.match(source, /ATTACHMENT_NOT_OWNED/);
  assert.match(source, /hasCrisisSignal\(lastUser\)/);
  assert.match(source, /لا تدّعِ إتمام أي إجراء دون نتيجة أداة موثّقة/);
});

test("phone fallback queues a request for the authenticated user", async () => {
  const source = await readFile("src/lib/chat-assistant.ts", "utf8");
  assert.match(source, /await supabase\.auth\.getUser\(\)/);
  assert.match(source, /requires_approval: true/);
  assert.match(source, /status: "queued"/);
  assert.doesNotMatch(source, /userId \? \{ data:/);
  assert.doesNotMatch(source, /status: "approved"/);
});
