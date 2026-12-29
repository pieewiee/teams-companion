// Vorlage: main.js setzt beim Start die Skripte aus ../extension ein und schreibt das Ergebnis ins
// Benutzerverzeichnis. Läuft in jeder Teams-Seite (auch iframes), isoliert von der Seite:
// hook.js kommt in den Seitenkontext, content.js läuft hier mit einem Ersatz für chrome.runtime (-> main.js).
const { ipcRenderer, webFrame } = require("electron");


ipcRenderer.on("tc-pcm", (_, id, bytes) => {
  window.postMessage({ __tc: "share-pcm", id, bytes }, location.origin);
});
// Nur echte Bedienung darf laufende Freigaben um Computerton ergänzen.
// Auch die von Teams geöffnete about:blank-Leiste hat diesen Preload.
function shareClick(e) {
  if (!e.isTrusted) return;
  if (e.target.closest?.('[data-tc-sound="ready"]')) ipcRenderer.send("tc-sound-click");
  const tool = e.target.closest?.("[data-tc-tool]");
  if (!tool) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  ipcRenderer.send("tc-share-tool", tool.dataset.tcTool);
}
// Teams füllt seine Leiste mit document.write(), das löscht alle Listener des Fensters. main.js erinnert laufend daran.
const listen = () => window.addEventListener("click", shareClick, true);
listen();
ipcRenderer.on("tc-listen", listen);

