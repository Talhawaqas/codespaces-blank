// The only bridge between the window and the app: a few named calls.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("agent", {
  info: () => ipcRenderer.invoke("info"),
  test: (form) => ipcRenderer.invoke("test", form),
  start: (form, dryRun) => ipcRenderer.invoke("start", { form, dryRun }),
  stop: () => ipcRenderer.invoke("stop"),
  openFolder: () => ipcRenderer.invoke("open-folder"),
  onEvent: (fn) => ipcRenderer.on("event", (_e, ev) => fn(ev)),
});
