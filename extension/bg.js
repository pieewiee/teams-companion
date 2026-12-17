// Pop-out-Fenster: der Teams-Begleiter (Native Messaging) startet ein neues Teams-App-Fenster
// (gleiche App-URL wie das Hauptfenster -> gleiche Taskleisten-Gruppe). Der erste neue Teams-Tab
// danach bekommt den Chat zugewiesen und springt per Direktlink hinein.
const HOST = "net.local.teams_companion";
let pending = [];            // [{chat, t}]
const popouts = {};          // tabId -> {chat, navigated}
const calls = {};            // tabId -> true: Anruf-Fenster (schließt sich nach dem Gespräch)

chrome.tabs.onCreated.addListener((tab) => {
  pending = pending.filter((p) => Date.now() - p.t < 20000);
  if (pending.length) { const p = pending.shift(); popouts[tab.id] = { chat: p.chat, url: p.url, call: p.call, navigated: false }; }
});
chrome.tabs.onRemoved.addListener((id) => { delete popouts[id]; delete calls[id]; });

// Dauerhafte Verbindung zum Begleiter für Benachrichtigungen
let port = null;
const notifTab = {};   // Benachrichtigungs-ID -> Tab
const acks = {};
function nativePort() {
  if (port) return port;
  port = chrome.runtime.connectNative(HOST);
  port.onMessage.addListener((m) => {
    if (m.type === "ack" && acks[m.id]) acks[m.id](m.ok);
    if (m.type === "action" && notifTab[m.id] != null) {
      chrome.tabs.sendMessage(notifTab[m.id], { type: "notif-action", id: m.id, action: m.action, text: m.text || "" },
                              () => void chrome.runtime.lastError);
      delete notifTab[m.id];
    }
  });
  port.onMessage.addListener((m) => {
    if (m.type !== "command") return;
    if (m.cmd === "reload-all") chrome.storage.local.set({ reloadTabs: true }, () => chrome.runtime.reload());
    if (m.cmd === "reload-extension") chrome.runtime.reload();
    if (m.cmd === "dump") dump();
  });
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    port = null;
    for (const k of Object.keys(acks)) acks[k](false);
  });
  return port;
}

// Diagnose: alles landet im Journal von teams-toast.service (DIAG …), Übersicht: teams-diag
const VER = chrome.runtime.getManifest().version;
function log(text) { try { nativePort().postMessage({ action: "log", text: "[bg] " + text }); } catch (e) {} }
const TEAMS_URLS = ["https://teams.microsoft.com/*", "https://teams.cloud.microsoft/*"];
const short = (u) => { try { const x = new URL(u); return x.host.split(".")[0] + x.pathname; } catch { return String(u).slice(0, 40); } };

// Seitenzustand direkt in der Teams-Seite abfragen (hook.js setzt __tcVer/__tcInCall)
function pageState(tabId) {
  return chrome.scripting.executeScript({ target: { tabId }, world: "MAIN",
    func: () => ({ ver: window.__tcVer || null, call: !!window.__tcInCall }) })
    .then((r) => (r && r[0] && r[0].result) || { ver: null, call: false })
    .catch((e) => ({ ver: null, call: false, err: String(e.message || e) }));
}

// Nach dem Neuladen der Erweiterung hängen die Skripte offener Teams-Seiten ab (keine Karten, kein
// Anruf-Fenster). Daher Teams-Seiten neu laden – außer sie sind gerade im Gespräch.
let refreshed = false;                // onInstalled und Fern-Neuladen kommen beide: nur einmal
async function refreshTeamsTabs(why) {
  if (refreshed) return;
  refreshed = true;
  const tabs = await chrome.tabs.query({ url: TEAMS_URLS });
  for (const t of tabs) {
    const st = await pageState(t.id);
    const inCall = st.call || (!st.ver && t.audible);
    if (inCall) { log(`Tab ${t.id} (${short(t.url)}) im Gespräch – nicht neu geladen (${why})`); continue; }
    if (st.ver === VER) continue;
    log(`Tab ${t.id} (${short(t.url)}) neu geladen: Seite hatte ${st.ver || "alte/keine"} Version (${why})`);
    chrome.tabs.reload(t.id);
  }
}
chrome.runtime.onInstalled.addListener((d) => { log(`Erweiterung ${VER} gestartet (${d.reason})`); refreshTeamsTabs(d.reason); });
chrome.storage.local.get("reloadTabs", (v) => {     // Fern-Neuladen (Control reload-all)
  if (!v.reloadTabs) return;
  chrome.storage.local.remove("reloadTabs");
  refreshTeamsTabs("Fern-Neuladen");
});
try { nativePort(); } catch (e) {}   // Verbindung zum Begleiter gleich beim Start

