import { parentPort, workerData } from "node:worker_threads";
import { mkdir, rename, stat, unlink } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { once } from "node:events";
import { join } from "node:path";
import { getLlama, LlamaChatSession } from "node-llama-cpp";

const directory = workerData.modelDirectory;
const catalog = {
  "qwen3-0.6b": {
    file: "Qwen3-0.6B-Q4_K_M.gguf",
    url: "https://huggingface.co/unsloth/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q4_K_M.gguf",
    expectedBytes: 396_705_472,
  },
  "qwen3-1.7b": {
    file: "Qwen3-1.7B-Q4_K_M.gguf",
    url: "https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf",
    expectedBytes: 1_107_409_472,
  },
};

let llama;
let loadedModel;
let loadedId = "";
let busy = false;

function progress(stage, detail = {}) {
  parentPort?.postMessage({ type: "progress", payload: { stage, ...detail } });
}

async function ensureDownloaded(id) {
  const config = catalog[id];
  if (!config) throw new Error("معرف النموذج المحلي غير معروف.");
  await mkdir(directory, { recursive: true });
  const destination = join(directory, config.file);
  const partial = destination + ".partial";
  try {
    const existing = await stat(destination);
    if (existing.size === config.expectedBytes) return destination;
    await unlink(destination);
  } catch {}
  let offset = 0;
  try {
    const existingPartial = await stat(partial);
    offset = Math.min(existingPartial.size, config.expectedBytes);
    if (existingPartial.size >= config.expectedBytes) {
      await rename(partial, destination);
      return destination;
    }
  } catch {}
  progress("download-start", { modelId: id, resumedBytes: offset });
  const headers = offset > 0 ? { Range: "bytes=" + offset + "-" } : {};
  const response = await fetch(config.url, { redirect: "follow", headers, signal: AbortSignal.timeout(20 * 60 * 1000) });
  if (response.status === 416) {
    const current = await stat(partial).catch(() => ({ size: 0 }));
    if (current.size === config.expectedBytes) { await rename(partial, destination); return destination; }
    throw new Error("تعذر استكمال تنزيل النموذج؛ أعد المحاولة وسيُستأنف من الجزء المحفوظ.");
  }
  if (!response.ok || !response.body) throw new Error("تعذر تنزيل ملف النموذج " + id + " (" + response.status + ").");
  const append = offset > 0 && response.status === 206;
  if (offset > 0 && !append) offset = 0;
  const output = createWriteStream(partial, { flags: append ? "a" : "w" });
  const reader = response.body.getReader();
  let received = offset;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (!output.write(Buffer.from(value))) await once(output, "drain");
      progress("download-progress", { modelId: id, percent: Math.min(100, Math.round(received * 100 / config.expectedBytes)), receivedBytes: received, totalBytes: config.expectedBytes });
    }
    output.end();
    await once(output, "finish");
    const downloaded = await stat(partial);
    if (downloaded.size !== config.expectedBytes) throw new Error("التنزيل غير مكتمل؛ احتفظت بالجزء الذي تم تنزيله وسأستكمله في المحاولة التالية.");
    await rename(partial, destination);
  } catch (error) {
    output.destroy();
    // Keep the partial file so the next attempt can resume instead of downloading it again.
    throw error;
  }
  progress("download-complete", { modelId: id });
  return destination;
}
async function disposeLoadedModel() {
  if (loadedModel) await loadedModel.dispose();
  loadedModel = undefined;
  loadedId = "";
}

async function loadModel(id) {
  const modelPath = await ensureDownloaded(id);
  if (loadedModel && loadedId === id) return loadedModel;
  await disposeLoadedModel();
  if (!llama) {
    progress("runtime-start");
    llama = await getLlama({ gpu: false, maxThreads: 2, logLevel: "error" });
  }
  progress("model-load", { modelId: id });
  loadedModel = await llama.loadModel({ modelPath, gpuLayers: 0 });
  loadedId = id;
  progress("model-ready", { modelId: id });
  return loadedModel;
}

async function chat(payload) {
  if (busy) throw new Error("النموذج المحلي ينفذ طلبًا آخر؛ حاول بعد انتهائه.");
  busy = true;
  try {
    const id = String(payload?.modelId || "");
    const system = String(payload?.system || "أنت مساعد محلي. كن دقيقًا ولا تدّع تنفيذ أدوات غير متاحة.");
    const messages = Array.isArray(payload?.messages) ? payload.messages.slice(-8) : [];
    const model = await loadModel(id);
    const context = await model.createContext({ contextSize: 2048, batchSize: 128 });
    const session = new LlamaChatSession({
      contextSequence: context.getSequence(),
      systemPrompt: system,
    });
    const transcript = messages.map((item) => {
      const role = item.role === "assistant" ? "المساعد" : "المستخدم";
      return role + ": " + String(item.content || "").slice(0, 1600);
    }).join("\n");
    try {
      progress("model-inference", { modelId: id });
      const maxTokens = Math.max(32, Math.min(320, Number(payload?.maxTokens || 220)));
      const answer = await session.prompt(transcript + "\nأجب عن آخر رسالة للمستخدم.", { maxTokens });
      return String(answer || "").trim();
    } finally {
      session.dispose();
      await context.dispose();
    }
  } finally {
    busy = false;
  }
}

async function prepare() {
  for (const id of Object.keys(catalog)) await ensureDownloaded(id);
  return { ready: true, models: Object.keys(catalog) };
}

async function status() {
  const result = {};
  for (const [id, config] of Object.entries(catalog)) {
    try {
      const file = await stat(join(directory, config.file));
      result[id] = { downloaded: file.size === config.expectedBytes, bytes: file.size };
    } catch {
      result[id] = { downloaded: false, bytes: 0 };
    }
  }
  return { ready: Boolean(loadedModel), loadedModel: loadedId || null, models: result, runtime: "llama.cpp CPU", maxThreads: 2 };
}

parentPort?.on("message", async ({ id, type, payload }) => {
  try {
    let result;
    if (type === "chat") result = await chat(payload || {});
    else if (type === "prepare") result = await prepare();
    else if (type === "status") result = await status();
    else throw new Error("طلب محلي غير معروف.");
    parentPort?.postMessage({ id, ok: true, result });
  } catch (error) {
    parentPort?.postMessage({ id, ok: false, error: error instanceof Error ? error.message : "فشل النموذج المحلي." });
  }
});
