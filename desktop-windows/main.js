const { app, BrowserWindow, ipcMain, safeStorage, shell, Notification, dialog } = require("electron");
const { registerLocalAI } = require("./local-ai");
const path = require("node:path");
const fs = require("node:fs");
const WebSocket = require("ws");

const SUPABASE_URL = "https://wobfdslqlmvlatyrtgkd.supabase.co";
const SUPABASE_KEY = "sb_publishable_mvMX_Ih1Dri5MOmYTq02Gw_2a_iFiwZ";
const APP_URL = process.env.ABANOUPAI_APP_URL || "https://reflex-nexus.lovable.app";
let socket;
let heartbeat;
let reconnectTimer;
let stopping = false;
let pairing = null;

function credentialsPath() { return path.join(app.getPath("userData"), "pairing.bin"); }
function saveCredentials(value) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows credential encryption is unavailable");
  fs.writeFileSync(credentialsPath(), safeStorage.encryptString(JSON.stringify(value)));
}
function loadCredentials() {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    return JSON.parse(safeStorage.decryptString(fs.readFileSync(credentialsPath())));
  } catch { return null; }
}
async function refreshSession() {
  if (!pairing?.refreshToken) return false;
  const response = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: pairing.refreshToken }),
  });
  if (!response.ok) return false;
  const session = await response.json();
  pairing = {
    ...pairing,
    accessToken: session.access_token,
    refreshToken: session.refresh_token,
  };
  saveCredentials(pairing);
  return true;
}
async function rest(pathname, method, body) {
  if (!pairing?.accessToken) throw new Error("Desktop is not paired");
  const send = () => fetch(`${SUPABASE_URL}/rest/v1/${pathname}`, {
    method,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${pairing.accessToken}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let response = await send();
  if (response.status === 401 && await refreshSession()) response = await send();
  if (!response.ok) throw new Error(`Supabase ${response.status}: ${await response.text()}`);
}
async function patchDevice(status) {
  if (!pairing?.deviceId) return;
  await rest(`companion_devices?id=eq.${encodeURIComponent(pairing.deviceId)}`, "PATCH", {
    status, last_seen_at: new Date().toISOString(),
  }).catch(() => {});
}
async function patchCommand(id, status, error) {
  await rest(`companion_commands?id=eq.${encodeURIComponent(id)}`, "PATCH", {
    status,
    ...(status === "running" ? { started_at: new Date().toISOString() } : {}),
    ...(["succeeded", "failed"].includes(status) ? { finished_at: new Date().toISOString() } : {}),
    ...(error ? { error: String(error).slice(0, 1000) } : {}),
  }).catch(() => {});
}
async function event(command, type, message) {
  await rest("companion_events", "POST", {
    command_id: command.id,
    device_id: pairing.deviceId,
    user_id: pairing.userId,
    event_type: type,
    message: String(message).slice(0, 4000),
  }).catch(() => {});
}
async function execute(command) {
  if (command.status !== "approved") return;
  await patchCommand(command.id, "running");
  try {
    const payload = command.payload || {};
    let result = "تم تنفيذ الأمر على كمبيوتر Windows";
    switch (command.kind) {
      case "open_url": {
        const url = new URL(String(payload.url || ""));
        if (!["http:", "https:"].includes(url.protocol)) throw new Error("يسمح بروابط HTTP وHTTPS فقط");
        await shell.openExternal(url.toString());
        result = `تم فتح الرابط: ${url.toString()}`;
        break;
      }
      case "show_notification":
        new Notification({ title: "AbanoubAI", body: String(payload.text || "").slice(0, 240) }).show();
        result = "تم عرض إشعار Windows";
        break;
      case "device_inventory":
        result = JSON.stringify({ platform: process.platform, arch: process.arch, version: app.getVersion(), hostname: require("node:os").hostname() });
        break;
      case "stop":
        await stopConnection();
        result = "تم إيقاف اتصال الكمبيوتر";
        break;
      default:
        throw new Error("هذا النوع من الأوامر غير مدعوم على Windows حتى الآن");
    }
    await event(command, "done", result);
    await patchCommand(command.id, "succeeded");
  } catch (error) {
    await event(command, "error", error.message || "فشل تنفيذ الأمر");
    await patchCommand(command.id, "failed", error.message || "فشل التنفيذ");
  }
}
function stopConnection() {
  stopping = true;
  clearTimeout(reconnectTimer);
  clearInterval(heartbeat);
  heartbeat = null;
  if (socket) { socket.removeAllListeners(); socket.close(); socket = null; }
  if (pairing) void patchDevice("offline");
}
function connect() {
  stopping = false;
  if (!pairing?.deviceId || !pairing?.accessToken || (socket && socket.readyState <= WebSocket.OPEN)) return;
  void (async () => {
    await refreshSession();
    if (!pairing?.deviceId || stopping) return;
    const endpoint = SUPABASE_URL.replace("https://", "wss://") + `/realtime/v1/websocket?apikey=${SUPABASE_KEY}&vsn=1.0.0`;
    socket = new WebSocket(endpoint);
    socket.on("open", () => {
      socket.send(JSON.stringify({
        topic: `realtime:companion-${pairing.deviceId}`,
        event: "phx_join",
        ref: "1",
        payload: {
          access_token: pairing.accessToken,
          config: { postgres_changes: [{ event: "*", schema: "public", table: "companion_commands", filter: `device_id=eq.${pairing.deviceId}` }] },
        },
      }));
      heartbeat = setInterval(() => {
        if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ topic: "phoenix", event: "heartbeat", payload: {}, ref: String(Date.now()) }));
      }, 25000);
      void patchDevice("online");
    });
    socket.on("message", (raw) => {
      try {
        const message = JSON.parse(raw.toString());
        const record = message.event === "postgres_changes" && message.payload?.data?.record;
        if (record && ["INSERT", "UPDATE"].includes(message.payload.data.type)) void execute(record);
      } catch {}
    });
    socket.on("close", () => {
      clearInterval(heartbeat);
      heartbeat = null;
      socket = null;
      void patchDevice("offline");
      if (!stopping && pairing) reconnectTimer = setTimeout(connect, 5000);
    });
    socket.on("error", () => {});
  })();
}
ipcMain.handle("abanoubai:pair", async (_event, data) => {
  if (!data?.deviceId || !data?.accessToken || !data?.refreshToken || !data?.userId) throw new Error("بيانات الربط غير مكتملة");
  stopConnection();
  pairing = { deviceId: data.deviceId, accessToken: data.accessToken, refreshToken: data.refreshToken, userId: data.userId };
  saveCredentials(pairing);
  connect();
  return { paired: true };
});
ipcMain.handle("abanoubai:stop", async () => {
  stopConnection();
  pairing = null;
  try { fs.unlinkSync(credentialsPath()); } catch {}
  return { paired: false };
});
ipcMain.handle("abanoubai:status", () => ({ paired: !!pairing?.deviceId, deviceId: pairing?.deviceId || null }));

function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 960, minHeight: 640,
    backgroundColor: "#0D0D10",
    title: "AbanoubAI",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadURL(APP_URL);
}
app.whenReady().then(() => {
  registerLocalAI({ app, ipcMain, dialog, trustedOrigin: new URL(APP_URL).origin });
  pairing = loadCredentials();
  createWindow();
  if (pairing) connect();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { stopConnection(); if (process.platform !== "darwin") app.quit(); });
app.on("before-quit", () => stopConnection());
