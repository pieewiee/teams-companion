// Ausführen mit ~/.local/share/teams-app/electron/electron tests/call-windows.js
// Eigenes, leeres Profil und lokale HTML-Antworten. Es findet kein Anruf statt.
process.on("uncaughtException", e => { console.error(e); process.exit(1); });
const { app, protocol, BrowserWindow, dialog } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { teamsCallLink } = require("../extension/call-links");
const base = "https://teams.microsoft.com";
for (const route of ["/l/meetup-join/19%3Aabc/0?context=%7B%7D", "/v2/meet/123?p=x", "/lm/meet/123",
  "/meet/meet-now", "/l/meetnow-join/test", "/_#/l/meetup-join/123/0", "/l/call/0/0?users=a%40example.invalid"]) {
  assert.equal(teamsCallLink(base + route), base + route);
}
assert.equal(teamsCallLink(base + "/dl/launcher/launcher.html?url=%2Fmeet%2F123%3Fp%3Da%252Bb"), base + "/meet/123?p=a%2Bb");
assert.equal(teamsCallLink("msteams:///l/meetup-join/test/0"), base + "/l/meetup-join/test/0");
assert.equal(teamsCallLink("msteams://teams.live.com/meet/123"), "https://teams.live.com/meet/123");
assert.equal(teamsCallLink("msteams:" + base + "/meet/123?p=x"), base + "/meet/123?p=x");
for (const other of ["msteams:https://example.org/meet/123", base + "/l/chat/123/conversations?url=/meet/123", base + "/l/meeting/details", base + "/l/meetingrecap",
  base + "/l/meetup-join/", base + ".example.org/meet/123", "https://login.microsoft.com/meet/123",
  "msteams://example.org/l/call/0/0", "http://teams.microsoft.com/meet/123", "not a link"]) {
  assert.equal(teamsCallLink(other), null);
}
const profile = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "teams-call-test-"));
app.setPath("userData", profile);
app.setPath("sessionData", profile);
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("mute-audio");
app.on("quit", () => fs.rmSync(profile, { recursive: true, force: true }));
const sleep = n => new Promise(resolve => setTimeout(resolve, n));
async function until(check, label) {
  for (let i = 0; i < 180; i++) {
    if (await check()) return;
    await sleep(30);
  }
  throw new Error(label);
}

const fixture = `<!doctype html><title>Chat</title><body style="padding-top:55px">
<div data-track-thread-id="19:mock@thread.v2"></div>
<div role="treeitem" data-item-type="chat" aria-selected="true" data-fui-tree-item-value="19:mock@thread.v2">Test</div>
<button data-tid="chat-info-pane-button" aria-label="Close chat details">Details</button>
<button id="dial" data-tid="default-chat-call-audio-button" onclick="begin('audio')">Audio</button>
<button id="video" data-tid="chat-call-video-button" onclick="begin('video')">Video</button>
<button id="join" data-tid="chat-join-button" onclick="preview()"><span>Join</span></button>
<button id="native" onclick="preview()">Other Teams join button</button>
<button id="team" onclick="window.teams++">Join team</button>
<textarea id="draft"></textarea>
<script>
  window.started = [];
  window.previews = window.teams = window.calendar = 0;
  // Wie Teams: Einspruch beim Schließen in Vorschau und Gespräch und während eine Nachricht gesendet wird.
  addEventListener("beforeunload", e => {
    if (!window.agrees && (window.sending || document.querySelector('[data-tid=calling-prejoin-join-button],#hangup-main-btn'))) e.preventDefault();
  });
  addEventListener("message", e => {
    if (e.data?.func === "meeting.joinMeeting") window.calendar++;
  });
  function preview() {
    window.previews++;
    const b = document.createElement('button');
    b.dataset.tid = 'calling-prejoin-join-button';
    b.textContent = "Join now";
    const cancel = document.createElement('button');
    cancel.dataset.tid = 'prejoin-cancel-button';
    cancel.onclick = () => { b.remove(); cancel.remove(); };
    b.onclick = () => { cancel.onclick(); begin('join'); };
    document.body.append(b, cancel);
  }
  function begin(kind) {
    started.push(kind);
    const b = document.createElement('button');
    b.id = 'hangup-main-btn';
    b.onclick = () => b.remove();
    document.body.append(b);
  }
</script></body>`;
let calendarOnly = false;
app.whenReady().then(() => protocol.handle("https", () =>
  new Response(calendarOnly ? fixture.replace('role="treeitem"', 'role="presentation"') : fixture,
    { headers: { "Content-Type": "text/html" } })));
