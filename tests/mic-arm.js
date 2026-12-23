// Real pactl subscribe -> main process -> isolated preload -> simulated Teams
// controls. Both the audio server and the desktop must be the test instances.
const { app, BrowserWindow, protocol } = require("electron");
const { execFileSync, spawn } = require("node:child_process");
const assert = require("node:assert/strict");
const fs = require("node:fs");
assert.equal(process.env.WAYLAND_DISPLAY, "teams-paste-test");
assert.equal(process.env.PULSE_SERVER, "unix:" + process.env.HOME + "/run/pulse/native");
const profile = fs.mkdtempSync(process.env.HOME + "/arm-test-");
for (const key of ["userData", "sessionData", "appData", "home"]) app.setPath(key, profile);
const pulse = (...args) => execFileSync("pactl", args).toString().trim();
const headset = "bluez_input.Mock";
const mic = name => pulse("load-module", "module-remap-source", "master=Base.monitor", "source_name=" + name);
const modules = [mic(headset), mic("OtherMic")];
const record = device => spawn("parec", ["--client-name=teams-app", "--device=" + device], { stdio: "ignore" });
const recorders = [record(headset), record("Base.monitor")];
const volume = (v, name = headset) => pulse("set-source-volume", name, v + "%");
const mute = value => pulse("set-source-mute", headset, String(value));
volume(67);
const sleep = n => new Promise(resolve => setTimeout(resolve, n));
async function until(check, label) {
  for (let n = 0; n < 100; n++) {
    if (await check()) return;
    await sleep(30);
  }
  throw new Error(label);
}
app.on("quit", () => {
  for (const r of recorders) r.kill();
  for (const id of modules) pulse("unload-module", id);
});
const fixture = `<!doctype html><meta charset="utf-8"><title>Chat</title>
<button id="microphone-button" aria-label="Mute mic (Ctrl+Shift+M)">Mic</button>
<button id="join" data-tid="calling-prejoin-join-button">Join</button>
<script>
  window.mic = document.getElementById("microphone-button");
  window.clicks = 0;
  window.delay = 0;
  window.muted = false;
  window.german = false;
  function setMute(next) {
    muted = next;
    mic.ariaLabel = german ? (muted ? "Stummschaltung aufheben" : "Mikrofon stummschalten") :
      (muted ? "Unmute mic" : "Mute mic") + " (Ctrl+Shift+M)";
  }
  mic.onclick = () => {
    clicks++;
    if (delay) mic.disabled = true;
    setTimeout(() => { setMute(!muted); mic.disabled = false; }, delay);
  };
  join.onclick = () => {
    join.remove();
    const leave = document.createElement('button');
    leave.id = 'hangup-main-btn';
    leave.onclick = () => leave.remove();
    document.body.append(leave);
  };
</script>`;
app.whenReady().then(() => protocol.handle("https", () =>
  new Response(fixture, { headers: { "Content-Type": "text/html" } })));
