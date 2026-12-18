// Run inside isolated.sh. Exercise the real preload and Chromium mouse events
// against local messages. As in Teams, the action surfaces live outside the rows.
const { app, BrowserWindow, protocol } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
assert.equal(process.env.WAYLAND_DISPLAY, "teams-paste-test");
assert.equal(process.env.XDG_RUNTIME_DIR, process.env.HOME + "/run");
const profile = fs.mkdtempSync(process.env.HOME + "/hover-test-");
for (const key of ["userData", "sessionData", "appData", "home"]) app.setPath(key, profile);
const sleep = n => new Promise(resolve => setTimeout(resolve, n));

const fixture = `<!doctype html><meta charset="utf-8">
<style>
  .row {position:absolute; left:130px; width:380px; height:56px}
  .bar {position:absolute; left:250px; width:260px; height:38px; display:flex}
  .bar button {flex:1}
  [data-safe-zone] {position:absolute; left:400px; top:200px; width:80px; height:8px}
  #link {position:absolute; left:520px; top:160px; height:38px}
</style>
<div class="row" data-tid="chat-pane-message" data-mid="1" style="top:146px">One</div>
<div class="row" data-tid="chat-pane-message" data-mid="2" style="top:210px">Two</div>
<button id="link">Link</button>
<div data-safe-zone><svg width="80" height="8"><rect width="80" height="8" fill="transparent"/></svg></div>
<script>
  window.hits = [];
  const row = el => el?.closest(".row");
  const owner = el => row(el)?.dataset.mid || el?.closest(".bar")?.id.split("-")[0] ||
    el?.closest("[data-safe-zone]")?.nextElementSibling?.id.split("-")[0];
  function enter(message) {
    if (!message) return;
    const id = message.dataset.mid + "-popover-surface";
    if (document.getElementById(id)) return;
    const bar = document.createElement("div");
    bar.id = id;
    bar.dataset.tid = "message-actions-container";
    bar.className = "bar";
    bar.style.top = (message.offsetTop - 50) + "px";
    bar.innerHTML = "<button>Like</button><button>Reply</button><button>More</button>";
    if (message.dataset.mid === "2") document.querySelector("[data-safe-zone]").after(bar);
    else document.body.append(bar);
  }
  // React derives enter/leave from the two ends of a bubbling mouseout.
  document.addEventListener("mouseout", e => {
    const id = owner(e.target);
    if (id && id !== owner(e.relatedTarget)) document.getElementById(id + "-popover-surface")?.remove();
    enter(row(e.relatedTarget));
  });
  document.addEventListener("mouseover", e => enter(row(e.target)));
  document.addEventListener("click", e => hits.push([owner(e.target), e.target.textContent, e.isTrusted]));
</script>`;
app.whenReady().then(() => protocol.handle("https", () =>
  new Response(fixture, { headers: { "Content-Type": "text/html" } })));
process.argv.push("--test");
require("../app/main.js");

app.whenReady().then(async () => {
  while (!BrowserWindow.getAllWindows().length) await sleep(20);
  const win = BrowserWindow.getAllWindows()[0], wc = win.webContents;
  const run = script => wc.executeJavaScript(script);
  while (!await run("!!window.hits")) await sleep(20);
  win.show();
  win.focus();
  await sleep(200);
  const move = async (x, y, delay = 40) => {
    wc.sendInputEvent({ type: "mouseMove", x, y });
    await sleep(delay);
  };
  const click = async (x, y) => {
    for (const type of ["mouseDown", "mouseUp"]) wc.sendInputEvent({ type, x, y, button: "left", clickCount: 1 });
    await sleep(40);
  };
  const bars = () => run("Array.from(document.querySelectorAll('.bar'), b => b.id[0]).join('')");
  await move(320, 236);
  assert.equal(await bars(), "2");
  await move(320, 206, 80); // gap between messages
  await move(320, 200);     // edge of the previous row
  assert.equal(await bars(), "2", "crossing the gap must not switch messages");
  await move(300, 180, 370);
  await click(300, 180);
  await move(350, 155, 90); // overshoot, then return to another action
  await move(375, 180, 350);
  await click(375, 180);
  assert.deepEqual(await run("hits"), [["2", "Like", true], ["2", "Reply", true]]);
  await move(525, 178);
  await click(525, 178);
  assert.deepEqual(await run("hits.at(-1)"), [undefined, "Link", true]);
  await move(330, 225);
  await move(242, 183, 400);
  assert.equal(await bars(), "1", "resting on the neighbouring message switches the toolbar");
  await move(335, 230);
  await move(120, 350);
  assert.equal(await bars(), "", "moving away closes immediately");
  await move(428, 225);
  await move(428, 204); // Fluent SVG, then a short detour out of it
  await move(392, 204);
  await move(464, 180);
  await click(464, 180);
  assert.deepEqual(await run("hits.at(-1)"), ["2", "More", true]);
  await move(480, 155);
  await run('document.dispatchEvent(new Event("scroll"))');
  assert.equal(await bars(), "", "scroll cancels the detour without activating the row underneath");
  await move(300, 228);
  await move(315, 202);
  await run('document.querySelector(".bar").remove()');
  await move(160, 155, 340);
  assert.equal(await bars(), "1", "unmounting an old toolbar cannot block a new one");
  console.log("OK – message actions, overshoot, safe zone, links, scroll and row switches");
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
