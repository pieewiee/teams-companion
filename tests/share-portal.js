// Run via isolated.sh only. The real chain: desktop portal, bin/teams-share-portal,
// KWin and Electron. No KDE portal runs here, so a request that needs its dialog fails.
process.on("uncaughtException", e => { console.error(e); process.exit(1); });
const { app, BrowserWindow, protocol } = require("electron");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const home = process.env.HOME;
assert.equal(process.env.WAYLAND_DISPLAY, "teams-paste-test");
assert.equal(process.env.XDG_RUNTIME_DIR, home + "/run");
app.setName("teams-app");
const profile = fs.mkdtempSync(home + "/portal-");
for (const key of ["userData", "sessionData", "appData", "home"]) app.setPath(key, profile);
app.commandLine.appendSwitch("disable-background-networking");
const sleep = n => new Promise(resolve => setTimeout(resolve, n));
async function until(check, label) {
  for (let i = 0; i < 160; i++) {
    const value = await check();
    if (value) return value;
    await sleep(30);
  }
  throw Error("Timeout: " + label);
}
app.whenReady().then(() => protocol.handle("https", () =>
  new Response("<!doctype html><title>Call</title>", { headers: { "Content-Type": "text/html" } })));
require("../app/main.js");

// Average colour in the centre of an image or video, as "red", "blue" or "other".
const COLOR = `(source, w, h) => {
  const c = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }), x = c.getContext("2d");
  x.drawImage(source, w * .4, h * .4, w * .2, h * .2, 0, 0, 1, 1);
  const [r, g, b] = x.getImageData(0, 0, 1, 1).data;
  return r > 180 && g < 70 && b < 70 ? "red" : b > 180 && r < 70 && g < 70 ? "blue" : "other " + [r, g, b];
}`;
app.whenReady().then(async () => {
  const main = BrowserWindow.getAllWindows()[0];
  const call = code => main.webContents.executeJavaScript(code, true);
  await until(() => call("!!window.__tcVer"), "preload");
  async function open(color) {
    const w = new BrowserWindow({ width: 500, height: 320, title: "Same", backgroundColor: color });
    await w.loadURL("data:text/html,<title>Same</title><body bgcolor=" + color + ">");
    await until(() => w.isFocused(), "test window");
    await w.webContents.executeJavaScript("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))");
    await sleep(400);
    return w;
  }
  // Helper windows without a title, such as shadow strips, are never offered.
  const strip = new BrowserWindow({ width: 300, height: 200, title: " " });
  await strip.loadURL("data:text/html,<title> </title>");
  strip.setTitle(" ");
  const red = await open("red"), blue = await open("blue");
  blue.minimize();
  await until(() => blue.isMinimized(), "minimize");
  await sleep(300);

  async function choose(match, before = () => {}) {
    await call("window.pending = navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })" +
      ".then(s => { window.share = s; return 'ok'; }, e => 'failed ' + e.name); true");
    const picker = await until(() => BrowserWindow.getAllWindows().find(w =>
      w.webContents.getURL().endsWith("/sharepicker.html") && w.isVisible()), "picker");
    const run = code => picker.webContents.executeJavaScript(code, true);
    const items = await until(() => run(`Promise.all([...document.querySelectorAll(".item")].map(async b => {
      let img;
      for (let i = 0; i < 50 && !(img = b.querySelector("canvas")); i++) await new Promise(done => setTimeout(done, 20));
      if (!img) return [b.title, "no preview"];
      return [b.title, (${COLOR})(img, img.width, img.height)];
    })).then(all => all.length && all)`), "sources");
    assert(items.every(([title]) => title.trim()), JSON.stringify(items));
    const index = items.findIndex(match);
    assert(index >= 0, JSON.stringify(items));
    await before();
    const start = Date.now();
    run(`document.querySelectorAll(".item")[${index}].click()`).catch(() => {});
    const result = await call("pending");
    return { result, ms: Date.now() - start };
  }
  // A static window sends a single frame, so poll the video instead of waiting for the next one.
  const streamed = () => call(`(async () => {
    const v = Object.assign(document.createElement("video"), { srcObject: share, muted: true });
    v.play().catch(() => {});
    for (let i = 0; i < 100 && v.readyState < 2; i++) await new Promise(done => setTimeout(done, 30));
    return v.readyState < 2 ? ["no frame", v.videoWidth, v.videoHeight] : [(${COLOR})(v, v.videoWidth, v.videoHeight), v.videoWidth, v.videoHeight];
  })()`);
  async function stop() {
    await call("share.getTracks().forEach(t => t.stop())");
    await until(() => !BrowserWindow.getAllWindows().some(w => w.getTitle().startsWith("Teams-Freigabe") && w.isVisible()), "share ended");
    await until(() => !execFileSync("pw-dump", { encoding: "utf8", maxBuffer: 64 << 20 }).includes("kwin-screencast-"), "recording ended");
  }

  // Same program and title, and the title changes while the picker is open.
  const first = await choose(([title, color]) => title === "Same" && color === "red", async () => {
    red.setTitle("Renamed"); blue.setTitle("Same as before");
    await sleep(100);
  });
  assert.equal(first.result, "ok");
  assert.equal((await streamed())[0], "red");
  await stop();
  red.setTitle("Same");

  const hidden = await choose(([, color]) => color === "blue");
  assert.equal(hidden.result, "ok");
  assert.equal((await streamed())[0], "blue", "minimized window");
  await stop();

  // The shared window closes: the track ends without help from Teams.
  assert.equal((await choose(([, color]) => color === "red")).result, "ok");
  red.destroy();
  await until(() => call("share.getVideoTracks()[0].readyState === 'ended'"), "end with the window");
  await stop();

  const screen = await choose(([title]) => title === "Bildschirm 1");
  assert.equal(screen.result, "ok");
  assert.deepEqual((await streamed()).slice(1), [1366, 768]);
  await stop();

  // The chosen window is gone: hand over to the system picker, never share another one
  // and never the previous choice, the screen.
  const gone = await choose(([, color]) => color === "blue", () => { blue.destroy(); return sleep(200); });
  assert.match(gone.result, /^failed/);
  console.log("OK – portal, identical and changing titles, minimized window, screen, closed windows; click to stream",
    [first, hidden, screen].map(x => x.ms).join("/"), "ms");
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
