// Brücke für app/toast.html: nur der eine Kanal "toast" zum Hauptprozess.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("tc", {
  send: (m) => ipcRenderer.send("toast", m),
  on: (f) => ipcRenderer.on("toast", (_e, m) => f(m)),
});

window.addEventListener("click", e => {
  const tool = e.target.closest?.("[data-tc-tool]");
  if (!tool || !e.isTrusted) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  ipcRenderer.send("tc-share-tool", tool.dataset.tcTool);
}, true);
