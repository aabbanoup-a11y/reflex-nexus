import { app, BrowserWindow, ipcMain } from "electron";
import { Worker } from "node:worker_threads";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { existsSync } from "node:fs";

const PORT = 41739;
const SUPABASE_URL = "https://wobfdslqlmvlatyrtgkd.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_mvMX_Ih1Dri5MOmYTq02Gw_2a_iFiwZ";
let mainWindow;
let serverProcess;
let modelWorker;
const pending = new Map();

function workerRequest(type, payload = {}) {
  if (!modelWorker) return Promise.reject(new Error("محرك النماذج المحلية غير جاهز."));
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new Error("انتهت مهلة تشغيل النموذج المحلي."));
    }, 15 * 60 * 1000);
    pending.set(id, { resolve, reject, timeout });
    modelWorker.postMessage({ id, type, payload });
  });
}

function attachWorker() {
  modelWorker = new Worker(new URL("./model-worker.mjs", import.meta.url), {
    workerData: { modelDirectory: join(app.getPath("userData"), "models") },
  });
  modelWorker.on("message", (message) => {
    if (message?.type === "progress") {
      mainWindow?.webContents.send("desktop:progress", message.payload);
      return;
    }
    const item = pending.get(message?.id);
    if (!item) return;
    clearTimeout(item.timeout);
    pending.delete(message.id);
    if (message.ok) item.resolve(message.result);
    else item.reject(new Error(message.error || "فشل تشغيل النموذج المحلي."));
  });
  modelWorker.on("error", (error) => {
    for (const item of pending.values()) {
      clearTimeout(item.timeout);
      item.reject(error);
    }
    pending.clear();
  });
}

async function startLocalServer() {
  const outputRoot = app.isPackaged
    ? join(process.resourcesPath, "app-server")
    : join(app.getAppPath(), ".output");
  const entry = join(outputRoot, "server", "index.mjs");
  if (!existsSync(entry)) throw new Error("ملفات خادم التطبيق المحلي غير موجودة داخل الحزمة.");
  serverProcess = spawn(process.execPath, [entry], {
    cwd: outputRoot,
    windowsHide: true,
    stdio: "ignore",
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      HOST: "127.0.0.1",
      PORT: String(PORT),
      SUPABASE_URL,
      SUPABASE_PUBLISHABLE_KEY,
    },
  });
  serverProcess.on("exit", (code) => {
    if (code && !app.isQuitting) console.error("Local app server exited", code);
  });
  const url = "http://127.0.0.1:" + PORT + "/";
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    if (serverProcess.exitCode !== null) throw new Error("تعذر بدء خادم التطبيق المحلي.");
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.status < 500) return url;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
  }
  throw new Error("انتهت مهلة بدء خادم التطبيق المحلي.");
}

function registerIpc() {
  ipcMain.handle("desktop:chat", (_event, payload) => workerRequest("chat", payload));
  ipcMain.handle("desktop:prepare", () => workerRequest("prepare"));
  ipcMain.handle("desktop:status", () => workerRequest("status"));
}

async function createWindow() {
  const url = await startLocalServer();
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 980,
    minHeight: 680,
    backgroundColor: "#0D0D10",
    title: "AbanoubAI Companion",
    webPreferences: {
      preload: join(app.getAppPath(), "electron", "preload.mjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  await mainWindow.loadURL(url);
  mainWindow.on("closed", () => { mainWindow = undefined; });
}

app.isQuitting = false;
app.whenReady().then(async () => {
  attachWorker();
  registerIpc();
  await createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
}).catch((error) => {
  console.error("AbanoubAI desktop startup failed", error);
  app.quit();
});

app.on("before-quit", () => {
  app.isQuitting = true;
  serverProcess?.kill();
  modelWorker?.terminate();
  for (const item of pending.values()) {
    clearTimeout(item.timeout);
    item.reject(new Error("تم إغلاق التطبيق."));
  }
  pending.clear();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
