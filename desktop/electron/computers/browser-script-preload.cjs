const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("outpostBrowserScript", {
  invoke: (runId, operation, input) => ipcRenderer.invoke("outpost-browser:script-operation", { runId, operation, input }),
});
