// End to end against local pages on the private test compositor. Never make
// a request to the user's Teams instance, clipboard or MCP transport.
const { app, BrowserWindow, Menu, clipboard, protocol } = require("electron");
const { execFile } = require("node:child_process");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const home = process.env.HOME;
assert.equal(process.env.WAYLAND_DISPLAY, "teams-paste-test");
assert.equal(process.env.XDG_RUNTIME_DIR, home + "/run");
const profile = fs.mkdtempSync(home + "/chat-api-");
for (const key of ["userData", "sessionData", "appData", "home"]) app.setPath(key, profile);
app.commandLine.appendSwitch("disable-background-networking");
fs.writeFileSync(profile + "/chat-access", "send\n", { mode: 0o600 });
const one = "19:tc-one@thread.v2", two = "19:tc-two_users@unq.gbl.spaces";
const fixture = `<!doctype html><meta charset="utf-8"><title>Chat</title>
<body style="padding-top:60px">
<div role="tree">
  <div role="treeitem" id="a" data-item-type="chat" aria-selected="true" data-fui-tree-item-value="${one}">
    <span id="title-chat-list-item_A">Alpha</span><span>Private preview A</span>
  </div>
  <div role="treeitem" id="b" data-item-type="chat" aria-selected="false" data-fui-tree-item-value="${two}">
    <span id="title-chat-list-item_B">Beta</span><span>Private preview B</span>
  </div>
</div>
<div data-tid="chat-pane-compose-message-footer" id="footer">
  <div id="field"></div>
  <button id="submit" data-track-thread-id="${one}" data-tid="sendMessageCommands-send" disabled>Send</button>
</div>
<script src="/test-editor.js"></script>
<script>
  window.outbox = [];
  window.stall = false;
  const send = document.getElementById("submit");
  ClassicEditor.create(field).then(editor => {
    window.ed = editor;
    editor.ui.getEditableElement().dataset.tid = "ckeditor";
    editor.model.document.on("change:data", () => { send.disabled = !editor.getData(); });
    for (const row of [a,b]) row.onclick = () => {
      a.ariaSelected = String(row === a);
      b.ariaSelected = String(row === b);
      send.dataset.trackThreadId = row.dataset.fuiTreeItemValue;
      ed.setData("");
    };
    if (location.pathname.includes("${two}")) b.click();
    send.onclick = () => {
      outbox.push([send.dataset.trackThreadId, ed.getData()]);
      if (!stall) ed.setData("");
    };
  });
</script>`;
let access;
const build = Menu.buildFromTemplate;
Menu.buildFromTemplate = function(items) {
  access = items.find(i => i.label?.startsWith("Lokale Chatschnittstelle"))?.submenu || access;
  return build.call(this, items);
};
app.whenReady().then(() => protocol.handle("https", ({ url }) => {
  if (new URL(url).pathname === "/test-editor.js")
    return new Response(fs.readFileSync(process.env.CKEDITOR_BUILD), { headers: { "Content-Type": "application/javascript" } });
  return new Response(fixture, { headers: { "Content-Type": "text/html" } });
}));
require("../app/main.js");
const cli = path.resolve(__dirname, "../bin/teams-chat");
function command(args, text) {
  return new Promise((resolve, reject) => {
    const child = execFile(cli, args, { timeout: 24000 }, (err, output, stderr) => {
      try {
        const result = JSON.parse(output);
        assert.equal(err?.code || 0, result.ok ? 0 : 1);
        assert(!stderr);
        resolve(result);
      } catch (e) { reject(new Error(String(e) + " " + stderr)); }
    });
    child.stdin.end(text);
  });
}
async function until(check, label) {
  for (let i = 0; i < 160; i++) {
    if (await check()) return;
    await delay(30);
  }
  throw Error(label);
}
app.whenReady().then(async () => {
  const wins = () => BrowserWindow.getAllWindows();
  const run = (w, script) => w.webContents.executeJavaScript(script);
  let main;
  const page = script => run(main, script);
  await until(() => (main = wins().find(w => w.isVisible())) && page("!!window.ed && ed.state === 'ready'"), "editor");
  await clipboard.writeText("desktop clipboard");
  const status = await command(["status"]);
  assert.deepEqual(status, { ok: true, mode: "send", teams_ready: true, open_chats: 1 });
  const list = await command(["list", "ALP"]);
  assert.deepEqual(list.chats, [{ chat_id: one, title: "Alpha", open: true }]);
  assert(!JSON.stringify(list).includes("Private"));
  const text = "Grüße <Team> & 🌿\r\n\r\nZeile 3\n' ); window.bad = 1; //";
  const draft = await command(["draft"], text);
  assert.equal(draft.status, "drafted", JSON.stringify(draft));
  assert.equal(draft.chat_id, one);
  assert.equal(await page("outbox.length"), 0);
  assert.equal(await page("!!window.bad"), false);
  assert.equal(await page("ed.model.document.getRoot().childCount"), 4);
  assert.match(await page("ed.getData()"), /Grüße &lt;Team&gt; &amp; 🌿/);
  assert.equal(await clipboard.readText(), "desktop clipboard");
  const revise = await command(["draft", "--chat", one, "--replace", draft.draft_id], "Überarbeitet");
  assert.equal(revise.status, "drafted");
  assert.notEqual(revise.draft_id, draft.draft_id);
  const send = id => command(["send", "--chat", one, "--draft", id]);
  assert.equal((await send(draft.draft_id)).error, "draft_changed");
  assert.equal((await send(revise.draft_id)).status, "submitted");
  assert.equal((await send(revise.draft_id)).error, "draft_changed");
  assert.deepEqual(await page("outbox"), [[one, "<p>Überarbeitet</p>"]]);
  const before = await command(["draft", "--chat", one], "Agent");
  await page('ed.setData("<p>Manual change</p>")');
  assert.equal((await send(before.draft_id)).error, "draft_changed");
  assert.equal((await command(["send", "--chat", one], "Bad")).error, "existing_content");
  assert.equal(await page("ed.getData()"), "<p>Manual change</p>");
  const other = await command(["draft", "--chat", two], "Second chat");
  assert.equal(other.status, "drafted", JSON.stringify(other));
  const second = wins().find(w => w !== main && w.isVisible());
  assert.equal(await run(second, "ed.getData()"), "<p>Second chat</p>");
  assert.equal(await page("ed.getData()"), "<p>Manual change</p>");
  assert.equal((await command(["status"])).open_chats, 2);
  assert.equal((await send(other.draft_id)).error, "draft_changed", "ticket belongs to a different chat");
  assert.equal(await run(second, "outbox.length"), 0);
  await run(second, "a.click()");
  assert.equal((await command(["draft", "--chat", one], "Ambiguous")).error, "multiple_windows");
  assert.equal((await command(["send", "--chat", one], "Ambiguous")).error, "multiple_windows");
  assert.equal(await page("ed.getData()"), "<p>Manual change</p>");
  assert.equal(await run(second, "ed.getData()"), "");
  second.close();
  await until(() => second.isDestroyed(), "close pop-out");
  await page('ed.setData(""); footer.insertAdjacentHTML("beforeend",\'<div data-tid="attachment-card">file</div>\')');
  assert.equal((await command(["send", "--chat", one], "Bad")).error, "existing_content");
  await page("footer.lastElementChild.remove(); true");
  access[1].click();
  assert.equal((await command(["send", "--chat", one], "Bad")).error, "draft_only");
  assert.equal(await page("ed.getData()"), "");
  const change = await command(["draft", "--chat", one], "Check recipient");
  access[2].click();
  await page("send.dataset.trackThreadId = " + JSON.stringify(two));
  assert.equal((await send(change.draft_id)).error, "draft_changed");
  assert.equal(await page("outbox.length"), 1);
  await page("a.click()");
  const ready = await command(["draft", "--chat", one], "Wait for review");
  await page("send.disabled = true");
  assert.equal((await send(ready.draft_id)).error, "send_disabled");
  assert.equal(await page("ed.getData()"), "<p>Wait for review</p>");
  await page('send.disabled = false; send.after(send.cloneNode(true)); true');
  assert.equal((await send(ready.draft_id)).error, "no_send_button");
  await page('send.nextElementSibling.remove(); ed.setData(""); true');
  assert.equal(await page("outbox.length"), 1, "no clicks on disabled or ambiguous buttons");
  const direct = await command(["send", "--chat", one], "New");
  assert.deepEqual(direct, { ok: true, status: "submitted", chat_id: one, delivery_confirmed: false });
  await page("stall = true");
  const slow = command(["send", "--chat", one], "Slow");
  await until(() => page("outbox.length === 3"), "pending submission");
  assert.equal((await command(["send", "--chat", one], "Concurrent")).error, "busy");
  assert.equal((await slow).error, "submission_unknown");
  assert.equal(await page("outbox.length"), 3, "never retry an unconfirmed click");
  await page('stall = false; ed.setData("")');
  console.log("OK – CLI, CKEditor, chat targeting, revisions, manual edits, attachments, tray policy and send outcomes");
  if (process.env.TEAMS_CHAT_VENV) {
    const dir = home + "/.local/share/teams-app";
    fs.mkdirSync(dir, { recursive: true });
    fs.symlinkSync(process.env.TEAMS_CHAT_VENV, dir + "/chat-venv");
    await new Promise((resolve, reject) => {
      execFile(dir + "/chat-venv/bin/python", ["-I", "-B", path.join(__dirname, "chat-mcp.py")],
        { timeout: 22000 }, (err, out, stderr) => {
          if (err) return reject(new Error(stderr || String(err)));
          console.log(out.trim());
          resolve();
        });
    });
    assert.deepEqual(await page("outbox.slice(3)"), [[one, "<p>MCP revised</p>"], [one, "<p>Direct MCP</p>"]]);
  }
  access[0].click();
  assert.equal((await command(["status"])).error, "offline");
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
