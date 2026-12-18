// Vorlage: main.js setzt beim Start die Skripte aus ../extension ein und schreibt das Ergebnis ins
// Benutzerverzeichnis. Läuft in jeder Teams-Seite (auch iframes), isoliert von der Seite:
// hook.js kommt in den Seitenkontext, content.js läuft hier mit einem Ersatz für chrome.runtime (-> main.js).
const { ipcRenderer, webFrame } = require("electron");


window.addEventListener("click", e => {
  const tool = e.target.closest?.("[data-tc-tool]");
  if (!tool || !e.isTrusted) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  ipcRenderer.send("tc-share-tool", tool.dataset.tcTool);
}, true);
ipcRenderer.on("tc-pcm", (_, id, bytes) => {
  window.postMessage({ __tc: "share-pcm", id, bytes }, location.origin);
});
// Nur echte Bedienung darf laufende Freigaben um Computerton ergänzen.
// Auch die von Teams geöffnete about:blank-Leiste hat diesen Preload.
window.addEventListener("click", e => {
  if (e.isTrusted && e.target.closest?.('[data-tc-sound="ready"]')) ipcRenderer.send("tc-sound-click");
}, true);

if (/^https:\/\/([a-z0-9-]+\.)*(teams\.microsoft\.com|teams\.cloud\.microsoft)$/.test(window.origin)) {
  // Teams' eigene Freigabeleiste und den Anrufmonitor als Fenster gibt es ab Werk nur im Windows-Client.
  // Die Web-App liest Übersteuerungen ihrer Einstellungen aus "tmp.settings"; damit zeichnet sie beides auch hier
  // (die Fenster dafür stellt main.js). fcmOverlayAllowList erlaubt ein eigenes Fenster nur für die Freigabeleiste.
  try {
    const want = { calling: { enablePresenterToolbarV2: true, enableDraggablePresenterToolbar: true, enablePresenterBarVisualRefresh: true },
                   core: { fcmOverlayAllowList: ["presentertoolbar"], enablePopoutWebCallMonitor: true } };
    const cur = JSON.parse(localStorage.getItem("tmp.settings") || "{}");
    for (const [cat, v] of Object.entries(want)) cur[cat] = Object.assign({}, cur[cat], v);
    localStorage.setItem("tmp.settings", JSON.stringify(cur));
  } catch {}
  webFrame.executeJavaScript((process.argv.includes("--tc-secondary") ? "window.__tcSecondary = true;\n" : "") + __HOOK__);          // Seitenkontext, vor den Skripten von Teams
  const chrome = { runtime: {
    id: "teams-app",
    lastError: undefined,
    sendMessage(msg, cb) { ipcRenderer.invoke("tc", msg).then((r) => cb && cb(r), () => cb && cb()); },
    onMessage: { addListener(fn) { ipcRenderer.on("tc", (_e, m) => fn(m)); } },
  } };
  __CONTENT__
}
