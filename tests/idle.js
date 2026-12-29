// Presence: real input pauses reach Teams' IdleDetector, even while another window plays a video.
const { app, protocol, session, BrowserWindow, powerMonitor } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const profile = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "teams-idle-"));
for (const key of ["userData", "sessionData", "home"]) app.setPath(key, profile);
app.on("quit", () => fs.rmSync(profile, { recursive: true, force: true }));
process.argv.push("--test");
const page = () => new Response("<body>Test</body>", { headers: { "Content-Type": "text/html" } });
app.whenReady().then(() => protocol.handle("https", page));
const sleep = n => new Promise(resolve => setTimeout(resolve, n));
async function until(check, label) {
  for (let i = 0; i < 160; i++) { if (await check()) return; await sleep(50); }
  throw Error(label);
}
// A real pointer movement through KWin's test input (allowed by isolated.sh only for its own private KWin).
async function moveMouse() {
  const u32 = (...n) => Buffer.from(Uint32Array.from(n).buffer), text = "org_kde_kwin_fake_input\0";
  const sock = net.connect(path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY));
  let globals = Buffer.alloc(0);
  sock.on("data", data => { globals = Buffer.concat([globals, data]); });
  sock.write(u32(1, 12 * 65536 + 1, 2));
  await until(() => globals.includes(text), "test input");
  const name = globals.readUInt32LE(globals.indexOf(text) - 8);
  sock.write(Buffer.concat([u32(2, 48 * 65536, name, text.length), Buffer.from(text), u32(1, 3),
    u32(3, 24 * 65536, 2), Buffer.from("t\0\0\0"), u32(2), Buffer.from("t\0\0\0"),     // authenticate("t", "t")
    u32(3, 16 * 65536 + 1, 20 * 256, 20 * 256)]));                                       // pointer_motion
  await sleep(100);
  sock.destroy();
}
// Same code, shorter times.
const idleModule = require("../app/idle"), { watchIdle } = idleModule, states = [];
idleModule.watchIdle = (ms, changed) => {
  assert.equal(ms, 300000);
  return watchIdle(1000, value => { states.push(value); changed(value); });
};
const every = global.setInterval;
global.setInterval = (fn, ms, ...rest) => every(fn, ms === 20000 ? 200 : ms, ...rest);
require("../app/main.js");

app.whenReady().then(async () => {
  let main;
  await until(() => main = BrowserWindow.getAllWindows().find(w => /^https:\/\/teams\./.test(w.webContents.getURL())), "main window");
  const wc = main.webContents, run = code => wc.executeJavaScript(code, true);
  await until(() => !wc.isLoading(), "page");
  const prefs = 'JSON.parse(localStorage["tmp.react-web-client.local-user-preferences"])';
  assert.equal(await run(prefs + ".web.trackMachineActivity"), true, "machine activity off");
  // A later choice made in Teams survives a reload, and so do the other preferences.
  await run(`localStorage["tmp.react-web-client.local-user-preferences"] = '{"web":{"trackMachineActivity":false},"x":1}'`);
  wc.reload(); await sleep(100); await until(() => !wc.isLoading(), "reload");
  assert.deepEqual(await run(prefs), { web: { trackMachineActivity: false }, x: 1 });

  // A visible window that keeps the screen on, as a video player does.
  session.fromPartition("video").protocol.handle("https", page);
  const video = new BrowserWindow({ width: 300, height: 200, webPreferences: { partition: "video" } });
  await video.loadURL("https://video.invalid/");
  await video.webContents.executeJavaScript('navigator.wakeLock.request("screen").then(l => { window.lock = l; return true; })', true);
  await until(() => states.at(-1) === true, "no input pause reported: " + states);
  // Teams starts its detector late, long after the pause began.
  await run("(async () => { window.d = new IdleDetector(); await d.start({ threshold: 300000 }); })()");
  const state = () => run("d.userState + '/' + d.screenState");
  await until(async () => await state() === "idle/unlocked", "pause did not reach the page");
  await sleep(6000);
  assert.equal(powerMonitor.getSystemIdleTime(), 0, "the wake lock did not hold back Chromium, so this test proves nothing");
  await moveMouse();
  await until(() => states.at(-1) === false, "activity not reported");
  await until(async () => await state() === "active/unlocked", "activity did not reach the page");
  await until(async () => await state() === "idle/unlocked", "second pause did not reach the page");
  console.log("OK - input pauses set the presence despite a wake lock, activity ends them, own Teams setting kept");
  app.exit(0);
}).catch(e => { console.error(e); app.exit(1); });
