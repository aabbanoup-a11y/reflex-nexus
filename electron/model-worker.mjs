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
    url: "https://huggingface.co/tensorblock/Qwen_Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q4_K_M.gguf",
    minimumBytes: 450_000_000,
  },
  "qwen3-1.7b": {
    file: "Qwen3-1.7B-Q4_K_M.gguf",
    url: "https://huggingface.co/ggml-org/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf",
    minimumBytes: 1_150_000_000,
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
  try {
    const existing = await stat(destination);
    if (existing.size >= config.minimumBytes) return destination;
  } catch {}
  const partial = destination + ".partial";
  try { await unlink(partial); } catch {}
  progress("download-start", { modelId: id });
  const response = await fetch(config.url, { redirect: "follow", signal: AbortSignal.timeout(120_000) });
  if (!response.ok || !response.body) throw new Error("تعذر تنزيل ملف النموذج " + id + " (" + response.status + ").");
  const total = Number(response.headers.get("content-length") || 0);
  const output = createWriteStream(partial);
  const reader = response.body.getReader();
  let received = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (!output.write(Buffer.from(value))) await once(output, "drain");
      if (total > 0) progress("download-progress", { modelId: id, percent: Math.min(100, Math.round(received * 100 / total)) });
    }
    output.end();
    await once(output, "finish");
    const downloaded = await stat(partial);
    if (downloaded.size < config.minimumBytes) throw new Error("ملف النموذج الذي تم تنزيله أصغر من الحجم المتوقع.");
    await rename(partial, destination);
  } catch (error) {
    output.destroy();
    try { await unlink(partial); } catch {}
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
      result[id] = { downloaded: file.size >= config.minimumBytes, bytes: file.size };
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
