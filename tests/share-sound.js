// Ausführen mit ~/.local/share/teams-app/electron/electron tests/share-sound.js
// Lokale Seite, synthetische Audio-/Videospuren, kein Mikrofon, kein Netzwerk.
const { app, BrowserWindow, protocol } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const profile = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "teams-sound-test-"));
app.setPath("userData", profile);
app.setPath("sessionData", profile);
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("mute-audio");
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

app.whenReady().then(async () => {
  protocol.handle("https", () => new Response(`<!doctype html><html lang="de">
    <input type="checkbox" data-tid="system-audio-checkbox">
    <button id="share-system-audio-button">Sound<span>Off</span></button>`,
    { headers: { "Content-Type": "text/html" } }));
  const w = new BrowserWindow({ show: false });
  await w.loadURL("https://teams.cloud.microsoft/");
  const run = script => w.webContents.executeJavaScript(script, true);
  await run(`
    window.drivers = 0;
    document.body.onclick = () => window.drivers++;
    const audio = new AudioContext();
    const makeTrack = () => audio.createMediaStreamDestination().stream.getAudioTracks()[0];
    const mic = makeTrack();
    mic.enabled = false;
    const box = document.querySelector("input"), btn = document.querySelector("button");
    window.calls = [];
    MediaDevices.prototype.getDisplayMedia = async function(opts) {
      if (opts.audio && opts.audio.autoGainControl !== false) throw new Error("Systempegel ungeschützt");
      if (window.fail) throw new Error("Audioquelle getrennt");
      if (opts.audio && window.__tcSound.prepare && !window.__tcSound.prepare("test-" + calls.length, window.optIn))
        throw new Error("Keine wartende Audioanforderung");
      const canvas = document.createElement('canvas');
      const stream = canvas.captureStream();
      canvas.getContext("2d").fillRect(0, 0, 100, 100);
      if (opts.audio && window.include) stream.addTrack(makeTrack());
      calls.push({video:stream.getVideoTracks()[0], audio:stream.getAudioTracks()[0]});
      if (window.defer) await new Promise(resolve => window.finish = resolve);
      return stream;
    };
    true
  `);
  await run(read("app/sound.js") + read("extension/hook.js"));
  await run(`
    const capture = () => navigator.mediaDevices.getDisplayMedia({video:true, audio:{autoGainControl:true}});
    window.include = true;
    capture().then(stream => { window.share = stream; window.originalVideo = stream.getVideoTracks()[0]; window.copy = share.clone(); })
  `);
  // Nur die stumme Ausgabe darf an Teams und seine Kopien gelangen.
  assert.equal(await run('share.getAudioTracks().length === 1 && share.getAudioTracks()[0] !== calls[0].audio'), true);
  assert.equal(await run('calls[0].audio.enabled'), false);
  await run('btn.click(); window.__tcSound.toggle()');
  await run('window.__tcSound.toggle("falsch")');
  assert.equal(await run('calls.length'), 1);
  const check = async on => {
    assert.equal(await run('btn.getAttribute("aria-pressed")'), String(on));
    assert.equal(await run('btn.querySelector("span").textContent'), on ? "On" : "Off");
    assert.equal(await run('originalVideo === share.getVideoTracks()[0] && originalVideo.readyState === "live" && calls[0].video.readyState === "live"'), true);
    assert.deepEqual(await run('[share, copy].map(s => s.getAudioTracks()[0].readyState).concat(mic.enabled, drivers)'),
      ["live", "live", false, 0]);
  };
  await check(false);
  await run('window.__tcSound.toggle("test-0")');
  await check(true);
  assert.equal(await run("calls[0].audio.enabled"), true);
  await run('window.__tcSound.toggle("test-0")');
  await check(false);
  assert.deepEqual(await run('[calls.length, calls[0].audio.readyState, calls[0].audio.enabled]'), [1, "live", false]);
  // Erst bei Verlust der Quelle ist eine neue Audioanforderung nötig.
  await run('calls[0].audio.stop(); calls[0].audio.dispatchEvent(new Event("ended")); window.fail = true; window.__tcSound.toggle("test-0")');
  await check(false);
  await run('window.fail = false; window.__tcSound.toggle("test-0")');
  await check(true);
  assert.deepEqual(await run('[calls[1].video.readyState,calls[1].audio.readyState]'), ["ended","live"]);
  await run('window.__tcSound.toggle("test-0")');
  await check(false);
  assert.equal(await run('calls[1].audio.enabled'), false);
  // Ende einer Freigabe während die Quelle noch geöffnet wird.
  await run('calls[1].audio.stop(); window.defer = true; window.pending = window.__tcSound.toggle("test-0"); true');
  await run('share.getVideoTracks()[0].stop(); copy.getVideoTracks()[0].stop(); finish(); pending');
  assert.equal(await run('calls[2].audio.readyState === "ended" && calls[2].video.readyState === "ended"'), true);
  assert.equal(await run('[share, copy].every(s => s.getAudioTracks()[0].readyState === "ended")'), true);
  // Auch eine bereits mit Ton gestartete Freigabe lässt sich aus- und einschalten.
  await run('window.optIn = true; window.defer = false; capture().then(s => { window.second = s; })');
  assert.equal(await run('btn.getAttribute("aria-pressed")'), "true");
  await run('window.__tcSound.toggle("test-3")');
  assert.equal(await run('calls[3].audio.enabled'), false);
  await run('window.__tcSound.toggle("test-3")');
  assert.equal(await run('calls[3].audio.enabled'), true);
  await run('second.getVideoTracks()[0].stop()');
  assert.equal(await run('calls[3].audio.readyState'), "ended");
  await run('window.optIn = false; capture().then(s => { window.third = s; window.track = s.getVideoTracks()[0]; })');
  await run('window.__tcSound.toggle("test-3")');
  assert.equal(await run('calls[4].audio.enabled'), false);
  assert.equal(await run('window.__tcSound.application(42)'), true);
  assert.equal(await run('btn.title'), "Anwendungston ausschalten");
  assert.equal(await run('window.fail = true; window.__tcPresentation.switchSource()'), false);
  assert.equal(await run('calls[4].video.readyState'), "live");
  assert.equal(await run('window.fail = false; window.__tcPresentation.switchSource().then(Boolean)'), true);
  assert.deepEqual(await run('[track === third.getVideoTracks()[0], calls[4].video.readyState, calls[5].video.readyState]'),
    [true, "ended", "live"]);
  assert.equal(await run('window.__tcPresentation.preview().startsWith("data:image/jpeg;base64,")'), true);
  assert.equal(await run('btn.title'), "Anwendungston ausschalten");
  await run('window.__tcSound.toggle("test-4")');
  assert.equal(await run('btn.title'), "Anwendungston einschalten");
  assert.equal(await run('calls[4].audio.enabled'), false);
  await run('track.stop()');
  assert.deepEqual(await run('[calls[5].video.readyState, calls[4].audio.readyState]'), ["ended", "ended"]);
  assert.equal(await run('!!window.__tcPresentation'), false);
  // Auch ohne funktionierendes Web Audio darf niemals Roh-Ton durchrutschen.
  await run('window.AudioContext = class { constructor() { throw Error("Keine Audioausgabe"); } }; capture().then(s => { window.last = s; })');
  assert.deepEqual(await run('[last.getAudioTracks().length, calls[6].audio.readyState, last.getVideoTracks()[0].readyState]'), [0, "ended", "live"]);
  await run('last.getVideoTracks()[0].stop()');
  console.log("OK – Freigabeton, Kopien, Mikrofon, Treiberdialog und Freigabe ohne Ton");
  w.destroy();
}).catch(e => { console.error(e); process.exitCode = 1; }).finally(() => {
  fs.rmSync(profile, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
