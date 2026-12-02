const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("AbanoubAIWindows", {
  pair: (data) => ipcRenderer.invoke("abanoubai:pair", data),
  stop: () => ipcRenderer.invoke("abanoubai:stop"),
  status: () => ipcRenderer.invoke("abanoubai:status"),
  localAI: {
    selectRuntime: () => ipcRenderer.invoke("abanoubai:local-ai:select-runtime"),
    selectModel: () => ipcRenderer.invoke("abanoubai:local-ai:select-model"),
    status: () => ipcRenderer.invoke("abanoubai:local-ai:status"),
    start: () => ipcRenderer.invoke("abanoubai:local-ai:start"),
    stop: () => ipcRenderer.invoke("abanoubai:local-ai:stop"),
    chat: (messages) => ipcRenderer.invoke("abanoubai:local-ai:chat", { messages }),
  },
});
