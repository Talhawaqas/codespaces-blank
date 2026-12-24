// The only bridge between the window and the app.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("inaya", { do: (name, args) => ipcRenderer.invoke("do", name, args), onBusy: (fn) => ipcRenderer.on("busy", () => fn()) });
