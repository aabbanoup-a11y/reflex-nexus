// Local Qwen runtime for the standalone Windows client.
// The process is user-selected, loopback-only, and accepts only bounded chat requests.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const HOST = "127.0.0.1";
const PORT = 12345;
const BASE_URL = "http://" + HOST + ":" + PORT + "/v1";
const MAX_MESSAGES = 16;
const MAX_MESSAGE_CHARS = 6000;

function readSettings(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    return {
      runtimePath: typeof value.runtimePath === "string" ? value.runtimePath : "",
      modelPath: typeof value.modelPath === "string" ? value.modelPath : "",
      apiKey: typeof value.apiKey === "string" ? value.apiKey : crypto.randomBytes(32).toString("hex"),
    };
  } catch {
    return { runtimePath: "", modelPath: "", apiKey: crypto.randomBytes(32).toString("hex") };
  }
}

function registerLocalAI({ app, ipcMain, dialog, trustedOrigin }) {
  const assertTrustedSender = (event) => {
    let origin = "";
    try { origin = new URL(event.senderFrame?.url || "").origin; } catch { /* reject below */ }
    if (!trustedOrigin || origin !== trustedOrigin || event.senderFrame !== event.sender.mainFrame) {
      throw new Error("مصدر طلب إعداد النموذج المحلي غير موثوق.");
    }
  };
  const settingsFile = path.join(app.getPath("userData"), "local-ai-settings.json");
  let settings = readSettings(settingsFile);
  let processHandle = null;
  let lastError = null;

  const persist = () => {
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2), { mode: 0o600 });
  };
  const running = () => Boolean(processHandle && processHandle.exitCode === null && !processHandle.killed);
  const status = () => ({
    configured: Boolean(settings.runtimePath && settings.modelPath),
    runtimeSelected: Boolean(settings.runtimePath && fs.existsSync(settings.runtimePath)),
    modelSelected: Boolean(settings.modelPath && fs.existsSync(settings.modelPath)),
    running: running(),
    endpoint: running() ? BASE_URL : null,
    modelName: settings.modelPath ? path.basename(settings.modelPath) : null,
    lastError,
  });

  ipcMain.handle("abanoubai:local-ai:select-runtime", async (event) => {
    assertTrustedSender(event);
    const result = await dialog.showOpenDialog({
      title: "Select llama-server.exe",
      properties: ["openFile"],
      filters: [{ name: "Windows executable", extensions: ["exe"] }],
    });
    if (result.canceled || !result.filePaths[0]) return status();
    settings.runtimePath = result.filePaths[0];
    persist();
    return status();
  });

  ipcMain.handle("abanoubai:local-ai:select-model", async (event) => {
    assertTrustedSender(event);
    const result = await dialog.showOpenDialog({
      title: "Select the Qwen GGUF model file",
      properties: ["openFile"],
      filters: [{ name: "GGUF model", extensions: ["gguf"] }],
    });
    if (result.canceled || !result.filePaths[0]) return status();
    settings.modelPath = result.filePaths[0];
    persist();
    return status();
  });

  ipcMain.handle("abanoubai:local-ai:status", (event) => { assertTrustedSender(event); return status(); });

  ipcMain.handle("abanoubai:local-ai:start", async (event) => {
    assertTrustedSender(event);
    if (running()) return status();
    if (!settings.runtimePath || !fs.existsSync(settings.runtimePath)) {
      throw new Error("حدد ملف llama-server.exe أولاً.");
    }
    if (!settings.modelPath || !fs.existsSync(settings.modelPath) || path.extname(settings.modelPath).toLowerCase() !== ".gguf") {
      throw new Error("حدد ملف نموذج GGUF صالحاً أولاً.");
    }

    lastError = null;
    if (!settings.apiKey) settings.apiKey = crypto.randomBytes(32).toString("hex");
    persist();
    processHandle = spawn(settings.runtimePath, [
      "--model", settings.modelPath,
      "--host", HOST,
      "--port", String(PORT),
      "--api-key", settings.apiKey,
      "--ctx-size", "2048",
      "--threads", "2",
      "--parallel", "1",
      "--batch-size", "128",
      "--ubatch-size", "64",
    ], {
      cwd: path.dirname(settings.runtimePath),
      windowsHide: true,
      stdio: "ignore",
      shell: false,
    });

    processHandle.once("error", (error) => {
      lastError = "تعذر تشغيل المحرك المحلي: " + error.message;
      processHandle = null;
    });
    processHandle.once("exit", (code, signal) => {
      if (code !== 0 && code !== null) lastError = "توقف المحرك المحلي (exit " + code + ").";
      else if (signal) lastError = "توقف المحرك المحلي (" + signal + ").";
      processHandle = null;
    });
    // Wait until llama-server is actually accepting requests; spawn() alone is not readiness.
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline && running()) {
      try {
        const response = await fetch("http://" + HOST + ":" + PORT + "/health", {
          headers: { Authorization: "Bearer " + settings.apiKey },
          signal: AbortSignal.timeout(1500),
        });
        if (response.ok) return status();
      } catch { /* server is still loading the model */ }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (!running()) throw new Error(lastError || "محرك النموذج المحلي توقف أثناء بدء التشغيل.");
    throw new Error("لم يصبح النموذج المحلي جاهزًا خلال 90 ثانية. جرّب تشغيله مرة أخرى.");
  });

  ipcMain.handle("abanoubai:local-ai:stop", async (event) => {
    assertTrustedSender(event);
    if (running()) {
      const child = processHandle;
      processHandle = null;
      child.kill();
    }
    return status();
  });

  ipcMain.handle("abanoubai:local-ai:chat", async (event, input) => {
    assertTrustedSender(event);
    if (!running()) throw new Error("المحرك المحلي غير مشغّل.");
    const messages = Array.isArray(input?.messages) ? input.messages.slice(-MAX_MESSAGES) : [];
    if (!messages.length) throw new Error("أرسل رسالة واحدة على الأقل.");
    const safeMessages = messages.map((message) => {
      const role = ["system", "user", "assistant"].includes(message?.role) ? message.role : null;
      const content = typeof message?.content === "string" ? message.content.slice(0, MAX_MESSAGE_CHARS) : "";
      if (!role || !content) throw new Error("صيغة الرسائل غير صالحة.");
      return { role, content };
    });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120000);
    try {
      const response = await fetch(BASE_URL + "/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + settings.apiKey },
        body: JSON.stringify({
          model: "qwen2.5-1.5b-instruct",
          messages: safeMessages,
          temperature: 0.6,
          max_tokens: 256,
          stream: false,
        }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Local model returned HTTP " + response.status + ".");
      const payload = await response.json();
      const content = payload?.choices?.[0]?.message?.content;
      if (typeof content !== "string") throw new Error("لم يُرجع النموذج إجابة قابلة للقراءة.");
      return { content, model: "Qwen2.5-1.5B-Instruct Q4_K_M", local: true };
    } catch (error) {
      if (error.name === "AbortError") throw new Error("انتهت مهلة استجابة النموذج المحلي.");
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  });

  app.on("before-quit", () => {
    if (running()) processHandle.kill();
  });

  return { status };
}

module.exports = { registerLocalAI };