require("../app/main.js");
app.whenReady().then(async () => {
  const wins = () => BrowserWindow.getAllWindows();
  const run = (w, script) => w.webContents.executeJavaScript(script);
  let main;
  const page = script => run(main, script);
  await until(() => (main = wins().at(-1)) && page("!!window.mic && !!window.__tcVer && !window.__tcSecondary"), "main");
  const expect = async (count, state, label) => {
    await until(async () => await page("clicks") === count && await page("muted") === state, label);
  };
  const unchanged = async count => {
    await sleep(260);
    assert.equal(await page("clicks"), count);
  };
  volume(0);
  await unchanged(0); // pre-join must never change
  await page("join.click()");
  await expect(1, true, "raised arm when joining");
  assert.equal(JSON.parse(pulse("-f", "json", "list", "sources")).find(s => s.name === headset).mute, false);
  volume(0);
  await unchanged(1);
  volume(67);
  await expect(2, false, "lowered arm");
  volume(1);
  volume(0, "OtherMic");
  await unchanged(2);
  await page("german = true; setMute(true)");
  volume(0);
  await unchanged(2);
  volume(67);
  await unchanged(2);
  assert.equal(await page("muted"), true, "manual Teams mute survives an arm cycle");
  await page("setMute(false)");
  mute(1);
  await expect(3, true, "explicit headset mute");
  mute(0);
  await expect(4, false, "explicit headset unmute");
  volume(0);
  await expect(5, true, "mic before user takes over");
  await page("mic.click()");
  await expect(6, false, "manual unmute");
  await page("mic.click()");
  await expect(7, true, "manual mute");
  volume(67);
  await unchanged(7);
  await page("setMute(false); delay = 300");
  volume(0);
  await until(async () => await page("clicks") === 8, "delayed mute requested");
  volume(67);
  await expect(9, false, "rapid arm return after delayed confirmation");
  await page("delay = 0; mic.disabled = true");
  volume(0);
  await unchanged(9);
  volume(67);
  await unchanged(9);
  await page("mic.disabled = false; mic.ariaLabel = 'Unknown'");
  volume(0);
  await unchanged(9);
  volume(67);
  await unchanged(9);
  await page("setMute(false)");
  volume(0);
  await expect(10, true, "before switching microphone");
  const stream = JSON.parse(pulse("-f", "json", "list", "source-outputs")).find(s =>
    s.properties["application.name"] === "teams-app" && s.source ===
    JSON.parse(pulse("-f", "json", "list", "sources")).find(d => d.name === headset).index);
  // PipeWire moves the stream after pactl has returned and sometimes drops the
  // request, so repeat it like app/audio.js does.
  const move = async name => {
    const target = JSON.parse(pulse("-f", "json", "list", "sources")).find(d => d.name === name).index;
    let tries = 0;
    await until(() => {
      if (tries++ % 15 === 0) pulse("move-source-output", String(stream.index), name);
      return JSON.parse(pulse("-f", "json", "list", "source-outputs")).find(s => s.index === stream.index)?.source === target;
    }, "stream moved to " + name);
  };
  await move("OtherMic");
  await unchanged(10);
  volume(67);
  await unchanged(10);
  await move(headset);
  await unchanged(10);
  assert.equal(await page("muted"), true, "changing input drops unmute permission");
  await page('setMute(false); document.getElementById("hangup-main-btn").click(); mic.remove()');
  volume(0);
  await unchanged(10);
  volume(67);
  await unchanged(10);
  assert.equal(await page("muted"), false);
  await until(() => page("document.title === 'Chat'"), "call ended");
  console.log("OK – headset gain and mute, call gating, manual override, delayed Teams, device switch and hangup");

  const dedicated = async suffix => {
    const url = "https://teams.cloud.microsoft/meet/" + suffix;
    app.emit("second-instance", {}, ["teams", url.replace("https:", "msteams:")]);
    let win;
    await until(() => (win = wins().find(w => w.webContents.getURL() === url)) && run(win, "!!window.mic"), "meeting");
    await run(win, "join.click()");
    await until(() => run(win, 'document.title.startsWith("Anruf")'), "dedicated call");
    return win;
  };
  const call = await dedicated("1234");
  volume(0);
  await until(() => run(call, "muted && clicks === 1"), "dedicated mic");
  const other = await dedicated("5678");
  volume(67);
  await sleep(350);
  assert.equal(await run(call, "muted && clicks === 1"), true, "no unmute across simultaneous calls");
  assert.equal(await run(other, "clicks"), 0);
  other.close();
  await until(() => other.isDestroyed(), "close second call");
  await run(call, "setMute(false); delay = 450");
  volume(0);
  await until(() => run(call, "clicks === 2"), "first raise");
  volume(67);
  await sleep(140);
  volume(0);
  await sleep(500);
  assert.equal(await run(call, "muted && clicks === 2"), true, "last arm position wins during a delayed update");
  volume(67);
  await until(() => run(call, "!muted && clicks === 3"), "unmute after final arm motion");
  await unchanged(10);
  console.log("OK – dedicated window, ambiguous calls and rapid arm changes");
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