async function dump() {
  const tabs = await chrome.tabs.query({ url: TEAMS_URLS });
  log(`Übersicht: Erweiterung ${VER}, ${tabs.length} Teams-Tabs`);
  for (const t of tabs) {
    const st = await pageState(t.id);
    log(`  Tab ${t.id} Fenster ${t.windowId}: ${short(t.url)} | Seite ${st.ver || "ALT/ABGEHÄNGT"} | ` +
        `${popouts[t.id] ? "Pop-out" : "normal"} | Gespräch ${st.call ? "ja" : "nein"}${calls[t.id] ? " (Anruf-Fenster)" : ""}` +
        `${t.audible ? " | spielt Ton" : ""} | „${(t.title || "").slice(0, 50)}“${st.err ? " | " + st.err : ""}`);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === "notif-notify") {
    notifTab[msg.id] = sender.tab && sender.tab.id;
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true; delete acks[msg.id];
      if (!ok) delete notifTab[msg.id];
      reply({ ok });
    };
    acks[msg.id] = finish;
    setTimeout(() => finish(false), 5000);
    try {
      nativePort().postMessage({ action: "notify", id: msg.id, title: msg.title, body: msg.body,
                                 icon: msg.icon, hint: msg.requireInteraction ? "sticky" : "" });
    } catch (e) { finish(false); }
    return true;
  }
  if (msg.type === "diag" || msg.type === "notif-diag") {
    try { nativePort().postMessage({ action: "log", text: (msg.type === "notif-diag" ? "[seite " : "[inhalt ") +
                                     (sender.tab ? sender.tab.id : "?") + "] " + msg.text }); } catch (e) {}
    return;
  }
  if (msg.type === "notif-reply-result") {
    try { nativePort().postMessage({ action: "reply-result", id: msg.id, ok: !!msg.ok, reason: msg.reason || "" }); } catch (e) {}
    return;
  }
  if (msg.type === "notif-close") {
    delete notifTab[msg.id];
    try { if (port) port.postMessage({ action: "close", id: msg.id }); } catch (e) {}
    return;
  }
  if ((msg.type === "popout" && (msg.chat || msg.url)) || (msg.type === "notif-meeting" && msg.url)) {
    pending.push({ chat: msg.chat, url: msg.url, call: msg.call, t: Date.now() });
    chrome.runtime.sendNativeMessage(HOST, { action: "popout" }, (resp) => {
      if (chrome.runtime.lastError) {
        // Fallback ohne Begleiter: normales Popup-Fenster von Edge
        pending.pop();
        chrome.windows.create({ url: msg.url || "https://teams.microsoft.com/l/chat/" + msg.chat + "/conversations",
                                type: "popup", width: msg.url ? 1280 : 560, height: msg.url ? 860 : 820 });
      }
      reply({ ok: true });
    });
    return true;
  }
  if (msg.type === "title-for-url") {
    const norm = (u) => { try { const x = new URL(u); x.hash = ""; return x.href.replace(/\/$/, ""); } catch { return u; } };
    const want = norm(msg.url);
    chrome.tabs.query({}, (tabs) => {
      const hit = tabs.find((t) => t.url && norm(t.url) === want) || tabs.find((t) => t.url && t.url.startsWith(msg.url));
      reply({ title: hit ? hit.title : null });
    });
    return true;
  }
  if (msg.type === "hello" && sender.tab) {
    log(`Tab ${sender.tab.id} verbunden: ${short(sender.url || sender.tab.url)}${popouts[sender.tab.id] ? " (Pop-out)" : ""}`);
    return;
  }
  if (msg.type === "notif-call" && sender.tab) {
    const id = sender.tab.id;
    log(`Tab ${id}: Gespräch ${msg.active ? "begonnen" : "beendet"}` +
        (msg.active ? (calls[id] ? " (schon bekannt)" : " -> Anruf-Fenster")
                    : popouts[id] ? " -> Besprechungsfenster schließt in 3 s" : " -> wieder normales Fenster"));
    if (msg.active && !calls[id]) {
      calls[id] = true;
      chrome.tabs.sendMessage(id, { type: "call-mode", on: true }, () => void chrome.runtime.lastError);
      // ponytail: kein neues Hauptfenster während des Gesprächs – ein zweites Teams, das parallel lädt,
      // hat am 16.12. beide Testanrufe gestört (Mikrofon). Besser: Reserve-Fenster vorab laden.
    } else if (!msg.active) {
      delete calls[id];
      chrome.tabs.sendMessage(id, { type: "call-mode", on: false }, () => void chrome.runtime.lastError);
      if (popouts[id]) setTimeout(() => chrome.tabs.remove(id, () => void chrome.runtime.lastError), 3000);
    }
    return;
  }
  if (msg.type === "popout-info") {
    const tabId = sender.tab && sender.tab.id;
    const p = popouts[tabId];
    if (!p) { reply({ popout: false }); return; }
    const go = !p.navigated;
    p.navigated = true;
    if (go && (p.url || p.call)) chrome.windows.update(sender.tab.windowId, { state: "maximized" }, () => void chrome.runtime.lastError);
    const call = !go && p.call;        // Anruf erst nach dem Laden des Chats starten, nur einmal
    if (call) p.call = null;
    reply({ popout: true, chat: p.chat, url: p.url, navigate: go, call });
  }
});
