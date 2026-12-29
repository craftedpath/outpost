const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("browser", {
  command: (operation, input) => ipcRenderer.invoke("outpost-browser:command", { operation, input }),
  subscribe: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("outpost-browser:state", listener);
    return () => ipcRenderer.removeListener("outpost-browser:state", listener);
  },
});