// Visible checks run only on the private KWin desktop in isolated.sh.
const visible = process.argv.includes("--visible");
if (visible) {
  assert.equal(process.env.WAYLAND_DISPLAY, "teams-paste-test");
  assert.equal(process.env.XDG_RUNTIME_DIR, process.env.HOME + "/run");
  process.argv.push("msteams:/meet/123456789012?p=test");
} else process.argv.push("--test");
require("../app/main.js");

app.whenReady().then(async () => {
  const wins = () => BrowserWindow.getAllWindows();
  const run = (w, code) => w.webContents.executeJavaScript(code, true);
  const ready = w => run(w, "!!window.__tcVer && !!document.querySelector('#join')");
  let main;
  await until(() => (main = wins().find(w => w.webContents.getURL() === "https://teams.cloud.microsoft/")) &&
    ready(main), "Hauptfenster");
  if (visible) {
    let launch;
    await until(() => (launch = wins().find(w => w.webContents.getURL() === "https://teams.microsoft.com/meet/123456789012?p=test"))
      && ready(launch) && launch.isVisible(), "Kaltstart über Besprechungslink");
    assert(main.isVisible());
    launch.close();
    await until(() => launch.isDestroyed(), "Startfenster schließen");
    console.log("OK – cold start via msteams: leaves the main window on Teams home");
  }
  for (let n = 0; n < 2; n++) {
    await until(() => wins().length === 2, "Reservefenster");
    const spare = wins().find(w => w !== main);
    await until(() => run(spare, '!!window.__tcVer && !!document.getElementById("dial")'), "Preload");
    await sleep(200);
    if (visible) assert(main.isVisible() && !spare.isVisible());
    assert.equal(await run(spare, "window.__tcSecondary"), true);
    assert.equal(await run(main, "!!window.__tcSecondary"), false);
    // Ein ungültiger Blob liefert beim echten Abspielversuch einen Fehler.
    const sound = `(async () => {
      const a = new Audio('blob:https://teams.cloud.microsoft/mock');
      try { await a.play(); return 'suppressed'; } catch { return 'attempted'; }
    })()`;
    assert.equal(await run(main, sound), "attempted");
    assert.equal(await run(spare, sound), "suppressed");
    if (visible) { main.focus(); await until(() => main.isFocused(), "Fokus im Chat"); }
    const start = Date.now();
    if (!visible) await run(main, 'document.getElementById("dial").click()');
    else if (!n) {
      const { x, y } = await run(main, "const r = dial.getBoundingClientRect(); ({x: Math.round(r.x + 5), y: Math.round(r.y + 5)})");
      for (const type of ["mouseDown", "mouseUp"])
        main.webContents.sendInputEvent({ type, x, y, button: "left", clickCount: 1 });
    } else {
      await run(main, "dial.focus()");
      for (const type of ["keyDown", "keyUp"]) main.webContents.sendInputEvent({ type, keyCode: "Space" });
    }
    await until(() => run(spare, 'document.title.startsWith("Anruf")'), "Anruf im Reservefenster");
    if (visible) assert(main.isVisible() && spare.isVisible());
    const leave = Date.now();
    await run(spare, 'document.getElementById("hangup-main-btn").click()');
    await until(() => spare.isDestroyed(), "Schließen nach Auflegen");
    assert(!main.isDestroyed());
    console.log("OK", n + 1, "Start", leave - start, "ms, Schließen", Date.now() - leave, "ms");
  }

  const reserve = async (except = []) => {
    let w;
    await until(() => (w = wins().find(x => x !== main && !except.includes(x))) && ready(w), "Reservefenster");
    await sleep(120);
    return w;
  };
  const hangup = async w => {
    await until(() => run(w, 'document.title.startsWith("Anruf")'), "Anruftitel");
    await run(w, 'document.getElementById("hangup-main-btn").click()');
    await until(() => w.isDestroyed(), "Nur das Anruffenster schließt");
  };
  await run(main, "draft.value = 'Entwurf'");
  const join = await reserve();
  await run(main, "document.querySelector('#join span').click(); document.getElementById('join').click()");
  await sleep(200);
  assert.equal(await run(main, "previews"), 0, "Beitreten ersetzt den Hauptchat");
  await until(() => run(join, "previews === 1"), "Beitreten im Reservefenster");
  if (visible) assert(main.isVisible() && join.isVisible());
  assert.equal(wins().length, 2, "Doppelklick");
  assert.deepEqual(await run(join, "started"), [], "Vorbesprechung bleibt zur Bestätigung offen");
  await run(join, "document.querySelector('[data-tid=calling-prejoin-join-button]').click()");
  assert.deepEqual(await run(join, "started"), ["join"]);
  await hangup(join);
  assert.equal(await run(main, "draft.value"), "Entwurf");
  console.log("OK – chat join, single confirmation and draft");

  const cancel = await reserve();
  await run(main, "document.getElementById('join').click()");
  await until(() => run(cancel, "previews === 1"), "Vorschau vor Abbruch");
  await run(cancel, "document.querySelector('[data-tid=prejoin-cancel-button]').click()");
  await until(() => cancel.isDestroyed(), "Abbruch schließt nur die Vorschau");
  assert.equal(await run(main, "draft.value"), "Entwurf");

  const late = await reserve();
  await run(late, "dial.disabled = true");
  await run(main, "dial.click()");
  await sleep(180);
  const changeChat = id => run(late,
    "document.querySelector('[data-track-thread-id]').dataset.trackThreadId = '" + id + "'");
  await changeChat("19:another@thread.v2");
  await run(late, "dial.disabled = false");
  await sleep(180);
  await changeChat("19:mock@thread.v2");
  await sleep(180);
  assert.deepEqual(await run(late, "started"), [], "Kein verzögerter Anruf nach Chatwechsel");
  late.close();
  await until(() => late.isDestroyed(), "Verspäteter Anruf verworfen");
  console.log("OK – cancel preview and abandon a delayed dial after switching chats");

  const chat = await reserve();
  await run(main, "document.querySelector('[role=treeitem]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))");
  const video = await reserve([chat]);
  await run(chat, "document.getElementById('video').click()");
  await until(() => run(video, "started[0] === 'video'"), "Video aus eigenem Chat");
  assert.deepEqual(await run(chat, "started"), []);
  await hangup(video);
  assert(!chat.isDestroyed());
  console.log("OK – video from a detached chat");

  const standby = await reserve([chat]);
  const link = "https://teams.microsoft.com/l/meetup-join/19%3Atest%40thread.v2/0";
  const short = "https://teams.cloud.microsoft/meet/123456789012?p=a%2Bb%3D";
  const call = "https://teams.microsoft.com/l/call/0/0?users=mock%40example.invalid&withVideo=true";
  const follow = url => "(() => { const a = document.createElement('a'); a.href=" + JSON.stringify(url) +
    "; document.body.append(a); a.click(); a.remove(); })()";
  const opens = async (url, action) => {
    const before = wins();
    await action();
    let w;
    await until(() => (w = wins().find(x => !before.includes(x) && x.webContents.getURL() === url)) && ready(w), url);
    await sleep(90);
    assert.equal(wins().length, before.length + 1);
    assert.equal(main.webContents.getURL(), "https://teams.cloud.microsoft/");
    assert.equal(await run(main, "draft.value"), "Entwurf");
    await run(w, "begin('join')");
    await hangup(w);
  };
  await opens(link, () => run(main, follow(link) + ";" + follow(link)));
  await opens(short, () => run(chat, follow(short)));
  await opens(call, () => run(main, "window.open(" + JSON.stringify(call) + "); true"));
  if (visible) await opens(link, () => run(main, "window.open('about:blank').location.href = " + JSON.stringify(link)));
  await opens(short, () => run(main, "location.assign(" + JSON.stringify(short) + ")"));
  const message = { func: "meeting.joinMeeting", args: [{ joinWebUrl: short }] };
  await opens(short, () => run(main, "postMessage(" + JSON.stringify(message) + ", '*')"));
  await opens(short, () => run(chat, "postMessage(" + JSON.stringify(JSON.stringify(message)) + ", '*')"));
  await opens(short, () => run(main, "const b = document.createElement('button'); b.dataset.joinWebUrl = " +
    JSON.stringify(short) + "; document.body.append(b); b.click(); b.remove()"));
  assert.equal(await run(main, "calendar"), 0, "Teams verarbeitet den Kalenderklick nicht doppelt");
  const protocolLink = link.replace("https:", "msteams:");
  await opens(link, () => app.emit("second-instance", {}, ["teams", protocolLink]));
  await opens(link, () => app.emit("second-instance", {}, ["teams", link]));
  // Das Outlook-Add-in hängt an jeden Klick neue Kennungen: trotzdem nur ein Fenster.
  const addin = n => protocolLink + "?context=%7B%7D&anon=true&deeplinkId=" + n + "&correlationId=c" + n;
  await opens(addin(1).replace("msteams:", "https:"), () => {
    for (const n of [1, 2]) app.emit("second-instance", {}, ["teams", addin(n)]);
  });
  const hash = n => base + "/_#/l/meetup-join/123/0?deeplinkId=" + n + "&p=x";
  await opens(hash(1), () => { for (const n of [1, 2]) app.emit("second-instance", {}, ["teams", hash(n)]); });
  // Zwei Angerufene sind zwei Gespräche.
  const dialed = ["a", "b"].map(n => base + "/l/call/0/0?users=" + n + "%40example.invalid");
  for (const url of dialed) app.emit("second-instance", {}, ["teams", url]);
  for (const url of dialed) {
    let w;
    await until(() => (w = wins().find(x => x.webContents.getURL() === url)) && ready(w), "Anruf " + url);
    w.close();
    await until(() => w.isDestroyed(), "Anruffenster schließen");
  }
  // Schließen trotz Einspruch: Vorschau sofort, Gespräch nach Rückfrage, sendender Chat und Neuladen gar nicht.
  const meeting = async () => {
    const before = wins();
    app.emit("second-instance", {}, ["teams", link]);
    let w;
    await until(() => (w = wins().find(x => !before.includes(x) && x.webContents.getURL() === link)) && ready(w), "Besprechungsfenster");
    return w;
  };
  let w = await meeting();
  await run(w, "preview()");
  await sleep(150);
  w.close();
  await until(() => w.isDestroyed(), "Vorschau schließen");
  w = await meeting();
  await run(w, "begin('join')");
  await until(() => run(w, 'document.title.startsWith("Anruf")'), "Gespräch");
  let asked = 0, answer = 1;
  const ask = dialog.showMessageBox;
  dialog.showMessageBox = async () => { asked++; await sleep(60); return { response: answer }; };
  w.webContents.reload();
  await sleep(150);
  assert.equal(asked, 0, "Neuladen fragt nicht");
  assert.deepEqual(await run(w, "started"), ["join"], "Neuladen beendet das Gespräch");
  w.close();
  await sleep(150);
  assert.equal(asked, 1);
  assert.deepEqual(await run(w, "started"), ["join"], "Abbrechen behält das Gespräch");
  // Die Anrufleiste fehlt kurz, Teams hält das Gespräch aber noch: Die App darf das Fenster nicht selbst schließen.
  await run(w, "window.sending = true; document.getElementById('hangup-main-btn').remove()");
  await until(() => run(w, '!document.title.startsWith("Anruf")'), "Anrufleiste fehlt");
  await sleep(500);
  assert(!w.isDestroyed(), "Laufendes Gespräch selbst geschlossen");
  await run(w, "window.sending = false; begin('join')");
  await until(() => run(w, 'document.title.startsWith("Anruf")'), "Anrufleiste wieder da");
  answer = 0;
  w.close();
  await until(() => w.isDestroyed(), "Besprechung verlassen");
  assert.equal(asked, 2, "Nur einmal fragen");
  dialog.showMessageBox = ask;
  await run(chat, "window.sending = true");
  chat.close();
  await sleep(150);
  assert(!chat.isDestroyed(), "Eine Nachricht wird noch gesendet");
  await run(chat, "window.sending = false");
  console.log("OK – close button: preview, running call, message being sent");

  app.emit("second-instance", {}, ["teams", "https://example.org/l/chat/0/0"]);
  await sleep(120);
  assert.equal(main.webContents.getURL(), "https://teams.cloud.microsoft/", "Fremde Adresse ignorieren");
  assert(!standby.isDestroyed());
  console.log("OK – long and short links, calls, navigation, calendar and msteams:");

  await run(main, "document.getElementById('team').click()");
  assert.equal(await run(main, "teams"), 1);
  assert.equal(wins().length, 3);
  chat.close();

  // A meeting card without any href or thread ID. The original handles the
  // preview once. The loaded reserve becomes a separate usable chat.
  await run(main, "document.getElementById('native').click()");
  await sleep(180);
  assert.equal(await run(main, "previews"), 1);
  assert.equal(wins().length, 2);
  if (visible) {
    await until(() => main.isFocused() && standby.isVisible(), "Vorschau vor dem Chat");
    standby.focus();
    await until(() => standby.isFocused(), "Wechsel in den Chat");
    main.focus();
    await until(() => main.isFocused(), "Zurück zur Vorschau");
  }
  const externalChat = "https://teams.microsoft.com/l/chat/19:mock@thread.v2/conversations";
  app.emit("second-instance", {}, ["teams", externalChat.replace("https:", "msteams:")]);
  await until(() => standby.webContents.getURL() === externalChat && ready(standby), "Chat neben der Vorschau");
  await run(standby, "draft.value = 'Im Gespräch'");
  await run(main, "document.querySelector('[data-tid=calling-prejoin-join-button]').click()");
  await until(() => run(main, 'document.title.startsWith("Anruf")'), "Nativer Beitritt");
  await sleep(450);
  assert.equal(wins().length, 2, "Kein Nachladen im Gespräch");
  assert.deepEqual(await run(main, "started"), ["join"]);
  await run(main, "document.getElementById('hangup-main-btn').click()");
  await until(() => run(main, "document.title === 'Chat'"), "Chat wiederhergestellt");
  const incomingChat = await reserve([standby]);
  assert.equal(await run(standby, "draft.value"), "Im Gespräch");
  assert.equal(await run(main, "draft.value"), "Entwurf");
  standby.close();
  console.log("OK – native preview keeps both chats and their drafts");

  await run(main, `
    const caller = document.createElement('section');
    caller.innerHTML = '<div>Test Caller</div><button>Accept audio</button>';
    caller.querySelector('button').onclick = () => { begin("incoming"); caller.remove(); };
    document.body.append(caller);
    window.incoming = new Notification("Test Caller", { body: "is calling" });
    true`);
  let toast;
  const accept = 'document.querySelector(".actions [title*=Audio]")';
  await until(() => (toast = wins().find(w => w.webContents.getURL().endsWith("/toast.html"))) &&
    run(toast, "!!" + accept), "Anrufkarte");
  await run(toast, accept + ".click()");
  await until(() => run(main, 'document.title.startsWith("Anruf")'), "Eingehender Anruf");
  if (visible) await until(() => main.isVisible() && incomingChat.isVisible(), "Gespräch und Chat sichtbar");
  await until(() => run(incomingChat, '!!document.querySelector("[data-tc-popout-btn]")'), "Pop-out im Begleitchat");
  app.emit("second-instance", {}, ["teams", externalChat.replace("https:", "msteams:")]);
  await until(() => incomingChat.webContents.getURL() === externalChat, "Chat beim eingehenden Anruf");
  await until(() => run(incomingChat, '!!document.querySelector("[data-tc-popout-btn]")'), "Pop-out nach Chatwechsel");
  assert.deepEqual(await run(main, "started"), ["join", "incoming"]);
  assert.equal(await run(main, "draft.value"), "Entwurf");
  assert.equal(wins().length, 3, "Gespräch, Chat und Karte");
  await run(incomingChat, 'draft.value = "Neben dem Anruf"; document.querySelector("[data-tc-popout-btn]").click()');
  let detached;
  await until(() => (detached = wins().find(w => w !== incomingChat &&
    w.webContents.getURL().endsWith("/l/chat/19:mock@thread.v2/conversations"))) && ready(detached), "Chat neben Anruf ausklappen");
  if (visible) assert(detached.isVisible());
  assert.equal(await run(main, 'document.title.startsWith("Anruf")'), true);
  assert.equal(await run(incomingChat, "draft.value"), "Neben dem Anruf");
  detached.close();
  await until(() => detached.isDestroyed(), "Nur den ausgeklappten Chat schließen");
  calendarOnly = true;
  await run(main, "document.getElementById('hangup-main-btn').click()");
  await until(() => run(main, "document.title === 'Chat'"), "Auflegen");
  console.log("OK – accept once via notification, keep live session untouched");

  // Ohne fertiges Begleitfenster bleibt das Gespräch im Hauptfenster: Ein Link darf es nicht ersetzen.
  const extra = await reserve([incomingChat, toast]);
  await run(main, "begin('protected')");
  await until(() => run(main, 'document.title.startsWith("Anruf")'), "Gespräch im Hauptfenster");
  await sleep(250);
  extra.destroy();
  await sleep(120);
  app.emit("second-instance", {}, ["teams", externalChat]);
  await sleep(300);
  assert.equal(main.webContents.getURL(), "https://teams.cloud.microsoft/", "Link ersetzt das Gespräch");
  assert.equal(await run(main, "draft.value"), "Entwurf");
  await run(main, "document.getElementById('hangup-main-btn').click(); started.pop()");
  await until(() => run(main, "document.title === 'Chat'"), "Geschütztes Gespräch beendet");
  console.log("OK – external links accept https, open one window per meeting and never replace a call");

  const calendar = await reserve([incomingChat, toast]);
  assert.equal(await run(calendar, "!!document.querySelector('[role=treeitem]')"), false);
  await run(main, "window.meeting = new Notification('Test Meeting', { body: 'Click to join' }); " +
    "meeting.onclick = () => { draft.insertAdjacentHTML('beforebegin','<div>Test Meeting</div>'); preview(); }; true");
  await until(() => run(toast, "!!document.querySelector('.card:not(.out) .actions .white')"), "Besprechungskarte");
  await run(toast, "document.querySelector('.card:not(.out) .actions .white').click()");
  await until(() => run(main, "previews === 2"), "Vorschau aus Karte");
  await sleep(350);
  assert.equal(await run(main, "teams"), 1);
  assert.deepEqual(await run(main, "started"), ["join", "incoming"], "Keine automatische Bestätigung");
  if (visible) {
    assert(calendar.isVisible() && main.isFocused(), "Separates Fenster auch ohne Chatliste");
    await run(main, "window.agrees = true");
    main.webContents.reload();
    await until(() => !calendar.isVisible(), "Neuladen beendet die Vorschau");
  }
  console.log("OK – meeting notification leaves confirmation to the user");
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