if (/^https:\/\/([a-z0-9-]+\.)*(teams\.microsoft\.com|teams\.cloud\.microsoft)$/.test(window.origin)) {
  // Teams' eigene Freigabeleiste und den Anrufmonitor als Fenster gibt es ab Werk nur im Windows-Client.
  // Die Web-App liest Übersteuerungen ihrer Einstellungen aus "tmp.settings"; damit zeichnet sie beides auch hier
  // (die Fenster dafür stellt main.js). fcmOverlayAllowList erlaubt ein eigenes Fenster nur für die Freigabeleiste.
  try {
    const want = { calling: { enablePresenterToolbarV2: true, enableDraggablePresenterToolbar: true, enablePresenterBarVisualRefresh: true,
                              enableModernShareTray: false },     // share-tray.js setzt auf dem bisherigen Menü auf
                   core: { fcmOverlayAllowList: ["presentertoolbar"], enablePopoutWebCallMonitor: true } };
    const cur = JSON.parse(localStorage.getItem("tmp.settings") || "{}");
    for (const [cat, v] of Object.entries(want)) cur[cat] = Object.assign({}, cur[cat], v);
    localStorage.setItem("tmp.settings", JSON.stringify(cur));
    // Ab Werk zählt Teams im Web nur Aktivität im eigenen Fenster und meldet "Abwesend", während du woanders arbeitest.
    // Einmal einschalten. Wer es danach in Teams abschaltet, behält seine Wahl.
    const PREFS = "tmp.react-web-client.local-user-preferences";
    if (!localStorage.getItem("tc.machine-activity")) {
      const prefs = JSON.parse(localStorage.getItem(PREFS) || "{}");
      prefs.web = Object.assign({}, prefs.web, { trackMachineActivity: true });
      localStorage.setItem(PREFS, JSON.stringify(prefs));
      localStorage.setItem("tc.machine-activity", "1");
    }
  } catch {}
  // Edge on Linux often supplies just text/plain. Teams can shorten that
  // text during the paste itself. Insert known titles as a single model edit
  // before Teams has an opportunity to turn the URL into a shortened label.
  function installLinkPaste() {
    window.addEventListener("tc-insert-titled-link", e => {
      if (!e.cancelable || e.target !== document.activeElement) return;
      const editor = e.target.ckeditorInstance;
      if (!editor?.model || editor.isReadOnly) return;
      const { url, title } = JSON.parse(e.detail);
      if (!/^https?:\/\/\S+$/i.test(url) || !title || title.length > 512) return;
      const model = editor.model, selection = model.document.selection;
      const key = ["href", "linkHref"].find(name => model.schema.checkAttributeInSelection(selection, name));
      if (!key) return;
      model.change(writer => {
        const attrs = Object.fromEntries(selection.getAttributes());
        attrs[key] = url;
        const inserted = model.insertContent(writer.createText(title, attrs));
        if (!inserted || inserted.isCollapsed) return;
        e.preventDefault(); // acknowledge successful insertion to the isolated preload
        writer.removeSelectionAttribute(key);
      });
    }, true);
  }
  let pastePlain = false;
  window.addEventListener("keydown", e => {
    pastePlain = e.shiftKey && ((e.ctrlKey || e.metaKey) && e.code === "KeyV" || e.key === "Insert");
  }, true);
  for (const event of ["keyup", "blur"]) window.addEventListener(event, () => { pastePlain = false; });
  window.addEventListener("paste", e => {
    const data = e.clipboardData;
    if (!e.isTrusted || e.defaultPrevented || pastePlain || !data || data.files.length ||
        data.getData("text/html") || data.getData("text/x-moz-url")) return;
    const editor = e.target.closest?.(':is([data-tid="ckeditor"],.ck-editor__editable)[contenteditable="true"]');
    if (!editor || editor !== document.activeElement) return;
    const url = data.getData("text/plain");
    if (url.length > 8192 || !/^https?:\/\/\S+$/i.test(url) || !URL.canParse(url)) return;
    const formats = ipcRenderer.sendSync("tc-copy-url", url);
    if (!formats?.["text/html"]) return;
    // The title is local. No network request or clipboard write occurs here.
    const request = new CustomEvent("tc-insert-titled-link", {
      cancelable: true, detail: JSON.stringify({ url, title: formats["text/plain"] })
    });
    if (editor.dispatchEvent(request)) return; // unavailable editor: keep the original paste
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  webFrame.executeJavaScript((process.argv.includes("--tc-secondary") ? "window.__tcSecondary = true;\n" : "") +
    "(" + installLinkPaste.toString() + ")();\n" + __HOOK__);
  // A native copy event only accepts clipboard formats during dispatch.
  // Limit the synchronous local lookup to an explicit copy of one URL.
  window.addEventListener("copy", e => {
    if (!e.isTrusted || !e.clipboardData || document.activeElement?.matches("input,textarea")) return;
    const selection = document.getSelection();
    if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return;
    const url = selection.toString().trim();
    if (url.length > 8192 || !/^https?:\/\/\S+$/i.test(url) || !URL.canParse(url)) return;
    const fragment = selection.getRangeAt(0).cloneContents();
    if (fragment.querySelector("img,table,pre,code") || fragment.querySelectorAll("a[href]").length > 1) return;
    const link = selection.anchorNode?.parentElement?.closest("a[href]") || fragment.querySelector("a[href]");
    if (link && link.href !== new URL(url).href) return;
    const formats = ipcRenderer.sendSync("tc-copy-url", url);
    if (!formats?.["text/html"]) return;
    for (const [type, value] of Object.entries(formats)) e.clipboardData.setData(type, value);
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  // CKEditor owns a separate document model. Editing only the DOM can leave
  // the outgoing message unchanged even if the draft briefly looks correct.
  function titleInEditor(url, title, display) {
    const editable = document.activeElement;
    const editor = editable?.ckeditorInstance;
    if (!editor?.model) return false;
    const model = editor.model;
    if (editor.isReadOnly || !model.document.selection.isCollapsed) return true;
    const end = model.document.selection.getFirstPosition();
    if (!end || end.offset < display.length) return true;
    const start = end.getShiftedBy(-display.length);
    const range = model.createRange(start, end);
    const items = Array.from(range.getItems());
    if (!items.length || items.some(item => !item.is("$textProxy")) ||
        items.map(item => item.data).join("") !== display) return true;
    // Teams uses "href" on text nodes. The standard CKEditor link plugin
    // uses "linkHref". Check the pasted text itself, even at a link boundary.
    const attribute = ["href", "linkHref"].find(key =>
      items.every(item => model.schema.checkAttribute(item, key)));
    if (!attribute) return true;
    // A shortened label is only eligible if every text run still links
    // to the original address, including its query and fragment.
    if (display !== url && !items.every(item => {
      const href = item.getAttribute(attribute);
      return href && URL.canParse(href) && new URL(href).href === new URL(url).href;
    })) return true;
    const attrs = Object.fromEntries(items[0].getAttributes());
    attrs[attribute] = url;
    model.change(writer => {
      writer.remove(range);
      writer.insertText(title, attrs, start);
      writer.setSelection(start.getShiftedBy(title.length));
      writer.removeSelectionAttribute(attribute);
    });
    return true;
  }
  const applyEditorTitle = (url, title, display) => webFrame.executeJavaScript(
    "(" + titleInEditor.toString() + ")(..." + JSON.stringify([url, title, display]) + ")"
  );
  const chrome = { runtime: {
    id: "teams-app",
    lastError: undefined,
    sendMessage(msg, cb) { ipcRenderer.invoke("tc", msg).then((r) => cb && cb(r), () => cb && cb()); },
    onMessage: { addListener(fn) { ipcRenderer.on("tc", (_e, m) => fn(m)); } },
  } };
  __CONTENT__
}
