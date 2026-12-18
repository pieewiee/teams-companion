// Run through isolated.sh. The real Teams preload, IPC and toast window run
// against local fixtures. Never access a real Teams page or the system tray.
const { app, BrowserWindow, protocol } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
assert.equal(process.env.WAYLAND_DISPLAY, "teams-paste-test");
assert.equal(process.env.XDG_RUNTIME_DIR, process.env.HOME + "/run");
const profile = fs.mkdtempSync(process.env.HOME + "/avatar-test-");
for (const key of ["userData", "sessionData", "appData", "home"]) app.setPath(key, profile);
const sleep = n => new Promise(resolve => setTimeout(resolve, n));
async function until(check, label) {
  for (let i = 0; i < 120; i++) {
    if (await check()) return;
    await sleep(25);
  }
  throw new Error(label);
}

const svg = color => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">
  <rect width="64" height="64" fill="${color}"/></svg>`;
const green = "data:image/svg+xml," + encodeURIComponent(svg("lime"));
const red = "data:image/svg+xml," + encodeURIComponent(svg("red"));
const fixture = `<!doctype html><meta charset="utf-8">
<div id="area" data-tid="app-layout-area--in-app-notifications"></div>
<script>
  function banner(name) {
    const group = document.createElement("div");
    group.setAttribute("role", "group");
    group.innerHTML = '<img data-testid="teams-icon" width="18" src="${red}"><span>Microsoft Teams</span>' +
      '<span class="fui-Avatar" data-testid="normal-toast-image"><span>XX</span>' +
      '<img data-testid="reaction-badge-icon-standard" src="${red}"></span>' +
      '<span>' + name + '</span><span>Hello</span>';
    area.append(group);
    return group.querySelector(".fui-Avatar");
  }
  function photo(slot) {
    const img = new Image();
    img.className = "fui-Avatar__image";
    img.src = "${green}";
    slot.append(img);
  }
</script>`;
const pending = new Map();
app.whenReady().then(() => protocol.handle("https", async request => {
  const path = new URL(request.url).pathname;
  if (path === "/public") return new Response(svg("lime"), { headers: {
    "Content-Type": "image/svg+xml", "Access-Control-Allow-Origin": "*"
  } });
  if (path.startsWith("/slow")) {
    await new Promise(resolve => pending.set(path, resolve));
    return new Response(svg("lime"), { headers: { "Content-Type": "image/svg+xml" } });
  }
  return new Response(fixture, { headers: { "Content-Type": "text/html" } });
}));
process.argv.push("--test");
require("../app/main.js");

app.whenReady().then(async () => {
  const windows = () => BrowserWindow.getAllWindows();
  await until(() => windows().length, "main window");
  const main = windows()[0].webContents;
  const run = script => main.executeJavaScript(script);
  await until(() => run("!!window.__tcVer && !!window.banner"), "Teams preload");
  await run(`window.first = new Notification("Test SVG", { icon: "${green}" }); true`);
  const toast = () => windows().find(w => w.webContents.getURL().endsWith("/toast.html"));
  await until(toast, "notification window");
  const view = script => toast().webContents.executeJavaScript(script);
  await view(`
    window.card = title => [...document.querySelectorAll(".card:not(.out)")].find(c => c.querySelector(".title").textContent === title);
    window.picture = title => {
      const img = card(title)?.querySelector(".avatar");
      if (!img) return "";
      if (!img.naturalWidth) return img.textContent;
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(1, 1, 1, 1).data.join(",");
    }; true`);
  const loaded = name => until(() => view(`picture("${name}") === "0,255,0,255"`), name);
  await loaded("Test SVG");
  await run(`
    first.close();
    const url = URL.createObjectURL(new Blob([${JSON.stringify(svg("lime"))}], { type: "image/svg+xml" }));
    window.call = new Notification("Test Call", { body: "is calling", icon: url });
    URL.revokeObjectURL(url);
    true`);
  await loaded("Test Call");
  assert(await view('!!card("Test Call").querySelector(".shade")'));
  await run('call.close(); window.slow = new Notification("Slow Image", {icon:"/slow"}); true');
  await until(async () => pending.has("/slow") && await view('picture("Slow Image") === "SI"'), "card before photo");
  await view('card("Slow Image").querySelector("input").value = "Draft"');
  pending.get("/slow")();
  await loaded("Slow Image");
  assert.equal(await view('card("Slow Image").querySelector("input").value'), "Draft");
  await run(`
    slow.close();
    window.old = new Notification("Old Image", { tag:"chat", icon:"/slow2" });
    true`);
  await until(async () => pending.has("/slow2") && await view('!!card("Old Image")'), "first card");
  await run(`window.next = new Notification("New Image", { tag:"chat", icon:"${red}" }); true`);
  await until(() => view('picture("New Image") === "255,0,0,255"'), "replacement card");
  pending.get("/slow2")();
  await sleep(220);
  assert(await view('!card("Old Image") && picture("New Image") === "255,0,0,255"'));
  await run(`
    next.close();
    window.publicPhoto = new Notification("Public Photo", { icon:"https://res.cdn.office.net/public" });
    true`);
  await loaded("Public Photo");
  const length = await run(`
    publicPhoto.close();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    window.blank = new Notification("Transparent Image", {icon:canvas.toDataURL()});
    const ctx = canvas.getContext("2d"), pixels = ctx.createImageData(512, 512);
    for (let i = 0; i < pixels.data.length; i += 65536)
      crypto.getRandomValues(pixels.data.subarray(i, i + 65536));
    ctx.putImageData(pixels, 0, 0);
    const large = canvas.toDataURL();
    window.largePhoto = new Notification("Large Image", {icon:large});
    large.length`);
  assert(length > 700000);
  await until(() => view('card("Large Image")?.querySelector(".avatar")?.naturalWidth === 144'), "resized PNG");
  assert.equal(await view('picture("Transparent Image")'), "TI");
  await run(`
    largePhoto.close();
    blank.close();
    window.broken = new Notification("Bad Image", {icon:"data:image/png;base64,AAAA"});
    window.other = new Notification("Other Test", {body:"Hello"});
    photo(banner("Other Test"));
    window.slot = banner("Late Photo");
    true`);
  await until(() => view('picture("Late Photo") === "LP"'), "in-app card without photo");
  assert.equal(await view('picture("Bad Image")'), "BI");
  await loaded("Other Test");
  await run("photo(slot)");
  await loaded("Late Photo");
  assert.equal(await view('document.querySelectorAll(".card:not(.out)").length'), 3);
  assert(!toast().isVisible());
  console.log("OK – notification images, drafts, replacements, placeholders, duplicate banners and late photos");
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
