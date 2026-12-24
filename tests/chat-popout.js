// Real preload, clicks and window routing on the private KWin desktop.
const { app, BrowserWindow, protocol } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
assert.equal(process.env.WAYLAND_DISPLAY, "teams-paste-test");
assert.equal(process.env.XDG_RUNTIME_DIR, process.env.HOME + "/run");
const profile = fs.mkdtempSync(process.env.HOME + "/popout-test-");
for (const key of ["userData", "sessionData", "appData", "home"]) app.setPath(key, profile);
const sleep = n => new Promise(resolve => setTimeout(resolve, n));
async function until(check, label) {
  for (let n = 0; n < 120; n++) {
    if (await check()) return;
    await sleep(30);
  }
  throw new Error(label);
}

const first = "19:one@thread.v2", second = "19:two_users@unq.gbl.spaces";
const fixture = `<!doctype html><html lang="de"><meta charset="utf-8">
<body style="padding-top:60px">
<div role="tree">
  <div role="treeitem" aria-selected="true" aria-labelledby="title-chat-list-item_${first}" id="one">A</div>
  <div role="treeitem" aria-selected="false" data-fui-tree-item-value="chat|${encodeURIComponent(second)}" id="two">
    B <button data-testid="more-menu-trigger" onclick="menu()">More</button></div>
  <div role="treeitem" data-item-type="channel" data-thread-id="19:other@thread.tacv2" id="channel">Channel</div>
</div>
<div id="pane" data-track-thread-id="${first}"></div>
<div id="tools">
  <button data-testid="chat-info-pane-button" id="details" aria-label="Fermer" disabled>Details</button>
  <button data-tid="chat-header-more-menu-trigger" onclick="menu()">Options</button>
</div>
<textarea id="draft"></textarea>
<script>
  window.actions = 0;
  for (const el of [one,two]) el.addEventListener("click", e => {
    if (e.target.closest("button")) return;
    one.ariaSelected = String(el === one);
    two.ariaSelected = String(el === two);
    pane.dataset.trackThreadId = el === one ? "${first}" : "${second}";
  });
  function menu() {
    const m = document.createElement('div');
    m.role = "menu";
    m.innerHTML = '<div role="menuitem" data-testid="hide-chat-menu-item" onclick="actions++">Masquer</div>';
    m.onkeydown = e => { if (e.key === "Escape") m.remove(); };
    document.body.append(m);
  }
</script>`;
app.whenReady().then(() => protocol.handle("https", () =>
  new Response(fixture, { headers: { "Content-Type": "text/html" } })));
require("../app/main.js");
app.whenReady().then(async () => {
  const wins = () => BrowserWindow.getAllWindows();
  const run = (w, script) => w.webContents.executeJavaScript(script);
  let main;
  const header = 'document.querySelector("[data-tc-popout-btn]")';
  await until(() => (main = wins().find(w => w.isVisible())) && run(main, "!!" + header), "header");
  const page = script => run(main, script);
  const click = async (target, count = 1) => {
    const { x, y } = await page("(() => {const r = (" + target +
      ").getBoundingClientRect();return {x:Math.round(r.x+5),y:Math.round(r.y+5)}})()");
    for (let i = 1; i <= count; i++) {
      for (const type of ["mouseDown", "mouseUp"])
        main.webContents.sendInputEvent({ type, x, y, button: "left", clickCount: i });
    }
  };
  const open = async (action, id) => {
    let spare;
    await until(() => (spare = wins().find(w => !w.isVisible())) && run(spare, "!!window.__tcVer && !!window.pane"), "spare");
    await sleep(120);
    main.focus();
    await until(() => main.isFocused(), "main window focus");
    await action();
    await until(async () => spare.isVisible() && await run(spare, "pane.dataset.trackThreadId") === id, "open " + id);
    assert.equal(await run(spare, "!!" + header), false, "detached chat has no recursive pop-out");
    assert.equal(await page("draft.value"), "unsent");
    assert.equal(wins().filter(w => w.isVisible()).length, 2);
    spare.close();
    await until(() => spare.isDestroyed(), "close chat");
  };
  await page("draft.value = 'unsent'");
  assert.equal(await page(header + ".title"), "Chat in neuem Fenster öffnen");
  assert.equal(await page(header + ".disabled"), false);
  await open(() => click(header), first);
  await page('tools.replaceChildren(tools.lastElementChild); true');
  await until(() => page("!!" + header), "button restored beside overflow");
  await page('tools.append(document.createElement("span")); true');
  assert.equal(await page('document.querySelectorAll("[data-tc-popout-btn]").length'), 1);
  await open(async () => {
    await click('two.querySelector("button")');
    await until(() => page('!!document.querySelector("[data-tc-popout]")'), "row menu");
    await click('document.querySelector("[data-tc-popout]")');
  }, second);
  assert.equal(await page('!!document.querySelector("[role=menu]")'), false);
  assert.equal(await page("actions"), 0, "never trigger the original menu item");
  assert.equal(await page("pane.dataset.trackThreadId"), first, "row menu leaves selection alone");
  await open(async () => {
    await page('tools.querySelector("[data-tid]").click()');
    await until(() => page('!!document.querySelector("[data-tc-popout]")'), "header menu");
    await page('document.querySelector("[data-tc-popout]").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))');
  }, first);
  await open(() => click("two", 2), second);
  await click("channel", 2);
  await sleep(200);
  assert.equal(wins().filter(w => w.isVisible()).length, 1, "leave channels alone");
  await page(`pane.removeAttribute("data-track-thread-id");
    two.removeAttribute("data-fui-tree-item-value");
    const title = document.createElement("span");
    title.id = "title-chat-list-item_${second}";
    two.append(title); true`);
  await open(() => click(header), second);
  await page('tools.replaceChildren(document.createElement("span")); true');
  await until(() => page("!" + header), "remove the action when leaving chat");
  console.log("OK – chat header, fallback, localized row and header menus, keyboard, double click, drafts");
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
