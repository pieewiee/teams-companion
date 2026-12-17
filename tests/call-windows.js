// Ausführen mit ~/.local/share/teams-app/electron/electron tests/call-windows.js
// Eigenes, leeres Profil und lokale HTML-Antworten. Es findet kein Anruf statt.
process.on("uncaughtException", e => { console.error(e); process.exit(1); });
const { app, protocol, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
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

const fixture = `<!doctype html><body>
<div data-track-thread-id="19:mock@thread.v2"></div>
<div role="treeitem" data-item-type="chat" aria-selected="true" data-fui-tree-item-value="19:mock@thread.v2">Test</div>
<button id="dial" data-tid="default-chat-call-audio-button" onclick="document.getElementById('hang').hidden=false;document.getElementById('hang').id='hangup-main-btn';this.remove()">Audio</button>
<button id="hang" hidden onclick="this.remove()">Leave</button></body>`;
app.whenReady().then(() => protocol.handle("https", () =>
  new Response(fixture, { headers: { "Content-Type": "text/html" } })));
process.argv.push("--test");
require("../app/main.js");

app.whenReady().then(async () => {
  const wins = () => BrowserWindow.getAllWindows();
  const run = (w, code) => w.webContents.executeJavaScript(code, true);
  await until(() => wins().length, "Hauptfenster");
  const main = wins()[0];
  for (let n = 0; n < 2; n++) {
    await until(() => wins().length === 2, "Reservefenster");
    const spare = wins().find(w => w !== main);
    await until(() => run(spare, '!!window.__tcVer && !!document.getElementById("dial")'), "Preload");
    await sleep(200);
    assert.equal(await run(spare, "window.__tcSecondary"), true);
    assert.equal(await run(main, "!!window.__tcSecondary"), false);
    // Ein ungültiger Blob liefert beim echten Abspielversuch einen Fehler.
    const sound = `(async () => {
      const a = new Audio('blob:https://teams.cloud.microsoft/mock');
      try { await a.play(); return 'suppressed'; } catch { return 'attempted'; }
    })()`;
    assert.equal(await run(main, sound), "attempted");
    assert.equal(await run(spare, sound), "suppressed");
    const start = Date.now();
    await run(main, 'document.getElementById("dial").click()');
    await until(() => run(spare, 'document.title.startsWith("Anruf")'), "Anruf im Reservefenster");
    const leave = Date.now();
    await run(spare, 'document.getElementById("hangup-main-btn").click()');
    await until(() => spare.isDestroyed(), "Schließen nach Auflegen");
    assert(!main.isDestroyed());
    console.log("OK", n + 1, "Start", leave - start, "ms, Schließen", Date.now() - leave, "ms");
  }
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
