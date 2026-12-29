// Microsoft Teams als eigenständige App: eigene Fenster, Tray, Pop-out-Chats, Anmeldung über den
// Identity-Broker (Gerätenachweis), Bildschirmfreigabe. Die Teams-Skripte aus ../extension laufen per
// preload.js in jeder Teams-Seite; die Benachrichtigungskarten zeigt toast.html.
const { app, BrowserWindow, Tray, Menu, Notification, dialog, webContents, ipcMain, shell, session, desktopCapturer, globalShortcut, clipboard, ClipboardItem } = require("electron");
const { execFile, spawn } = require("child_process");
const { randomUUID } = require("node:crypto");
const fs = require("fs"), path = require("path");

const { titleText, localTitle, linkFormats, publicTitle } = require("./link-title");
const { officeFile, officeRequest, isOfficeLink } = require("./office");
const { chatControl } = require("./chat-control");
const { chatService } = require("./chat-service");
const { watchIdle } = require("./idle");
const { teamsWebLink, teamsCallLink } = require("../extension/call-links");
const browserTitle = url => localTitle(url, app.getPath("home"), app.getPath("appData"));

const ROOT = path.join(__dirname, "..");
const HOME = "https://teams.cloud.microsoft/";
const ICON = path.join(__dirname, "icon.png");
const BAR = 48;               // Höhe von Teams' Kopfzeile
const MS = /(^|\.)(microsoft\.com|microsoftonline\.com|cloud\.microsoft|office\.com|office\.net|office365\.com|microsoft365\.com|live\.com|sharepoint\.com)$/;
const isMs = (u) => { try { const x = new URL(u); return x.protocol === "https:" && MS.test(x.hostname); } catch { return false; } };
const isWeb = (u) => /^https?:\/\//i.test(u || "");
// In der App bleiben nur Teams selbst und die Anmeldung; alle anderen Links öffnet der Standardbrowser.
const INAPP = /(^|\.)(teams\.microsoft\.com|teams\.cloud\.microsoft|login\.microsoftonline\.com|login\.microsoft\.com|login\.live\.com)$/;
const inApp = (u) => { try { const x = new URL(u); return x.protocol === "https:" && INAPP.test(x.hostname); } catch { return false; } };
const log = (...a) => console.log(...a);

app.setDesktopName("teams-app.desktop");
// Die Lautstärke der PipeWire-Quelle gilt auch für KRdp. Die automatische
// WebRTC-Pegelregelung darf sie bei der Freigabe nicht für alle absenken.
app.commandLine.appendSwitch("disable-features", "WebRtcAllowInputVolumeAdjustment");
// Tastenkürzel und Bildschirmfreigabe unter Wayland
app.commandLine.appendSwitch("enable-features", "GlobalShortcutsPortal,WebRTCPipeWireCapturer");
// Teams lässt unter Linux nur Edge und Chrome zu; die App ist Chromium, also ohne Electron-Kennung melden
app.userAgentFallback = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;

let mainWin = null, tray = null, quitting = false;
// Testlauf neben der echten App: unsichtbar (keine Fenster auf dem Bildschirm, kein Tray-Symbol, keine Kürzel)
const TEST = process.argv.includes("--test");
const localTitlesOnly = path.join(app.getPath("userData"), "local-titles-only");
let webTitles = !fs.existsSync(localTitlesOnly);
const info = new Map();       // webContents.id -> {call, size, shown}: Pop-out-Fenster (auch das Reservefenster)
// Reservefenster wie im Original („spare window"): ein unsichtbares, fertig geladenes Teams. Das nächste Pop-out
// übernimmt es und wechselt darin nur den Chat – ohne die Seite neu zu laden.
let spare = null, spareReady = false, currentChat = "";
let chatDuringCall = null, mainPreview = false, mainCallUi = false;
const inCall = new Set();     // webContents.id der Fenster im Gespräch

