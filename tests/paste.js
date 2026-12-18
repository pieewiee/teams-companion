// Run through isolated.sh only. This test writes to the nested compositor's clipboard.
const { app, BrowserWindow, protocol, clipboard, ClipboardItem, Menu } = require("electron");
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
assert.equal(process.env.WAYLAND_DISPLAY, "teams-paste-test");
assert.equal(process.env.XDG_RUNTIME_DIR, process.env.HOME + "/run");
const profile = fs.mkdtempSync(process.env.HOME + "/links-test-");
for (const key of ["userData", "sessionData", "appData", "home"]) app.setPath(key, profile);
const dir = path.join(profile, "microsoft-edge/Default");
fs.mkdirSync(dir, { recursive: true });
const db = new DatabaseSync(path.join(dir, "History"));
const url = "https://example.test/path?q=1&b=2#hello", label = "Projekt <Q4> & Start";
db.exec("create table urls(url text, title text, last_visit_time integer)");
db.prepare("insert into urls values(?,?,?)").run(url, label, 13300000000000000n);
db.close();
const sleep = n => new Promise(r => setTimeout(r, n));
app.whenReady().then(() => protocol.handle("https", () => new Response(
  '<!doctype html><body><div class="ck-editor" id="box" contenteditable="true"></div><input id="simple"></body>',
  { headers: { "Content-Type": "text/html" } })));
process.argv.push("--test");
require("../app/main.js");
app.whenReady().then(async () => {
  while (!BrowserWindow.getAllWindows().length) await sleep(20);
  const w = BrowserWindow.getAllWindows()[0], wc = w.webContents, run = src => wc.executeJavaScript(src, true);
  w.show();
  w.focus();
  while (!await run("!!document.getElementById('box')")) await sleep(20);
  await sleep(300);
  const paste = async () => {
    await run("box.innerHTML='';box.focus();true");
    wc.paste();
    await sleep(240);
    return run("[box.textContent,box.querySelector('a')?.href]");
  };
  await clipboard.writeText(url);
  assert.deepEqual(await paste(), [label, url]);

  await run("box.innerHTML='';box.focus();true");
  const shortcut = async (keyCode, modifiers = ["control"]) => {
    for (const type of ["keyDown", "keyUp"]) wc.sendInputEvent({ type, keyCode, modifiers });
    await sleep(350);
  };
  await shortcut("V");
  assert.equal(await run("box.textContent"), label);
  await run("document.getSelection().selectAllChildren(box)");
  await shortcut("C");
  assert.equal(await clipboard.readText(), label);
  await clipboard.writeText(url);
  await run("box.innerHTML='';box.focus();true");
  await shortcut("V", ["control", "shift"]);
  assert.deepEqual(await run("[box.textContent,!!box.querySelector('a')]"), [url, false]);
  // Force the asynchronous title lookup to finish after the next user action.
  const read = clipboard.readText.bind(clipboard);
  clipboard.readText = async () => { await sleep(350); return read(); };
  for (const action of ["simple.focus()", "document.execCommand('insertText', false, '!')"]) {
    await run("box.innerHTML='';box.focus();true");
    wc.paste();
    await sleep(80);
    assert.equal(await run("box.textContent"), url);
    await run(action);
    await sleep(450);
    assert.equal(await run("box.textContent"), url + (action.startsWith("simple") ? "" : "!"));
    assert.equal(await run("simple.value"), "");
  }
  clipboard.readText = read;
  await clipboard.writeText(url + "-missing");
  assert.equal((await paste())[0], url + "-missing");
  await clipboard.write([new ClipboardItem({ "text/plain": url, "text/html": '<a href="' + url + '"><b>Manuell</b></a>' })]);
  assert.deepEqual(await paste(), ["Manuell", url]);
  await clipboard.writeText(url);
  await run("simple.focus()");
  wc.paste();
  await sleep(250);
  assert.equal(await run("simple.value"), url);
  let items;
  const popup = Menu.prototype.popup;
  Menu.prototype.popup = function () { items = this.items; };
  wc.emit("context-menu", {}, { linkURL: url, linkText: "Mein Link" });
  await items.find(t => t.label === "Link kopieren").click();
  await sleep(120);
  assert.equal(await clipboard.readText(), "Mein Link");
  assert.deepEqual(await paste(), ["Mein Link", url]);
  await items.find(t => t.label === "Linkadresse kopieren").click();
  await sleep(120);
  assert.equal(await clipboard.readText(), url);
  Menu.prototype.popup = popup;
  await clipboard.write([new ClipboardItem({ "text/plain": url, "electron application/bookmark": { url, title: "Lesezeichen" } })]);
  assert.deepEqual(await paste(), ["Lesezeichen", url]);
  console.log("OK – native paste, delayed title, focus, typing, input, context menu, HTML and bookmark");
  app.exit(0);
}).catch(e => { console.error(e); app.exit(1); });
