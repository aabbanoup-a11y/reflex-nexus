import { Worker } from "node:worker_threads";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

const directory = join(tmpdir(), "abanoubai-model-smoke-" + randomUUID());
const worker = new Worker(new URL("../electron/model-worker.mjs", import.meta.url), {
  workerData: { modelDirectory: directory },
});
const request = (type, payload = {}) => new Promise((resolve, reject) => {
  const id = randomUUID();
  const timeout = setTimeout(() => reject(new Error("Model smoke test timed out: " + type)), 35 * 60 * 1000);
  const onMessage = (message) => {
    if (message?.type === "progress") {
      if (message.payload?.stage === "download-progress" && message.payload.percent % 20 === 0) {
        process.stdout.write(message.payload.modelId + " download " + message.payload.percent + "%\n");
      }
      return;
    }
    if (message?.id !== id) return;
    clearTimeout(timeout);
    worker.off("message", onMessage);
    if (message.ok) resolve(message.result);
    else reject(new Error(message.error || "Local model failed"));
  };
  worker.on("message", onMessage);
  worker.postMessage({ id, type, payload });
});
try {
  await request("prepare");
  for (const modelId of ["qwen3-0.6b", "qwen3-1.7b"]) {
    const answer = await request("chat", {
      modelId,
      maxTokens: 48,
      system: "Answer briefly in Arabic. For this test, respond with the word READY only.",
      messages: [{ role: "user", content: "اكتب READY فقط." }],
    });
    if (typeof answer !== "string" || answer.trim().length < 2) {
      throw new Error(modelId + " returned an empty response");
    }
    process.stdout.write(modelId + " inference OK: " + answer.slice(0, 100) + "\n");
  }
  process.stdout.write("Both CPU local models downloaded, loaded, and answered successfully.\n");
} finally {
  await worker.terminate();
}