// ---------------------------------------------------------------- Teams-Links von außen (msteams: oder https:)
function linkFrom(argv) {
  return argv.map(teamsWebLink).find(Boolean)?.href || null;
}
// Outlook hängt an jeden Beitrittslink neue Kennungen. Sie unterscheiden keine Besprechung.
// Nur zum Vergleichen: Teams setzt die Parameter auch hinter "#", darum als Text.
const callKey = (url) => url.replace(/[?&](?:deeplinkId|correlationId|launchAgent|fqdn)=[^&#]*/g, "").replace(/\?/g, "&");

// ---------------------------------------------------------------- Anmeldung: PRT-Cookie vom Identity-Broker
// (himmelblau bzw. microsoft-identity-broker). Ohne Broker bleibt es bei der normalen Anmeldung.
function broker(method, request) {
  return new Promise((res, rej) => execFile("busctl", ["--user", "--json=short", "call",
    "com.microsoft.identity.broker1", "/com/microsoft/identity/broker1", "com.microsoft.identity.Broker1", method,
    "sss", "0.0", "", JSON.stringify(request)], { timeout: 10000, maxBuffer: 4 << 20 }, (err, out) => {
    try { if (err) throw err; res(JSON.parse(JSON.parse(out).data[0])); } catch (e) { rej(e); }
  }));
}
let account = null;
async function ssoHeader(url) {
  if (!account) {
    const r = await broker("getAccounts", { clientId: "88200948-af09-45a1-9c03-53cdcc75c183", redirectUri: "urn:ietf:oob" });
    account = (r.accounts || [])[0] || null;     // ponytail: erstes Konto; bei mehreren Konten wählbar machen
    if (!account) throw new Error("kein Konto im Broker");
    log("Broker-Konto gefunden");
  }
  const r = await broker("acquirePrtSsoCookie", { account, ssoUrl: url, mamEnrollment: false, authParameters: {
    account, username: account.username, ssoUrl: url, authorizationType: 8, uxContextHandle: -1,
    additionalQueryParametersForAuthorization: {}, authority: "https://login.microsoftonline.com/common",
    clientId: "d7b530a4-7680-4c23-a8bf-c52c121d2e87",
    redirectUri: "https://login.microsoftonline.com/common/oauth2/nativeclient",
    requestedScopes: ["openid", "profile", "offline_access"] } });
  return (r.cookieItems && r.cookieItems[0] && r.cookieItems[0].cookieContent) || r.cookieContent || null;
}

// ---------------------------------------------------------------- Karten: eigenes Fenster (toast.html)
// Ein durchsichtiges Fenster für alle Karten. Platz unten rechts und "immer im Vordergrund" setzt das
// KWin-Skript, unter Wayland darf ein Fenster das nicht selbst.
const TOAST_W = 372;              // wie im Original: 360 Karte + 4 + 8 Rand
// KWin erkennt am Titel, ob die Karte Tastatureingaben annehmen darf.
const TOAST_IDLE = "Teams-Benachrichtigung Hinweis", TOAST_REPLY = "Teams-Benachrichtigung Antwort";
const CALL_RE = /ruft (dich |sie )?an|is calling|calling you|eingehende[rn]? (anruf|video)|incoming (call|video)/i;
const MEET_RE = /(hat|has) (die|eine|the|a) (besprechung|meeting) (gestartet|started)|(besprechung|meeting) (hat begonnen|has started|started|gestartet|beginnt|starts)|ist der besprechung beigetreten|joined the meeting|started (the |a )?meeting|meeting (is )?(starting|in progress)|click to join|zum beitreten|(besprechung|meeting) beitreten/i;
const kindOf = (title, body) => CALL_RE.test(title + "\n" + body) ? "call"
  : /besprechung|meeting|termin/i.test(title) || MEET_RE.test(body) ? "meeting" : "chat";
// Farben und Schrift aus dem laufenden Teams: die Karte folgt Teams' Design (hell, dunkel, Kontrast)
const TOKENS = ["fontFamilyBase", "colorNeutralForegroundStaticInverted", "colorBrandForegroundOnLightSelected",
  "colorBrandBackground", "colorBrandBackgroundHover", "colorBrandBackgroundPressed", "colorBrandBackground2",
  "colorBrandForeground2", "colorPaletteRedBackground3", "colorNeutralBackground1", "colorNeutralBackground1Hover",
  "colorNeutralBackground3", "colorNeutralForeground1", "colorNeutralForeground3", "colorNeutralStroke2", "colorCompoundBrandStroke"];
const THEME_JS = `(() => { const s = getComputedStyle(document.querySelector(".fui-FluentProvider") || document.body), o = {};
  for (const k of ${JSON.stringify(TOKENS)}) o[k] = s.getPropertyValue("--" + k).trim(); return o; })()`;
const langOf = (wc) => wc.executeJavaScript("document.documentElement.lang").then(String, () => "");
const themeOf = (wc) => Promise.race([wc.executeJavaScript(THEME_JS), new Promise((r) => setTimeout(r, 500))]).catch(() => null);
const dnd = () => new Promise((res) => execFile("busctl", ["--user", "get-property", "org.freedesktop.Notifications",
  "/org/freedesktop/Notifications", "org.freedesktop.Notifications", "Inhibited"], { timeout: 2000 },
  (err, out) => res(!err && /true/.test(out))));       // Plasmas "Nicht stören"
// Feste Fenster lassen sich sonst nur vergrößern: die Mindestgröße steht auf der aktuellen Größe
const fit = (w, width, height) => { w.setMinimumSize(1, 1); w.setSize(width, height); };
let toastWin = null, toastLoaded = null;
const notifWc = new Map();
// The isolated script supplies a small base64 PNG, never a remote URL.
const cardIcon = icon => typeof icon === "string" && icon.length <= 160000 &&
  /^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(icon) ? icon : "";
function toastSend(m) {
  if (shareFrame) return Promise.resolve();
  if (!toastWin) {
    toastWin = new BrowserWindow({ width: TOAST_W, height: 150, show: false, frame: false, transparent: true,
      resizable: false, skipTaskbar: true, icon: ICON,
      webPreferences: { preload: path.join(__dirname, "toast-preload.js") } });
    toastWin.on("blur", () => { if (toastWin && !toastWin.isDestroyed()) toastWin.setTitle(TOAST_IDLE); });
    toastWin.on("closed", () => { toastWin = null; });
    toastLoaded = toastWin.loadFile(path.join(__dirname, "toast.html"));
  }
  const w = toastWin;
  return toastLoaded.then(() => { if (!w.isDestroyed()) w.webContents.send("toast", m); });
}
ipcMain.on("toast", (e, m) => {
  if (m && pickWin && !pickWin.isDestroyed() && e.sender === pickWin.webContents) {
    if (m.type === "picker-ready") { pickWin.webContents.send("toast", pickData); if (!TEST) pickWin.show(); }
    if (m.type === "pick" && pickDone) pickDone(String(m.id || ""), m.audio === true, m.controls !== false);
    return;
  }
  const bar = m && shareWins.find((w) => !w.isDestroyed() && w.webContents === e.sender);
  if (bar && m.type === "bar-size" && m.w > 0 && m.h > 0) fit(bar, Math.min(m.w, 1100), Math.min(m.h, 68));
  if (bar && m.type === "presenter" && shareFrame) {
    if (shareFrame.isDestroyed()) return shareEnd();
    if (m.action === "meeting" || m.action === "chat") show(BrowserWindow.fromWebContents(webContents.fromFrame(shareFrame)));
    if (m.action === "sound") return toggleShareAudio();
    if (["mic", "camera", "motion", "pause", "chat"].includes(m.action))
      shareFrame.send("tc", { type: "presenter", action: m.action });
  }
  if (bar && m.type === "share-stop") {
    try { shareFrame.send("tc", { type: "share-stop" }); } catch {}
    // Rahmen erst entfernen, wenn die Spur wirklich beendet ist.
    if (!shareFrame || shareFrame.isDestroyed()) shareEnd();
  }
  if (!toastWin || e.sender !== toastWin.webContents || !m) return;
  if (m.type === "size") {
    if (!(m.h > 0)) return toastWin.hide();
    fit(toastWin, TOAST_W, Math.min(Math.ceil(m.h), 900));
    if (!TEST && !toastWin.isVisible()) {
      toastWin.setTitle(TOAST_IDLE);
      toastWin.showInactive();
    }
  }
  if (m.type === "reply-focus" && toastWin.isVisible()) {
    toastWin.setTitle(TOAST_REPLY);
    toastWin.focus();
  }
  if (m.type === "action") {
    const n = notifWc.get(m.id); notifWc.delete(m.id);
    if (!n || n.wc.isDestroyed()) return;
    if (["click", "join", "accept", "video"].includes(m.action)) show(BrowserWindow.fromWebContents(n.wc));
    try { n.frame.send("tc", { type: "notif-action", id: m.id, action: m.action, text: String(m.text || "") }); } catch {}
  }
  if (m.type === "reply-failed") {          // nichts verlieren: Text in die Zwischenablage, Teams nach vorn
    clipboard.writeText(String(m.text || ""));
    new Notification({ title: "Antwort nicht automatisch gesendet",
                       body: "Teams ist geöffnet, deine Antwort liegt in der Zwischenablage.", icon: ICON }).show();
    show(mainWin);
  }
});

// ---------------------------------------------------------------- Bildschirmfreigabe: eigene Auswahl
// Wie im Windows-Client wählt man direkt im Teilen-Menü von Teams (share-tray.js). Beim Wechseln und als Rückfall
// öffnet sich ein eigenes Fenster (sharepicker.html). Die Liste und
// den Start ohne Plasma-Dialog besorgt der Dienst bin/teams-share-portal; hängt er nicht im Portal
// (Active() falsch), bleibt es beim Plasma-Dialog.
const shareSvc = (method, arg) => new Promise((res, rej) => execFile("busctl", ["--user", "--json=short", "--timeout=8", "call",
  "org.freedesktop.impl.portal.desktop.teamsapp", "/net/local/TeamsShare", "net.local.TeamsShare", method]
  .concat(arg === undefined ? [] : ["s", arg]), { timeout: 10000, maxBuffer: 64 << 20 },
  (err, out) => { try { if (err) throw err; res(out.trim() ? JSON.parse(out).data[0] : null); } catch (e) { rej(e); } }));   // ohne Rückgabe: leer
let pickWin = null, pickData = null, pickDone = null, selectTimer = null;
let shareMenu = null;              // Teilen-Menü von Teams: { frame, list, pick, until }
async function shareSources() {    // → Bildschirme und Fenster mit Vorschaubild oder undefined (Dienst nicht verfügbar)
  try {
    if (!await shareSvc("Active")) throw new Error("Dienst hängt nicht im Portal");
    return JSON.parse(await shareSvc("Sources"));
  } catch (e) {
    log("Freigabe: eigene Auswahl nicht verfügbar:", String(e && e.message || e).slice(0, 200));
  }
}
async function pickSource(wc, audioRequested, includeSound, job) {     // → gewählter Eintrag, null (abgebrochen) oder undefined (Plasma fragt)
  const called = inCall.has(wc.id), list = await shareSources();
  if (!list) return undefined;
  pickData = Object.assign({ type: "sources", sound: audioRequested ? !!includeSound : null, theme: await themeOf(wc), lang: await langOf(wc) }, list);
  if (wc.isDestroyed() || called && !inCall.has(wc.id) || job && job !== changing) return null;      // Gespräch oder Freigabe ist inzwischen zu Ende
  if (pickWin && !pickWin.isDestroyed()) pickWin.destroy();
  const w = pickWin = new BrowserWindow({ parent: BrowserWindow.fromWebContents(wc), modal: !TEST, width: 720, height: 580, show: false,
    frame: false, resizable: false, icon: ICON, webPreferences: { preload: path.join(__dirname, "toast-preload.js") } });
  return new Promise((res) => {
    pickDone = (id, audio, controls) => {
      pickDone = null;
      if (!w.isDestroyed()) w.destroy();
      const item = id && list.screens.concat(list.windows).find(x => x.id === id);
      res(item ? { ...item, controls, audio: !!audioRequested && audio } : null);
    };
    w.on("closed", () => { if (pickDone) pickDone(""); });
    w.loadFile(path.join(__dirname, "sharepicker.html"));
  });
}

function callEnded(wc) {           // Ohne Gespräch gibt es nichts mehr zu teilen: offene Auswahl schließen
  const was = inCall.delete(wc.id);
  if (was && pickDone && pickWin?.getParentWindow()?.webContents === wc) pickDone("");
  return was;
}

// ---------------------------------------------------------------- Bildschirmfreigabe: Rahmen und Freigabeleiste
// Wie im Windows-Client: 5 px roter Rahmen um den geteilten Bildschirm und oben eine Leiste zum Beenden.
// Vier klickdurchlässige Streifen. KWin setzt Lage, Stapelreihenfolge und Aufnahmeschutz.
let presenterBar = null, presenterState = null;
let shareWins = [], shareFrame = null;
let sharePick = null;              // was in der eigenen Auswahl gewählt wurde; null: Plasma-Dialog
let remoteOverlay = false, showFallback = null;
let teamsBar = null;               // Teams' eigene Freigabeleiste, wenn die Web-App sie geöffnet hat
const SOUND_JS = fs.readFileSync(path.join(__dirname, "sound.js"), "utf8");
const BAR_FIT_JS = fs.readFileSync(path.join(__dirname, "presenter.js"), "utf8");
// Unter Wayland setzt KWin die Position. Nur feste Signale des zugehörigen Fensters übernehmen.
function attachGrip(w, title) {
  w.on("page-title-updated", (e, value) => {
    e.preventDefault();
    if (value === "tc-grip-down" || value === "tc-grip-up")
      w.setTitle(title() + (value === "tc-grip-down" ? " moving" : ""));
  });
}
// Ziel für das KWin-Skript: Ausgang, "win:<Fensterkennung>" (eigene Auswahl), sonst was der Plasma-Dialog ergab, "-": (noch) unbekannt
let plasmaPick = "- - 0x0";
const barTitle = () => "Teams-Freigabeleiste " + (sharePick ? encodeURIComponent(sharePick.name || "win:" + sharePick.id) + " - 0x0" : plasmaPick) +
  (remoteOverlay ? " rdp" : "");
const sameFrame = (a, b) => !!a && !!b && a.processId === b.processId && a.routingId === b.routingId;
// Nur der Hauptprozess autorisiert das Entstummen für diese Freigabe. Der
// Schlüssel bleibt außerhalb von DOM, postMessage und den Statusmeldungen.
const soundKeys = new WeakMap();
let inhibit = null, menuOwner = null, audioCapture = null, nextAppId = 0, selectedStream = null;
let changing = null, previewTimer = null, previewOwner = null, devices;
const { audioPreferences, applications, capture } = require("./audio");
function privacy(on) {
  if (mainWin && !mainWin.isDestroyed())
    mainWin.webContents.send("tc", { type: "presenting", on });
  if (!on) {
    inhibit?.stdin.end();
    inhibit = null;
    return;
  }
  notifWc.clear();
  if (toastWin && !toastWin.isDestroyed()) { toastWin.destroy(); toastWin = null; }
  if (inhibit) return;
  const child = inhibit = spawn(path.join(ROOT, "bin/teams-presentation"), [], { stdio: ["pipe", "ignore", "ignore"] });
  child.stdin.on("error", () => {});
  child.on("error", () => {});
  child.on("close", () => { if (inhibit === child) { inhibit = null; log("Plasma: Benachrichtigungssperre nicht verfügbar"); } });
}

function stopAppAudio() {
  audioCapture?.stop();
  audioCapture = null;
}
async function chooseAudio(stream, frame) {
  if (frame !== shareFrame || frame.isDestroyed() || audioRequest) return;
  if (stream && !(await applications()).some(a => a.id === stream.id && a.label === stream.label)) {
    if (frame === shareFrame) await toolMenu(frame, ownerBar());
    return;
  }
  if (frame !== shareFrame || frame.isDestroyed()) return;
  selectedStream = stream;
  stopAppAudio();
  const id = stream ? ++nextAppId : null;
  const ok = await frame.executeJavaScript("window.__tcSound.application(" + JSON.stringify(id) + ")", true);
  if (!ok || frame !== shareFrame) return;
  if (!stream) {
    // Switching from app audio to system audio is an explicit user choice.
    return toggleShareAudio(true);
  }
  const stop = capture(stream.id, bytes => {
    if (frame === shareFrame && !frame.isDestroyed() && audioCapture?.id === id)
      frame.send("tc-pcm", id, bytes);
  }, () => {
    if (audioCapture?.id !== id) return;
    audioCapture = null;
    if (frame === shareFrame && !frame.isDestroyed())
      frame.executeJavaScript("window.__tcSound.application(null)").catch(() => {});
  });
  audioCapture = { id, stop, stream: stream.id };
}
function ownerBar() { return teamsBar?.readyForShare ? teamsBar : presenterBar; }
async function toolMenu(frame, owner) {      // der Pfeil neben dem Ton-Schalter der Leiste
  const [sources, lang] = await Promise.all([
    applications().catch((e) => { log("Tonquellen nicht lesbar:", e.message); return []; }),      // Wechseln und Vorschau gehen auch ohne
    langOf(owner.webContents)]), de = /^de/i.test(lang);
  if (frame !== shareFrame || !owner || owner.isDestroyed()) return;
  const option = (label, stream) => ({
    label: label.replace(/&/g, "&&"), type: "checkbox",
    checked: stream ? audioCapture?.stream === stream.id : !!presenterState?.sound?.on && !audioCapture,
    click: () => chooseAudio(stream, frame).catch(() => log("Tonquelle nicht verfügbar"))
  });
  const items = [
    { label: de ? "Fenster oder Bildschirm wechseln …" : "Share a different window or screen…",
      click: () => switchSource(frame).catch(() => log("Quelle konnte nicht gewechselt werden")) },
    { label: de ? "Gesendetes Bild anzeigen" : "Show the outgoing picture", type: "checkbox", checked: !!previewTimer, click: () => preview(frame, owner) },
    { type: "separator" }, { label: de ? "Ton teilen von" : "Share sound from", enabled: false },
    option(de ? "Gesamter Computer" : "Whole computer", null), ...sources.map(s => option(s.label, s))];
  if (!sources.length) items.push({ label: de ? "Keine andere App spielt Ton ab" : "No other app is playing sound", enabled: false });
  await frame.executeJavaScript("window.__tcPresentation?.hold(true)");
  const resume = () => {
    menuOwner = null;
    if (!frame.isDestroyed()) frame.executeJavaScript("window.__tcPresentation?.hold(false)").catch(() => {});
  };
  if (frame !== shareFrame || owner.isDestroyed()) return resume();
  menuOwner = owner;                       // Teams klappt die Leiste derweil ein. Ihr Fenster bleibt stehen, sonst wandert das Menü mit.
  try { Menu.buildFromTemplate(items).popup({ window: owner, callback: resume }); }
  catch { resume(); }
}

function stopPreview() {
  clearInterval(previewTimer);
  previewTimer = null;
  if (previewOwner && !previewOwner.isDestroyed())
    previewOwner.webContents.executeJavaScript("window.__tcPreview?.(null)").catch(() => {});
  previewOwner = null;
}
function preview(frame, owner) {
  if (previewTimer) {
    stopPreview();
    return;
  }
  let busy = false;
  const tick = async () => {
    if (frame !== shareFrame || frame.isDestroyed() || owner.isDestroyed()) return stopPreview();
    if (busy) return;
    busy = true;
    try {
      const url = await frame.executeJavaScript("window.__tcPresentation?.preview()");
      if (previewTimer === timer && typeof url === "string" && url.startsWith("data:image/jpeg;base64,") && url.length < 400000)
        await owner.webContents.executeJavaScript("window.__tcPreview?.(" + JSON.stringify(url) + ")");
    } catch {} finally { busy = false; }
  };
  previewOwner = owner;
  const timer = previewTimer = setInterval(tick, 400);
  tick();
}
async function switchSource(frame) {
  if (changing || audioRequest || pickDone) return;
  const job = changing = { frame, pick: null };
  try {
    const result = await frame.executeJavaScript("window.__tcPresentation?.switchSource()", true);
    if (!result || changing !== job || frame !== shareFrame) return;
    sharePick = job.pick;
    await shareStart(frame, "", (result.width | 0) + "x" + (result.height | 0), result.cropped, true);
  } finally {
    if (changing === job) {
      changing = null;
      shareSvc("Select", "").catch(() => {});
    }
  }
}
ipcMain.on("tc-share-tool", (e, action) => {
  const owner = BrowserWindow.fromWebContents(e.sender);
  const frame = shareFrame;
  if (!owner || !frame || frame.isDestroyed() || changing ||
      !(owner === presenterBar || (owner === teamsBar && owner.readyForShare))) return;
  if (action === "menu") toolMenu(frame, owner).catch(e => log("Menü der Leiste:", String(e?.message || e).slice(0, 200)));
});

let audioRequest = null;
ipcMain.on("tc-sound-click", e => {
  const panel = teamsBar && !teamsBar.isDestroyed() && teamsBar.readyForShare && e.sender === teamsBar.webContents;
  if (panel || sameFrame(shareFrame, e.senderFrame)) toggleShareAudio();
});
async function toggleShareAudio(forceSystem = false) {
  const frame = shareFrame, sound = presenterState?.sound;
  if (!frame || frame.isDestroyed() || (!sound?.enabled && !forceSystem) || audioRequest || changing) return;
  if (!forceSystem && !sound.on && selectedStream) {
    return chooseAudio(selectedStream, frame).catch(() => log("Tonquelle nicht verfügbar"));
  }
  const request = audioRequest = { frame, allow: !sound?.prepared && (forceSystem || !sound.on), expires: Date.now() + 2000 };
  try {
    await frame.executeJavaScript("window.__tcSound?.toggle?.(" + JSON.stringify(soundKeys.get(frame)) + ")", true);
  } catch { log("Computerton konnte nicht umgeschaltet werden"); }
  finally { if (audioRequest === request) audioRequest = null; }
}
// Was geteilt wird, wählt der Plasma-Dialog. KWin nennt seinen Aufnahme-Stream "kwin-screencast-<Ausgang>"
// (bei Fenstern nach dem Programm). Gesucht ist der Stream, der seit der Anfrage neu ist und den Chromium
// abnimmt; Plasmas eigene Fenstervorschauen heißen genauso und zählen nicht.
const pwDump = () => new Promise((res) => execFile("pw-dump", { timeout: 4000, maxBuffer: 64 << 20 },
  (err, out) => { try { res(JSON.parse(out)); } catch { res([]); } }));
const pwProps = (o) => (o && o.info && o.info.props) || {};
const castNodes = (objs) => objs.filter((o) => /Node$/.test(o.type) && /^kwin-screencast-/.test(pwProps(o)["media.name"] || ""));
let preNodes = new Set();          // Aufnahme-Streams, die es schon vor der Anfrage gab
function sharedTarget(objs, pre) { // → { name, seen } ; name null: (noch) kein passender Stream
  const byId = new Map(objs.filter((o) => /Node$/.test(o.type)).map((o) => [o.id, pwProps(o)]));
  const taker = new Map();
  for (const o of objs) if (/Link$/.test(o.type) && o.info) taker.set(o.info["output-node-id"], byId.get(o.info["input-node-id"]) || {});
  const cand = castNodes(objs).map((o) => {
    const t = taker.get(o.id), who = t ? t["node.name"] + "/" + t["media.name"] : "";
    const rank = pre.has(o.id) || /plasmashell|portal/i.test(who) ? 0 : !t ? 1 : /webrtc/i.test(who) ? 3 : 2;
    return { name: pwProps(o)["media.name"].slice(16), rank, id: o.id, who };
  });
  const best = cand.filter((c) => c.rank).sort((x, y) => x.rank - y.rank || x.id - y.id).pop();
  return { name: best ? best.name : null, seen: cand.map((c) => `${c.name}<-${c.who || "niemand"}(${c.rank})`).join(", ") };
}
if (TEST) {                   // Selbstprüfung der Zuordnung
  const n = (id, node, media) => ({ id, type: "PipeWire:Interface:Node", info: { props: { "node.name": node, "media.name": media } } });
  const l = (x, y) => ({ id: 0, type: "PipeWire:Interface:Link", info: { "output-node-id": x, "input-node-id": y } });
  const plasma = [n(1, "kwin_wayland", "kwin-screencast-org.kde.dolphin"), n(2, "plasmashell", "plasma-screencast-node-1"), l(1, 2)];
  console.assert(sharedTarget(plasma.concat([n(3, "kwin_wayland", "kwin-screencast-DP-1"), n(4, "teams-app", "webrtc-consume-stream"), l(3, 4)]),
    new Set()).name === "DP-1", "sharedTarget");
  console.assert(sharedTarget(plasma, new Set()).name === null, "sharedTarget: Plasma-Vorschau zählt nicht");
  console.assert(sharedTarget([n(3, "kwin_wayland", "kwin-screencast-DP-1"), n(5, "kwin_wayland", "kwin-screencast-eDP-1")], new Set([3])).name === "eDP-1",
    "sharedTarget: nur neue Streams");
}
async function sharedOutput() {
  let r = { name: null, seen: "" };
  for (let i = 0; i < 10 && r.name === null; i++) {      // der Stream entsteht erst kurz nach der Zusage
    await new Promise((res) => setTimeout(res, 400));
    r = sharedTarget(await pwDump(), preNodes);
  }
  if (r.name === null) log("Freigabe: Ziel nicht erkannt. Streams:", r.seen || "keine");
  return r.name || "";
}
function shareEnd(rebuild = false) {
  stopPreview();
  if (!rebuild) {
    if (changing && pickDone) pickDone("");
    changing = null;
    if (shareFrame) soundKeys.delete(shareFrame);
    selectedStream = null;
    stopAppAudio();
    privacy(false);
  }
  audioRequest = null;
  for (const w of shareWins) if (!w.isDestroyed()) w.destroy();
  shareWins = []; shareFrame = null; presenterBar = null; presenterState = null;
  remoteOverlay = false; showFallback = null; plasmaPick = "- - 0x0";
  if (teamsBar && !teamsBar.isDestroyed()) { teamsBar.readyForShare = false; teamsBar.hide(); }
}
async function shareStart(frame, forced, size, cropped = false, rebuild = false) {
  const state = presenterState;
  shareEnd(rebuild); shareFrame = frame;
  if (rebuild) presenterState = state;
  if (frame) privacy(true);
  const current = shareWins, opener = frame && webContents.fromFrame(frame);
  // Einzelfenster enthalten keine fremden Oberflächen. Auf dem RDP-Bildschirm erst
  // nach Bestätigung des zugeschnittenen Streams die lokale Leiste freigeben.
  remoteOverlay = !!frame && !!sharePick && (sharePick.name === "Virtual-Remote Monitor" ? cropped :
    !sharePick.name && sharePick.out === "Virtual-Remote Monitor");
  const mode = remoteOverlay ? " rdp" : "";
  // Ziel für das KWin-Skript: Ausgang, "win:<Fensterkennung>" (eigene Auswahl) oder Programm (Plasma-Dialog)
  const out = encodeURIComponent(forced || (sharePick ? sharePick.name || "win:" + sharePick.id : await sharedOutput()) || "-");
  if (shareWins !== current) return;                      // inzwischen beendet
  plasmaPick = `${out} - ${size}`;
  // Stand solange auf dem aktiven Bildschirm. Wird sie gerade gezogen, folgt der Titel beim Loslassen.
  if (teamsBar?.readyForShare && !teamsBar.getTitle().endsWith(" moving")) teamsBar.setTitle(barTitle());
  log("Freigabe begonnen, Ziel:", out, mode);
  const mk = (title, opts) => {
    const w = new BrowserWindow(Object.assign({ show: false, frame: false, skipTaskbar: true, title, icon: ICON }, opts));
    if (title.startsWith("Teams-Freigabeleiste ")) attachGrip(w, () => title);
    else w.on("page-title-updated", (e) => e.preventDefault());
    if (title.startsWith("Teams-Freigaberahmen ")) w.setIgnoreMouseEvents(true);
    // Unter Last bleibt ready-to-show bei versteckten Fenstern manchmal aus. Dann kurz nach dem Laden zeigen.
    Promise.race([new Promise(done => w.once("ready-to-show", done)),
      new Promise(done => w.webContents.once("did-finish-load", () => setTimeout(done, 500)))])
      .then(() => { if (!TEST && !w.isDestroyed()) w.showInactive(); });
    shareWins.push(w);
    return w;
  };
  for (const side of ["top", "bottom", "left", "right"])
    mk(`Teams-Freigaberahmen ${out} ${side} ${size}${mode}`, { width: 5, height: 5, hasShadow: false, backgroundColor: "#ff0000" })
      .loadURL("data:text/html,<body style='margin:0;background:red'>");
  // Erst Teams selbst öffnen lassen. Lädt das Original schon, bis zu 4,5 s darauf warten, damit keine
  // zweite Leiste aufblitzt. Kommt es noch später, die Ersatzleiste schließen.
  const deadline = Date.now() + 4500;
  const fallback = async () => {
    if (shareWins !== current || !current.length || (presenterBar && !presenterBar.isDestroyed())) return;
    if (teamsBar?.readyForShare) return;
    if (teamsBar && teamsBar.opener === opener && Date.now() < deadline) return void setTimeout(fallback, 200);
    const bar = presenterBar = mk(`Teams-Freigabeleiste ${out} - ${size}${mode}`, { width: 800, height: 64, transparent: true, resizable: false,
      webPreferences: { preload: path.join(__dirname, "toast-preload.js") } });
    log("Freigabeleiste: lokale Steuerung");
    await bar.loadFile(path.join(__dirname, "sharebar.html")).catch(() => {});
    if (!bar.isDestroyed()) await bar.webContents.executeJavaScript(BAR_FIT_JS).catch(() => {});
    if (!bar.isDestroyed()) bar.webContents.send("toast", { type: "presenter", state: presenterState, window: !!sharePick && !sharePick.name });
  };
  showFallback = fallback;
  setTimeout(fallback, 1100);
}

// ---------------------------------------------------------------- Fenster
let wantMax = false;          // Hauptfenster war zuletzt maximiert: beim ersten Anzeigen wiederherstellen
function show(w) {
  if (TEST || !w || w.isDestroyed()) return;
  if (w.isMinimized()) w.restore();
  w.show();
  if (w === mainWin && wantMax) { wantMax = false; w.maximize(); }
  w.focus();
}
function chatWindow() { return chatDuringCall?.win || mainWin; }
// Gespräch, Vorschau oder Freigabe: Dieses Fenster darf kein Link von außen ersetzen.
function busy(w) {
  const wc = w.webContents;
  return inCall.has(wc.id) || (w === mainWin && mainPreview) || !!info.get(wc.id)?.preview ||
    (!!shareFrame && !shareFrame.isDestroyed() && webContents.fromFrame(shareFrame) === wc);
}
function chatWindows() {
  // Only actual chat windows. Never expose a hidden spare, call, sign-in
  // popup, presenter toolbar or notification to the local integration.
  return BrowserWindow.getAllWindows().filter(w => {
    if (w.isDestroyed() || w === spare || inCall.has(w.webContents.id)) return false;
    if (w === mainWin) return !mainPreview;
    const p = info.get(w.webContents.id);
    return p && !p.dedicated && !p.preview;
  });
}
function toggle() { const w = chatWindow(); if (w.isVisible() && w.isFocused()) w.hide(); else show(w); }
function unread() { const m = /^\((\d+)\)/.exec(mainWin.getTitle()); return m ? +m[1] : 0; }

function openOffice({ url, link }) {
  const child = spawn(path.join(app.getPath("home"), ".local", "bin", "ms365"), ["open-uri", link], { stdio: "ignore", detached: true });
  child.once("error", () => shell.openExternal(url));      // nicht installiert. Lehnt der Starter ab, meldet er es selbst.
  child.unref();
}

function teamsOrigin(url) {
  try {
    const origin = new URL(url).origin;
    return origin === "https://teams.cloud.microsoft" || origin === "https://teams.microsoft.com";
  } catch { return false; }
}

function guard(wc, child) {   // Links gehen in den Standardbrowser, nur Teams und Anmelde-Popups bleiben in der App
  // Manche Teams-Aktionen navigieren direkt oder rufen window.open auf, ohne einen Link anzuklicken.
  function openCall(url) {
    if (info.get(wc.id)?.dedicated || !teamsCallLink(url)) return false;
    popout({ url });
    return true;
  }
  // Desktop requests arrive as popups, direct navigation or a hidden frame.
  // Handle them before the browser rules, without enabling generic openExternal.
  let asking = false;
  async function openDocument(url, source) {
    const request = officeRequest(url);
    if (!request || asking || !teamsOrigin(wc.mainFrame.origin) || (source && !teamsOrigin(source))) return;
    // Popup requests for these links never name their sender. With someone else's page embedded, let the user decide.
    if (!source && wc.mainFrame.framesInSubtree.some(f => isWeb(f.url) && !isMs(f.url))) {
      asking = true;
      const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(wc), { type: "question", message: `Datei in ${request.name} öffnen?`,
        detail: request.url.slice(0, 300), buttons: ["Öffnen", "Abbrechen"], defaultId: 1, cancelId: 1 }).catch(() => ({}));
      asking = false;
      if (response !== 0) return;
    }
    openOffice(request);
  }
  if (child) wc.on("will-prevent-unload", e => { if (quitting) e.preventDefault(); });     // sonst hängt das Beenden
  wc.on("will-frame-navigate", e => {
    if (!isOfficeLink(e.url)) return;
    e.preventDefault();
    openDocument(e.url, e.initiator?.origin);
    if (child && e.isMainFrame && wc.getURL() === "about:blank") BrowserWindow.fromWebContents(wc)?.close();
  });
  wc.setWindowOpenHandler(({ url, frameName, referrer }) => {
    if (isOfficeLink(url)) {
      openDocument(url, referrer?.url);
      return { action: "deny" };
    }
    if (openCall(url)) return { action: "deny" };
    // Teams' Anrufmonitor (hook.js, Document Picture-in-Picture): kleines Fenster, das über allem schwebt.
    // Der feste Titel sagt dem KWin-Skript, dass es im Vordergrund bleiben soll.
    if (url === "about:blank" && frameName === "tc-pip" && isMs(wc.getURL()))
      return { action: "allow", overrideBrowserWindowOptions: { title: "Teams-Anrufmonitor", icon: ICON, autoHideMenuBar: true, show: !TEST } };
    // Teams' eigene Freigabeleiste: leeres Fenster, das die Web-App selbst befüllt; ihre Wünsche stehen als
    // Parameter in der Adresse. Anzeigen, Größe und Platz übernimmt die App (im Web-Modus kann Teams das nicht).
    if (/^about:blank\?/.test(url) && isMs(wc.getURL())) {
      const q = new URL(url).searchParams;
      log("Teams-Fenster angefordert:", url.slice(0, 300));
      if (q.get("frame") === "false" && q.get("alwaysOnTop") === "true")
        return { action: "allow", overrideBrowserWindowOptions: { title: barTitle(), icon: ICON,
          webPreferences: { preload: PRELOAD }, width: 920, height: 68, show: false, frame: false, transparent: true, resizable: false, skipTaskbar: true, hasShadow: false } };
      return { action: "deny" };
    }
    if (TEST && url === "about:blank") return { action: "allow", overrideBrowserWindowOptions: { show: false } };
    if (url === "about:blank" || inApp(url)) return { action: "allow" };
    if (isWeb(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => {
    const routed = openCall(url);
    if (!routed && (inApp(url) || /^https:\/\/login\./.test(wc.getURL()))) return; // Anmeldung darf zum Firmen-Login weiterleiten
    e.preventDefault();
    if (!routed && isWeb(url)) shell.openExternal(url);
    // Teams öffnet manche Links erst als leeres Fenster und lädt dann die Adresse: das leere Fenster wieder schließen
    if (child && /^(about:blank)?$/.test(wc.getURL())) BrowserWindow.fromWebContents(wc)?.close();
  });
  wc.on("did-create-window", (w, d) => {
    w.setMenuBarVisibility(false); guard(w.webContents, true);
    if (d.frameName === "tc-pip") w.on("page-title-updated", (e) => e.preventDefault());
    if (/^about:blank\?/.test(d.url)) {            // Teams' Freigabeleiste
      attachGrip(w, barTitle);
      w.setTitle(barTitle());
      teamsBar = w; w.opener = wc;
      // 68 px plus 8 px oberer Abstand bleiben innerhalb des geschützten RDP-Streifens.
      let last = "", busy = false;
      const timer = setInterval(async () => {
        if (w.isDestroyed()) return clearInterval(timer);
        if (!shareFrame || teamsBar !== w || busy || wc !== webContents.fromFrame(shareFrame)) return;
        busy = true;
        const sound = presenterState?.sound;
        const audio = { enabled: !!sound?.enabled, on: !!sound?.on, busy: !!sound?.busy, error: !!sound?.error, appId: !!sound?.appId, appSelected: !!sound?.appSelected };
        const sync = "window.__tcSound.sync(" + JSON.stringify(audio) + ", true);";
        w.webContents.send("tc-listen");
        const m = await w.webContents.executeJavaScript(SOUND_JS + sync + BAR_FIT_JS).catch(() => null);
        busy = false;
        if (!m || w.isDestroyed() || teamsBar !== w || !shareFrame) return;
        // So breit wie der Inhalt: Rest der Fläche wäre unsichtbar, finge aber Klicks ab und schöbe die Leiste aus der Mitte.
        const size = [Math.min(1280, m.width + 20), m.compact ? 50 : 68];
        if (menuOwner !== w && size.join() !== last) { last = size.join(); fit(w, size[0], size[1]); }
        if (!w.readyForShare) {
          w.setTitle(barTitle());
          w.readyForShare = true;
          if (!TEST) w.showInactive();
          if (presenterBar && !presenterBar.isDestroyed()) presenterBar.destroy();
          presenterBar = null;
          log("Freigabeleiste: Teams-Original", size.join("x"));
        }
      }, 140);
      w.on("closed", () => {
        clearInterval(timer);
        if (teamsBar === w) {
          teamsBar = null;
          if (showFallback) setTimeout(showFallback, 350);
        }
      });
    }
  });
  // Rechtsklick-Menü (Electron bringt keins mit). Teams' eigene Menüs, z. B. auf Nachrichten, haben Vorrang.
  wc.on("context-menu", (_e, p) => {
    const t = (p.dictionarySuggestions || []).map((x) => ({ label: x, click: () => wc.replaceMisspelling(x) }));
    if (p.misspelledWord) t.push({ label: "Add to dictionary", click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) },
                                 { type: "separator" });
    if (p.isEditable) t.push({ role: "cut" }, { role: "copy" }, { role: "paste" },
                             { label: "Paste as plain text", click: async () => wc.insertText(await clipboard.readText()) }, { role: "selectAll" });
    else if (p.selectionText) t.push({ role: "copy" });
    const file = teamsOrigin(wc.mainFrame.origin) && officeFile(p.linkURL);
    if (file) t.push({ label: `In Microsoft ${file.name} öffnen`, click: () => openOffice(file) });
    if (isWeb(p.linkURL)) t.push({ type: "separator" },
      { label: "Link kopieren", click: () => {
        const name = browserTitle(p.linkURL) || titleText(p.titleText, p.linkURL) || titleText(p.linkText, p.linkURL);
        return clipboard.write([new ClipboardItem(linkFormats(p.linkURL, name))]);
      } },
      { label: "Linkadresse kopieren", click: () => clipboard.writeText(p.linkURL) },
      { label: "Open link in browser", click: () => shell.openExternal(p.linkURL) });
    if (p.mediaType === "image") t.push({ type: "separator" }, { label: "Copy image", click: () => wc.copyImageAt(p.x, p.y) },
                                        { label: "Save image as…", click: () => wc.downloadURL(p.srcURL) });
    if (t.length) Menu.buildFromTemplate(t).popup({ window: BrowserWindow.fromWebContents(wc) });
  });
}

function createWindow(opts, url) {
  const w = new BrowserWindow(Object.assign({
    width: 1400, height: 900, icon: ICON, backgroundColor: "#1f1f1f",
    // Wie im Original: keine Fensterleiste vom System, Teams' eigene Kopfzeile ist die Titelleiste
    // (Window Controls Overlay – die Web-App rückt Suche und Profil dafür selbst zurecht).
    titleBarStyle: "hidden", titleBarOverlay: { color: "#1f1f1f", symbolColor: "#ffffff", height: BAR },
    webPreferences: { preload: PRELOAD, additionalArguments: mainWin ? ["--tc-secondary"] : [], contextIsolation: true, sandbox: true, nodeIntegrationInSubFrames: true,
                      backgroundThrottling: false },     // versteckt weiterlaufen: Benachrichtigungen, Anrufe
  }, opts, TEST ? { show: false } : {}));
  w.setMenuBarVisibility(false);
  guard(w.webContents);
  // Fensterknöpfe in der Farbe von Teams' Kopfzeile (hell/dunkel) – nach jedem Laden und Titelwechsel prüfen
  const tint = () => !w.isDestroyed() && w.webContents.executeJavaScript(`(() => {
      for (let e = document.elementFromPoint(innerWidth - 4, 4); e; e = e.parentElement) {
        const c = getComputedStyle(e).backgroundColor, m = /rgba?\\((\\d+), (\\d+), (\\d+)(?:, ([\\d.]+))?/.exec(c);
        if (m && m[4] !== "0") return m.slice(1, 4).map(Number);
      } return null; })()`).then((c) => {
    if (!c || w.isDestroyed()) return;
    const hex = "#" + c.map((x) => x.toString(16).padStart(2, "0")).join("");
    w.setTitleBarOverlay({ color: hex, symbolColor: c[0] + c[1] + c[2] > 380 ? "#242424" : "#ffffff", height: BAR });
  }, () => {});
  const cleanShare = () => {
    if (shareFrame && (shareFrame.isDestroyed() || webContents.fromFrame(shareFrame) === w.webContents)) shareEnd();
  };
  w.webContents.on("render-process-gone", cleanShare);
  w.webContents.on("did-start-navigation", (_e, _url, inPlace, main) => {
    if (typeof _url === "object" ? _url?.isMainFrame && !_url.isSameDocument : main && !inPlace) cleanShare();
  });
  w.webContents.on("did-finish-load", () => {
    if (w === mainWin && shareFrame) w.webContents.send("tc", { type: "presenting", on: true });
    if (w === spare) separateMainChat();
    setTimeout(tint, 4000);
  });
  w.on("page-title-updated", () => setTimeout(tint, 500));
  const id = w.webContents.id;
  // Teams widerspricht dem Schließen (beforeunload) und überlässt die Rückfrage dem Browser. Electron fragt nicht,
  // sondern lässt das Fenster stumm offen. Neuladen bleibt gesperrt, ebenso ein Chat, der gerade eine Nachricht sendet.
  let closing = false, leaving = false, asking = null;
  w.on("close", () => { closing = w !== mainWin; });       // das Hauptfenster wird nur versteckt
  w.webContents.on("will-prevent-unload", async (e) => {
    const p = info.get(id), close = closing;
    closing = false;
    if (p?.ending && !quitting) { p.ending = false; return; }      // die App hält das Gespräch für beendet, Teams nicht
    if (quitting || leaving || (close && !inCall.has(id) && (p?.dedicated || p?.preview))) return e.preventDefault();
    if (!close || !inCall.has(id) || asking) return;
    asking = new AbortController();                         // schließt das Fenster vorher, verschwindet die Frage
    const { response } = await dialog.showMessageBox(w, { type: "question", message: "Besprechung verlassen?",
      detail: "Wenn du das Fenster schließt, verlässt du das Gespräch.", buttons: ["Verlassen", "Abbrechen"],
      defaultId: 1, cancelId: 1, signal: asking.signal }).catch(() => ({}));
    asking = null;
    if (response !== 0 || w.isDestroyed()) return;
    leaving = inCall.has(id);                               // inzwischen beendet: Teams' Einspruch gilt wieder
    w.close();
  });
  w.on("closed", () => {
    asking?.abort();
    info.delete(id); inCall.delete(id);
    syncCallMic();
    if (shareFrame && shareFrame.isDestroyed()) shareEnd();
    if (!quitting) refill();
  });
  w.loadURL(url || HOME);
  return w;
}

function makeSpare() {
  if (spare || chatDuringCall || quitting || inCall.size || shareFrame) return; // kein Neuladen im Gespräch (Mikrofon)
  if ([...info.values()].some(p => p.dedicated && !p.endTimer)) return; // auch nicht beim Beitreten
  const w = spare = createWindow({ show: false, width: 1280, height: 860 });
  info.set(w.webContents.id, {});
  w.on("focus", () => {
    if (chatDuringCall?.win !== w) return;
    // KWin aktiviert unter Wayland auch showInactive(). Nur diesen ersten
    // Fokus zurückgeben, danach entscheidet der Benutzer selbst.
    if (Date.now() < chatDuringCall.restoreUntil) {
      chatDuringCall.restoreUntil = 0;
      mainWin.focus();
    } else chatDuringCall.used = true;
  });
  w.on("closed", () => {
    if (spare === w) { spare = null; spareReady = false; }
    if (chatDuringCall?.win === w) chatDuringCall = null;
  });
}
function refill() { setTimeout(makeSpare, 350); }
function syncSpare() {
  if (currentChat && spare && spareReady && !spare.isDestroyed())
    spare.webContents.send("tc", { type: "open-chat", chat: currentChat, sync: true });
}
// Eingehende Anrufe und manche Besprechungskarten haben weder einen Link
// noch einen eindeutig wiederholbaren Knopf. Die Verbindung im Original
// belassen und den bereits geladenen Chat daneben freigeben.
function separateMainChat() {
  if (mainPreview || inCall.has(mainWin.webContents.id)) {
    if (chatDuringCall || quitting || shareFrame) return;
    if (!spare) makeSpare();
    // Kalender und Anrufliste haben noch keine Chat-Einträge. Das Fenster
    // kann trotzdem schon unabhängig benutzt werden.
    if (!spare || (!spareReady && !teamsWebLink(spare.webContents.getURL()))) return;
    const w = spare;
    chatDuringCall = { win: w, ready: spareReady, used: false, restoreUntil: mainWin.isVisible() ? Date.now() + 200 : 0 };
    spare = null; spareReady = false;
    if (!TEST) w.showInactive();
  } else if (chatDuringCall) {
    const { win: w, ready, used } = chatDuringCall;
    chatDuringCall = null;
    // Ein benutzter Chat bleibt als normales Pop-out erhalten (Entwürfe).
    if (!used) {
      w.hide();
      spare = w; spareReady = ready; syncSpare();
    } else refill();
  }
}
// A recording stream alone might be a voice message, a device test or a
// pre-join preview. Only one confirmed call window may follow the mic arm.
let micTarget = null;
function syncCallMic() {
  if (!devices || quitting) return;
  const [id] = inCall;
  const hasUi = id === mainWin?.webContents?.id ? mainCallUi : info.get(id)?.hasCallUi;
  const next = inCall.size === 1 && hasUi ? webContents.fromId(id) : null;
  if (next === micTarget) return;
  micTarget = next;
  devices.followMic(next ? muted => {
    if (!next.isDestroyed()) next.send("tc", { type: "mic-arm", muted });
  } : null);
}
function callState(wc, active, fromUi) {
  const p = info.get(wc.id);
  if (wc === mainWin.webContents) {
    if (!fromUi && mainCallUi) return;
    if (fromUi) mainCallUi = active;
  }
  if (p && fromUi) p.hasCallUi = true;
  if (!fromUi && p?.hasCallUi) return;    // Stille darf ein laufendes Gespräch nicht schließen.
  if (p) {
    clearTimeout(p.endTimer); p.endTimer = null;
    if (active) p.call = null;
  }
  wc.send("tc", { type: "call-mode", on: active });
  if (active) inCall.add(wc.id);
  else {
    callEnded(wc);
    // Nur eigens zum Telefonieren geöffnete Fenster schließen, nie einen bestehenden Chat.
    if (p?.dedicated && wc !== mainWin.webContents) {
      p.endTimer = setTimeout(() => {
        if (wc.isDestroyed() || inCall.has(wc.id) || info.get(wc.id) !== p) return;
        p.ending = true;
        BrowserWindow.fromWebContents(wc)?.close();
      }, fromUi ? 180 : 1200);
    }
    refill();
  }
  syncCallMic();
  if (wc === mainWin.webContents) separateMainChat();
  log(`Fenster ${wc.id}: Gespräch ${active ? "begonnen" : "beendet"} (${fromUi ? "Teams" : "Audio"})`);
}
function reveal(w) {          // übernommenes Reservefenster zeigen, sobald der Chat offen ist
  const i = w && !w.isDestroyed() && info.get(w.webContents.id);
  if (!i || i.shown || !i.size) return;
  i.shown = true;
  w.setSize(i.size[0], i.size[1]);
  show(w);
}
function popout(p) {          // Chat oder Besprechung im eigenen Fenster
  const chat = /^(19:[^\/?#\s]+|48:notes)$/.test(p.chat || "") ? p.chat : null;
  const url = p.url ? teamsCallLink(p.url) : chat ? HOME + "l/chat/" + chat + "/conversations" : null;
  if (!url) return;
  const call = !p.url && ["audio", "video", "join"].includes(p.call) ? p.call : null;
  const size = p.url || call ? [1280, 860] : [560, 820];
  const dedicated = !!(call || p.url);
  const entry = { call, chat, dedicated, key: callKey(url), opened: Date.now() };
  if (dedicated) {
    // Ein Doppelklick oder eine zweite Weiterleitung darf keinen zweiten Anruf auslösen.
    for (const [id, other] of info) {
      if (!other.dedicated || other.key !== entry.key || other.endTimer) continue;
      if (!other.call && !other.preview && !inCall.has(id) && Date.now() - other.opened > 5000) continue;
      const existing = webContents.fromId(id);
      if (existing) { show(BrowserWindow.fromWebContents(existing)); return; }
    }
  }
  let w;
  if (chat && !p.url && spare && !spare.isDestroyed() && spareReady) {
    w = spare;
    spare = null; spareReady = false;
    info.set(w.webContents.id, { ...entry, size });
    if (call) reveal(w);
    w.webContents.send("tc", { type: "open-chat", chat, call });     // content.js meldet "popout-shown"
    setTimeout(() => reveal(w), 1500);                               // spätestens dann zeigen
  } else {
    w = createWindow({ width: size[0], height: size[1] }, url);  // ohne Reserve: gleich mit der Ziel-Adresse laden
    info.set(w.webContents.id, entry);
  }
  if (!dedicated) refill();
  return w;
}

// ---------------------------------------------------------------- Nachrichten aus den Teams-Seiten (content.js)
ipcMain.on("tc-copy-url", (event, url) => {
  const valid = isMs(event.senderFrame?.url) && typeof url === "string" && url.length <= 8192 && isWeb(url);
  event.returnValue = valid ? linkFormats(url, browserTitle(url)) : null;
});

ipcMain.handle("tc", async (e, msg) => {
  const wc = e.sender;
  if (!msg || !isMs(e.senderFrame ? e.senderFrame.url : "")) return;
  switch (msg.type) {
    case "popout-info": {
      const p = info.get(wc.id);
      if (!p) return { popout: false };
      // Der Anruf-Auftrag bleibt, bis der Knopf wirklich gedrückt ist: unterwegs lädt Teams Zwischenseiten
      // (Weiterleitung), die ihn sonst verbrauchen. Nur der Hauptrahmen bekommt ihn.
      return { popout: true, dedicated: !!p.dedicated, chat: p.chat, call: e.senderFrame === wc.mainFrame ? p.call : null };
    }
    case "popout-shown":
      reveal(BrowserWindow.fromWebContents(wc));
      return;
    case "spare-ready":
      if (spare && wc === spare.webContents) { spareReady = true; syncSpare(); separateMainChat(); }
      if (wc === chatDuringCall?.win.webContents) chatDuringCall.ready = true;
      return;
    case "main-chat":           // Reservefenster öffnet vorab denselben Chat: Anrufen und Ausklappen gehen dann sofort
      if (wc === mainWin.webContents && typeof msg.chat === "string") { currentChat = msg.chat; syncSpare(); }
      return;
    case "popout-call-done":
      if (e.senderFrame === wc.mainFrame && info.has(wc.id)) info.get(wc.id).call = null;
      return;
    case "popout": case "notif-meeting":
      popout(msg);
      return { ok: true };
    case "notif-notify": {
      if (shareFrame || wc !== mainWin.webContents) return { ok: true };     // nur das Hauptfenster zeigt Karten
      const record = { wc, frame: e.senderFrame };
      notifWc.set(msg.id, record);
      try {
        const title = String(msg.title || "").slice(0, 200), body = String(msg.body || "").slice(0, 500);
        const kind = kindOf(title, body);
        if (kind === "chat" && await dnd()) return { ok: true };
        const theme = await themeOf(wc);
        if (shareFrame || notifWc.get(msg.id) !== record) return { ok: true };
        await toastSend({ type: "show", id: msg.id, title, body, kind, theme, icon: cardIcon(msg.icon) });
        record.shown = true;
        if (!mainWin.isFocused()) mainWin.flashFrame(true);      // Taskleiste blinkt wie im Original
        return { ok: true };
      } catch (err) {
        log("Karte:", String(err && err.message || err).slice(0, 200));
        return { ok: false };
      } finally {
        if (!record.shown && notifWc.get(msg.id) === record) notifWc.delete(msg.id);
      }
    }
    case "notif-avatar": {
      const record = notifWc.get(msg.id);
      if (!toastWin || shareFrame || !record?.shown || record.wc !== wc || record.frame !== e.senderFrame) return;
      const icon = cardIcon(msg.icon);
      if (icon) toastSend({ type: "avatar", id: msg.id, icon });
      return;
    }
    case "notif-reply-result":
      if (toastWin) toastSend({ type: "reply-result", id: msg.id, ok: !!msg.ok });
      return;
    case "notif-close":
      if (notifWc.get(msg.id)?.frame !== e.senderFrame) return;
      notifWc.delete(msg.id);
      if (toastWin) toastSend({ type: "close", id: msg.id });
      return;
    case "call-preview": {
      if (e.senderFrame !== wc.mainFrame) return;
      if (wc === mainWin.webContents) { mainPreview = !!msg.active; separateMainChat(); }
      const p = info.get(wc.id);
      if (p) p.preview = !!msg.active;
      if (p?.dedicated && !p.preview && msg.canceled && !inCall.has(wc.id)) BrowserWindow.fromWebContents(wc)?.close();
      return;
    }
    case "call-ui":
      if (e.senderFrame === wc.mainFrame) callState(wc, !!msg.active, true);
      return;
    case "notif-call":
      callState(wc, !!msg.active, false);
      return;
    case "notif-presenter":
      if (sameFrame(shareFrame, e.senderFrame) && msg.state) {
        presenterState = msg.state;
        if (audioCapture && msg.state.sound?.appId !== audioCapture.id && !msg.state.sound?.on) stopAppAudio();
        if (presenterBar && !presenterBar.isDestroyed())
          presenterBar.webContents.send("toast", { type: "presenter", state: presenterState });
      }
      return;
    case "notif-share":
      if (msg.on) {
        shareStart(e.senderFrame, "", `${msg.width | 0}x${msg.height | 0}`, msg.cropped === true);
        clearTimeout(selectTimer);
        selectTimer = setTimeout(() => { if (!changing) shareSvc("Select", "").catch(() => {}); }, 3000);     // Auswahl im Dienst nicht länger gelten lassen
      }
      else if (sameFrame(shareFrame, e.senderFrame)) { shareEnd(); refill(); log("Freigabe beendet"); }
      return;
    case "share-sources": {              // Teams hat sein Teilen-Menü geöffnet. Eine frühere Wahl gilt damit nicht mehr.
      if (e.senderFrame !== wc.mainFrame || !inApp(e.senderFrame.url)) return;
      const mine = shareMenu = { frame: e.senderFrame };
      return mine.list = await shareSources();
    }
    case "share-choose": {
      const mine = shareMenu, item = sameFrame(mine?.frame, e.senderFrame) && mine.list?.screens.concat(mine.list.windows).find(x => x.id === msg.id);
      if (!item) return;
      const audio = await e.senderFrame.executeJavaScript("window.__tcSound?.takePreference(true) === true").catch(() => false) || msg.audio === true;
      Object.assign(mine, { pick: { ...item, controls: msg.controls !== false, audio }, until: Date.now() + 10000 });
      return;
    }
    case "title-for-url": {
      if (typeof msg.url !== "string" || msg.url !== (await clipboard.readText()).trim()) return { title: null };
      // Unter Wayland liefern Browser URL und Titel auch als UTF-16-Lesezeichen.
      try {
        const [item] = await clipboard.read();
        const type = item?.types.find(t => t.endsWith('format="text/x-moz-url"'));
        if (type) {
          const data = await item.getType(type);
          const [url, label] = Buffer.from(await data.arrayBuffer()).toString("utf16le").split(/\r?\n/);
          const title = titleText(label?.replace(/\0+$/, ""), url);
          if (url === msg.url && title) return { title };
        }
      } catch { /* Ohne Lesezeichen bleibt die lokale Titelsuche. */ }
      const local = browserTitle(msg.url);
      if (local || !webTitles || msg.localOnly) return { title: local };
      const title = await publicTitle(msg.url);
      return { title: webTitles ? title : null };
    }
    case "diag": case "notif-diag":
      log(`[Fenster ${wc.id}] ${msg.text}`);
      return;
  }
});

// ---------------------------------------------------------------- Präsenz
// Teams liest den Leerlauf über IdleDetector. Chromiums eigener Wert bleibt bei laufenden Videos stehen, siehe idle.js.
const IDLE_MS = 5 * 60000;               // wie Teams' eigene Schwelle machineIdleThresholdMs
let idle = null;                         // null: keine Meldung von KWin, dann gilt Chromiums Wert
function syncIdle() {
  for (const { webContents: wc } of BrowserWindow.getAllWindows()) {
    if (!isMs(wc.getURL())) continue;
    try { if (!wc.debugger.isAttached()) { if (idle === null) continue; wc.debugger.attach("1.3"); } } catch { continue; }
    (idle === null ? wc.debugger.sendCommand("Emulation.clearIdleOverride")
      : wc.debugger.sendCommand("Emulation.setIdleOverride", { isUserActive: !idle, isScreenUnlocked: true })).catch(() => {});
  }
}

// ---------------------------------------------------------------- Start
let PRELOAD = "";
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(() => {
  // preload.js zusammensetzen (hook.js -> Seitenkontext, content.js -> isolierte Welt)
  const read = (f) => fs.readFileSync(path.join(ROOT, "extension", f), "utf8");
  PRELOAD = path.join(app.getPath("userData"), "preload.js");
  fs.writeFileSync(PRELOAD, fs.readFileSync(path.join(__dirname, "preload.js"), "utf8")
    .replace("__HOOK__", () => JSON.stringify(SOUND_JS + read("hook.js")))
    .replace("__CONTENT__", () => ["call-links.js", "chat-dom.js", "content.js", "../app/share-list.js", "../app/share-tray.js"].map(read).join("\n")));

  const ses = session.defaultSession;
  const ALLOWED = new Set(["media", "notifications", "fullscreen", "display-capture", "clipboard-read",
                           "clipboard-sanitized-write", "speaker-selection", "window-management", "pointerLock",
                           "idle-detection"]);      // Präsenz nach Leerlauf/Sperre statt nach Fensterfokus
  ses.setSpellCheckerLanguages(["en-US", "de"]);
  ses.setPermissionRequestHandler((wc, perm, cb, d) => cb(ALLOWED.has(perm) && isMs(d.requestingUrl || wc.getURL())));
  ses.setPermissionCheckHandler((_wc, perm, origin) => ALLOWED.has(perm) && isMs(origin));
  // Bildschirmfreigabe: unter Wayland fragt der Portal-Dialog von Plasma, was geteilt wird
  ses.setDisplayMediaRequestHandler(async (req, cb) => {
    try {
      if (audioRequest && sameFrame(audioRequest.frame, req.frame) && sameFrame(shareFrame, req.frame)) {
        const ok = audioRequest.allow && req.audioRequested && Date.now() <= audioRequest.expires;
        audioRequest.allow = false;
        // Nur zur Wiederherstellung einer verlorenen Tonquelle. Chromium
        // verlangt ein Videoziel, die Hilfsspur wird sofort verworfen.
        return cb(ok ? { video: req.frame, audio: "loopback" } : {});
      }
      // audioRequested gibt nur an, ob Chromium eine Tonspur liefern kann.
      // Ohne die Bestätigung in unserer Auswahl bleibt der Computerton aus.
      const job = changing && sameFrame(changing.frame, req.frame) ? changing : null;
      const chosen = !job && shareMenu?.pick && sameFrame(shareMenu.frame, req.frame) && Date.now() < shareMenu.until ? shareMenu.pick : null;
      if (chosen) { shareMenu = null; chosen.audio &&= req.audioRequested; }        // gilt für genau eine Freigabe
      const includeSound = !chosen && !job && req.audioRequested && await req.frame.executeJavaScript(
        "window.__tcSound?.takePreference() === true").catch(() => false);
      let pick = chosen || await pickSource(webContents.fromFrame(req.frame), !job && req.audioRequested, includeSound, job);
      if (pick === null || (job && job !== changing)) return cb({});                                  // in der eigenen Auswahl abgebrochen
      if (pick === undefined && TEST) return cb({ video: req.frame });   // Prüfung: die eigene Seite als Quelle
      if (pick) {
        clearTimeout(selectTimer);                                       // Aufräumen der vorigen Freigabe nicht auf diese Auswahl anwenden
        await shareSvc("Select", pick.id).catch((e) => {                 // gilt im Dienst 20 s: für Vorschau- und Aufnahme-Sitzung
          log("Freigabe: Auswahl nicht übernommen, Plasma fragt:", String(e && e.message || e).slice(0, 200));
          pick = undefined;
        });
      }
      if (job) job.pick = pick || null;
      else sharePick = pick || null;
      if (!pick) {
        await shareSvc("Select", "").catch(() => {});                    // sonst gilt eine frühere Auswahl noch und wird ohne Rückfrage geteilt
        preNodes = new Set(castNodes(await pwDump()).map((o) => o.id));  // Plasma-Dialog: Ziel später aus den Streams lesen
      }
      const src = await desktopCapturer.getSources({ types: ["screen", "window"], thumbnailSize: { width: 0, height: 0 } });   // ohne Bild: spart rund 1 s
      if (!src[0]) throw new Error("keine Quelle");
      const geometry = pick?.controls && pick.name === "Virtual-Remote Monitor" ? { w: pick.w, h: pick.h } : null;
      await req.frame.executeJavaScript("window.__tcRemoteGeometry = " + JSON.stringify(geometry)).catch(() => {});
      // Nur der wartende Companion-Hook kann die lokale, zunächst stumme
      // Loopback-Spur übernehmen. Ohne Bestätigung ausschließlich Video liefern.
      const key = randomUUID();
      const prepared = !job && req.audioRequested && inApp(req.securityOrigin) && await req.frame.executeJavaScript(
        "window.__tcSound?.prepare?.(" + JSON.stringify(key) + ", " + (pick?.audio === true) + ") === true"
      ).catch(() => false);
      if (prepared) soundKeys.set(req.frame, key);
      cb(prepared ? { video: src[0], audio: "loopback" } : { video: src[0] });
    } catch (e) {
      log("Freigabe:", String(e && e.message || e).slice(0, 200));
      if (!shareFrame) sharePick = null;
      try { cb({}); } catch {}                                           // abgebrochen oder gescheitert: Anfrage ablehnen
    }
  });
  ses.webRequest.onBeforeSendHeaders({ urls: ["https://login.microsoftonline.com/*"] }, (d, cb) => {
    ssoHeader(d.url).then((c) => { if (c) d.requestHeaders["X-Ms-Refreshtokencredential"] = c; },
                          (e) => log("Broker:", String(e.message || e).slice(0, 200)))
      .finally(() => cb({ requestHeaders: d.requestHeaders }));
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: "editMenu" }, { label: "Teams", submenu: [
    { role: "reload" }, { role: "forceReload" }, { role: "toggleDevTools" }, { type: "separator" },
    { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" },
    { label: "Quit", accelerator: "Ctrl+Q", click: () => { quitting = true; app.quit(); } } ] }]));

  const STATE = path.join(app.getPath("userData"), "window.json");
  let st = {};
  try { st = JSON.parse(fs.readFileSync(STATE, "utf8")); } catch {}
  const size = st.width >= 720 && st.height >= 500 ? { width: st.width, height: st.height } : {};
  const initial = linkFrom(process.argv), initialCall = teamsCallLink(initial);
  mainWin = createWindow(Object.assign({ show: !process.argv.includes("--hidden"), minWidth: 720, minHeight: 500 }, size),
                         initialCall ? HOME : initial || HOME);
  watchIdle(IDLE_MS, value => { idle = value; syncIdle(); });
  setInterval(syncIdle, 20000);          // Teams fragt erst einige Zeit nach dem Laden danach, vorher bleibt die Vorgabe wirkungslos
  wantMax = !!st.maximized;
  if (mainWin.isVisible()) show(mainWin);
  if (initialCall) popout({ url: initialCall });
  const saveState = () => { try { fs.writeFileSync(STATE, JSON.stringify(Object.assign(mainWin.getNormalBounds(),
                                                    { maximized: mainWin.isMaximized() }))); } catch {} };
  mainWin.on("close", (e) => { saveState(); if (!quitting) { e.preventDefault(); mainWin.hide(); } });   // läuft versteckt weiter
  mainWin.on("focus", () => mainWin.flashFrame(false));
  // Bei einem vollständigen Seitenwechsel kann die alte Vorschau kein Ende mehr melden.
  mainWin.webContents.on("did-navigate", () => {
    if (!callEnded(mainWin.webContents) && !mainPreview && !mainCallUi) return;
    mainPreview = mainCallUi = false;
    syncCallMic();
    separateMainChat();
    refill();
  });
  mainWin.webContents.once("did-finish-load", () => setTimeout(makeSpare, 800));
  mainWin.on("page-title-updated", () => {
    const n = unread();
    app.setBadgeCount(n);
    if (tray) tray.setToolTip(n ? `Microsoft Teams – ${n} unread` : "Microsoft Teams");
  });

  let bridge;
  if (!TEST) tray = new Tray(ICON);
  if (tray) tray.setToolTip("Microsoft Teams");
  function trayMenu() {
    if (!tray || tray.isDestroyed() || !bridge) return;
    tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Teams", click: () => show(chatWindow()) },
    { label: "Hide", click: () => chatWindow().hide() },
    { type: "separator" },
    devices.menu("playback"), devices.menu("record"), devices.rotateMenu(), bridge.menu(),
    { label: "Seitentitel beim Einfügen online abrufen", type: "checkbox", checked: webTitles,
      click(item) {
        try {
          if (item.checked) fs.rmSync(localTitlesOnly, { force: true });
          else fs.writeFileSync(localTitlesOnly, "", { mode: 0o600 });
          webTitles = item.checked;
        } catch { trayMenu(); }
      } },
    { type: "separator" },
    { label: "Reload", click: () => chatWindow().webContents.reload() },
    { label: "Quit", click: () => { quitting = true; app.quit(); } },
  ]));
  }
  if (tray) {
    devices = audioPreferences(path.join(app.getPath("userData"), "audio-devices.json"), trayMenu);
    bridge = chatService(path.join(app.getPath("userData"), "chat-access"), chatControl({
      windows: chatWindows, trusted: teamsOrigin,
      openChat: chat => inCall.size || mainPreview || shareFrame ? null : popout({ chat }),
      showChat(w) {
        if (w === chatDuringCall?.win) chatDuringCall.used = true;
        show(w);
      }
    }), trayMenu);
    trayMenu();
    tray.on("click", toggle);
  }
  app.on("before-quit", () => { bridge?.close(); devices?.close(); stopAppAudio(); privacy(false); });

  // Meta+Shift+T: anzeigen/verstecken. Meta+Shift+M: Mikrofon stumm/an – Strg+Umschalt+M geht direkt an das
  // Gesprächsfenster, ohne es nach vorn zu holen.
  const keys = {
    "Super+Shift+T": toggle,
    "Super+Shift+M": () => {
      const wins = BrowserWindow.getAllWindows();
      const w = wins.find((x) => /^Anruf – /.test(x.getTitle())) || mainWin;
      for (const type of ["keyDown", "keyUp"]) w.webContents.sendInputEvent({ type, keyCode: "M", modifiers: ["control", "shift"] });
    },
  };
  for (const [k, fn] of TEST ? [] : Object.entries(keys)) { try { if (!globalShortcut.register(k, fn)) log("Kürzel nicht frei:", k); } catch (e) { log("Kürzel:", k, e.message); } }

  app.on("second-instance", (_e, argv) => {
    // Prüfung der Karten ohne echte Nachricht: teams-app --toast-test [chat|meeting|call]
    if (argv.includes("--toast-test"))      // Chromium sortiert die Argumente um, darum nur nach dem Wort suchen
      return toastSend({ type: "show", id: "test" + Date.now(), kind: ["meeting", "call"].find((k) => argv.includes(k)) || "chat",
                         icon: "", title: "Mustermann, Max", body: "Das ist eine Testkarte der Teams-App." });
    const st = argv.find((a) => a.startsWith("--share-test="));      // Rahmen und Leiste 8 s zeigen: --share-test=DP-1
    if (st) return shareStart(null, st.slice(13), "0x0").then(() => setTimeout(() => { if (!shareFrame) shareEnd(); }, 8000));
    const u = linkFrom(argv);
    if (teamsCallLink(u)) return popout({ url: u });
    const w = chatWindow();
    if (u && busy(w)) {
      // ponytail: ohne fertiges Begleitfenster nur ein Hinweis. Eine neue Teams-Sitzung könnte
      // das Mikrofon stören. Bei Bedarf den Link merken und nach dem Gespräch öffnen.
      log("Link nicht geöffnet: Gespräch läuft in diesem Fenster");
      if (Notification.isSupported())
        new Notification({ title: "Link nicht geöffnet", body: "In diesem Teams-Fenster läuft ein Gespräch. Öffne den Link danach noch einmal.", icon: ICON }).show();
    } else if (u) {
      if (chatDuringCall) chatDuringCall.used = true;
      w.loadURL(u);
    }
    show(w);
  });
});
app.on("before-quit", () => { quitting = true; });
app.on("window-all-closed", () => {});      // Tray hält die App am Leben
