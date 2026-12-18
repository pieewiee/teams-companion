// Visible windows on the private KWin desktop only. kdialog stands in for
// a different application with a text field and its own Wayland connection.
const { app, BrowserWindow, protocol } = require("electron");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
assert.equal(process.env.WAYLAND_DISPLAY, "teams-paste-test");
assert.equal(process.env.XDG_RUNTIME_DIR, process.env.HOME + "/run");
app.setName("teams-app");
const profile = fs.mkdtempSync(process.env.HOME + "/focus-");
for (const key of ["userData", "sessionData", "appData", "home"]) app.setPath(key, profile);
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("mute-audio");
const sleep = n => new Promise(resolve => setTimeout(resolve, n));
async function until(check, label) {
  for (let i = 0; i < 150; i++) {
    if (await check()) return;
    await sleep(25);
  }
  throw new Error(label);
}
app.whenReady().then(() => protocol.handle("https", () => new Response(
  '<!doctype html><title>Chat</title><textarea></textarea>', { headers: { "Content-Type": "text/html" } })));
require("../app/main.js");

app.whenReady().then(async () => {
  const wins = () => BrowserWindow.getAllWindows();
  const toast = () => wins().find(w => w.webContents.getURL().endsWith("/toast.html"));
  const main = wins()[0];
  const run = script => main.webContents.executeJavaScript(script);
  const card = script => toast().webContents.executeJavaScript(script);
  const notify = id => run("window.note" + id + " = new Notification('Sender " + id + "', {body:'Message'}); true");
  const click = async selector => {
    const point = await card("(() => {const r = document.querySelector(" + JSON.stringify(selector) +
      ").getBoundingClientRect(); return {x:Math.round(r.left + 10),y:Math.round(r.top + 6)};})()");
    for (const type of ["mouseDown", "mouseUp"])
      toast().webContents.sendInputEvent({ type, ...point, button: "left", clickCount: 1 });
  };
  await until(() => main.isFocused() && run("!!window.__tcVer"), "Teams loaded");
  const writers = [];
  async function editElsewhere() {
    const editor = spawn("kdialog", ["--title", "Test editor", "--inputbox", "Notes"], { stdio: "ignore" });
    writers.push(editor);
    await until(() => !BrowserWindow.getFocusedWindow(), "Other application focused");
    assert.equal(editor.exitCode, null);
  }
  await editElsewhere();
  // Count every focus event, including a brief switch followed by restoration.
  const activated = [];
  app.on("browser-window-focus", (_, win) => activated.push(win.id));
  await notify(1);
  await until(() => toast()?.isVisible(), "First card");
  await sleep(120);
  assert.deepEqual(activated, [], "Notification stole focus from another app");

  await click(".reply input");
  await until(() => toast().isFocused() && card("document.hasFocus() && document.activeElement.matches('.reply input')"),
    "First click should focus the quick reply");
  toast().webContents.sendInputEvent({ type: "char", keyCode: "x" });
  await until(() => card("document.activeElement.value === 'x'"), "Quick reply received input");
  await notify(2);
  await until(() => card("document.querySelectorAll('.card').length === 2"), "Stacked card");
  assert(toast().isFocused());
  assert.equal(await card("document.activeElement.value"), "x");
  assert(!activated.includes(main.id));

  await editElsewhere();
  activated.length = 0;
  await run("note1.close(); note2.close()");
  await until(() => !toast().isVisible(), "Cards hidden");
  await notify(3);
  await until(() => toast().isVisible(), "Reused popup");
  await sleep(140);
  assert.deepEqual(activated, [], "Reused popup took focus");
  await click(".row");
  await until(() => main.isFocused(), "Explicit click opens Teams");
  for (const editor of writers) editor.kill();
  console.log("OK – notification focus, first-click reply, stacked cards, reuse and explicit opening");
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
