const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("AbanoubAIWindows", {
  pair: (data) => ipcRenderer.invoke("abanoubai:pair", data),
  stop: () => ipcRenderer.invoke("abanoubai:stop"),
  status: () => ipcRenderer.invoke("abanoubai:status"),
});
