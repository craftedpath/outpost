const { contextBridge, ipcRenderer } = require("electron");

/** The floating strip only listens. It has no way to ask main for anything. */
function subscribe(channel) {
  return (callback) => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  };
}

contextBridge.exposeInMainWorld("dictationStrip", {
  onState: subscribe("outpost:dictation-strip"),
  onLevel: subscribe("outpost:dictation-level"),
});
