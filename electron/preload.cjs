const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("abanoubaiDesktop", {
  chat: (payload) => ipcRenderer.invoke("desktop:chat", payload),
  prepare: () => ipcRenderer.invoke("desktop:prepare"),
  status: () => ipcRenderer.invoke("desktop:status"),
  onProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("desktop:progress", listener);
    return () => ipcRenderer.removeListener("desktop:progress", listener);
  },
});
