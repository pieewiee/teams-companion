// Brücke für app/toast.html: nur der eine Kanal "toast" zum Hauptprozess.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("tc", {
  send: (m) => ipcRenderer.send("toast", m),
  on: (f) => ipcRenderer.on("toast", (_e, m) => f(m)),
});
