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
// No clipboard metadata or matching browser history, as in an RDP paste.
const webUrl = "https://example.test/edge-only", webRequests = [];
require("../app/link-title").publicTitle = async address => {
  webRequests.push(address);
  return address === webUrl ? "Edge Page Title" : null;
};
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
  await shortcut("A");
  await shortcut("C");
  assert.equal(await clipboard.readText(), label);
  assert.deepEqual(await paste(), [label, url]);
  await clipboard.writeText(url);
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
  assert.deepEqual(webRequests, []);
  await clipboard.writeText(webUrl);
  assert.deepEqual(await paste(), ["Edge Page Title", webUrl]);
  assert.deepEqual(webRequests, [webUrl]);
  await run("box.innerHTML='';box.focus();true");
  await shortcut("V", ["control", "shift"]);
  assert.equal(await run("box.textContent"), webUrl);
  assert.deepEqual(webRequests, [webUrl]);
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
  assert.equal(await clipboard.readText(), label);
  assert.deepEqual(await paste(), [label, url]);
  wc.emit("context-menu", {}, { linkURL: url + "-unknown", linkText: "Mein Link" });
  await items.find(t => t.label === "Link kopieren").click();
  assert.deepEqual(await paste(), ["Mein Link", url + "-unknown"]);
  wc.emit("context-menu", {}, { linkURL: url });
  await items.find(t => t.label === "Linkadresse kopieren").click();
  await sleep(120);
  assert.equal(await clipboard.readText(), url);
  Menu.prototype.popup = popup;
  await clipboard.write([new ClipboardItem({ "text/plain": url, "electron application/bookmark": { url, title: "Lesezeichen" } })]);
  assert.deepEqual(await paste(), ["Lesezeichen", url]);
  if (process.env.CKEDITOR_BUILD) {
    // Optional real CKEditor 5 classic build. Check the serialized message as
    // well as the visible text, since a DOM-only change can be discarded.
    await run(fs.readFileSync(process.env.CKEDITOR_BUILD, "utf8") + "\n;true");
    await run(`(async () => {
      const area = document.body.appendChild(document.createElement("div"));
      window.ed = await ClassicEditor.create(area);
      window.edit = ed.ui.getEditableElement();
      edit.dataset.tid = "ckeditor";
    })()`);
    await clipboard.writeText(url);
    for (const prefix of ["", "<p>Hello&nbsp;</p>"]) {
      await run(`ed.setData(${JSON.stringify(prefix)}); ed.editing.view.focus();
        ed.model.change(w => w.setSelection(ed.model.document.getRoot().getChild(0), "end")); true`);
      await shortcut("V");
      assert.deepEqual(await run("[edit.querySelector('a')?.textContent,edit.querySelector('a')?.href]"), [label, url]);
      assert.equal(await run("ed.getData()"), '<p>' + (prefix ? "Hello " : "") +
        '<a href="https://example.test/path?q=1&amp;b=2#hello">Projekt &lt;Q4&gt; &amp; Start</a></p>');
    }
    await clipboard.write([new ClipboardItem({
      "text/plain": url, "text/html": '<a href="' + url + '">' + url + '</a>'
    })]);
    await run('ed.setData(""); ed.editing.view.focus(); true');
    await shortcut("V");
    assert.deepEqual(await run("[edit.querySelector('a')?.textContent,edit.querySelector('a')?.href]"), [label, url]);
    await clipboard.writeText(url);
    await run('ed.setData(""); ed.editing.view.focus(); true');
    await shortcut("V", ["control", "shift"]);
    assert.equal(await run("edit.textContent"), url);
    await shortcut("A");
    await shortcut("C");
    assert.equal(await clipboard.readText(), label);
    await run('ed.setData(""); ed.editing.view.focus(); true');
    await shortcut("V");
    assert.deepEqual(await run("[edit.querySelector('a')?.textContent,edit.querySelector('a')?.href]"), [label, url]);
    await clipboard.writeText(webUrl);
    await run('ed.setData(""); ed.editing.view.focus(); true');
    await shortcut("V");
    assert.equal(await run("ed.getData()"), '<p><a href="' + webUrl + '">Edge Page Title</a></p>');
    // Reproduce Teams' text schema, which has no standard linkHref command.
    await run(`
      ed.model.schema.extend("$text", { allowAttributes: "href" });
      ed.model.schema.addAttributeCheck((context, name) => name === "linkHref" ? false : undefined);
      ed.conversion.for("downcast").attributeToElement({
        model: "href",
        view: (href, { writer }) => writer.createAttributeElement("a", { href })
      });
      ed.setData("<p>Text&nbsp;</p>");
      ed.editing.view.focus();
      ed.model.change(w => w.setSelection(ed.model.document.getRoot().getChild(0), "end"));
      true
    `);
    assert.equal(await run('ed.model.schema.checkAttributeInSelection(ed.model.document.selection, "linkHref")'), false);
    // Teams can replace a pasted URL with a shortened label immediately.
    // Once that happens a later exact-text match cannot recover the input.
    await run(`
      window.rawPastes = 0;
      edit.addEventListener("paste", e => {
        if (e.clipboardData.getData("text/plain") !== ${JSON.stringify(url)}) return;
        window.rawPastes++;
        e.preventDefault();
        e.stopImmediatePropagation();
        ed.model.change(w => ed.model.insertContent(w.createText("https://example.test/…")));
      }, true);
      true
    `);
    await clipboard.writeText(url);
    await shortcut("V");
    assert.equal(await run("rawPastes"), 0);
    assert.equal(await clipboard.readText(), url);
    assert.equal(await run("ed.getData()"), '<p>Text <a href="https://example.test/path?q=1&amp;b=2#hello">Projekt &lt;Q4&gt; &amp; Start</a></p>');
    assert.equal(await run('ed.model.document.selection.hasAttribute("href")'), false);
    console.log("OK – Teams href schema, title, query, fragment and caret");
    const fresh = "https://example.test/commits?until=refs%2Fheads%2Fmain#updates";
    const shortened = "https://example.test/commits?until=refs%2Fheads…";
    await run(`
      ed.setData(""); ed.editing.view.focus();
      edit.addEventListener("paste", e => {
        e.preventDefault();
        e.stopImmediatePropagation();
        ed.model.change(w => ed.model.insertContent(w.createText(${JSON.stringify(shortened)},
          { href: e.clipboardData.getData("text/plain") })));
      }, { capture: true, once: true });
      true
    `);
    await clipboard.writeText(fresh);
    await shortcut("V");
    assert.equal(await run("edit.querySelector('a')?.textContent"), shortened);
    // Edge commits the URL after the initial lookup has already finished.
    const history = new DatabaseSync(path.join(dir, "History"));
    history.prepare("insert into urls values(?,?,?)").run(fresh, "Recent commits", 13300000000000001n);
    history.close();
    for (let n = 0; n < 25 && await run("edit.querySelector('a')?.textContent") === shortened; n++) await sleep(100);
    assert.deepEqual(await run("[edit.querySelector('a')?.textContent,edit.querySelector('a')?.href]"),
      ["Recent commits", fresh]);
    assert.equal(webRequests.filter(address => address === fresh).length, 1);
    console.log("OK – shortened label, late Edge title and no repeated online lookup");
    await run("ed.destroy()");
    console.log("OK – CKEditor 5 saved the titled link with the full target URL");
  }
  console.log("OK – native paste, delayed title, focus, typing, input, context menu, HTML and bookmark");
  app.exit(0);
}).catch(e => { console.error(e); app.exit(1); });
