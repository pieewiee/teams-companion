// Run via isolated.sh only. Real Wayland stacking, Electron capture and PipeWire
// audio. Two local pages stand in for the browser and the window covering it.
const { app, BrowserWindow, desktopCapturer, Menu, protocol, session } = require("electron");
const child = require("node:child_process");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const home = process.env.HOME;
assert.equal(process.env.WAYLAND_DISPLAY, "teams-paste-test");
assert.equal(process.env.XDG_RUNTIME_DIR, home + "/run");
assert.equal(process.env.PULSE_SERVER, "unix:" + home + "/run/pulse/native");
app.setName("teams-app");
const profile = fs.mkdtempSync(home + "/share-");
for (const key of ["userData", "sessionData", "appData", "home"]) app.setPath(key, profile);
app.commandLine.appendSwitch("disable-background-networking");
const sleep = n => new Promise(resolve => setTimeout(resolve, n));
async function until(check, label) {
  for (let i = 0; i < 260; i++) {
    const value = await check();
    if (value) return value;
    await sleep(30);
  }
  throw Error("Timeout: " + label);
}
const run = w => str => w.webContents.executeJavaScript(str, true).catch(e => { throw Error(e.message + "\n" + str.slice(0, 300)); });
const find = test => BrowserWindow.getAllWindows().find(test);
async function click(w, selector) {
  const pos = await run(w)('(() => {const r=document.querySelector(' + JSON.stringify(selector) +
    ').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()');
  for (const type of ["mouseDown", "mouseUp"])
    w.webContents.sendInputEvent({ type, ...pos, button: "left", clickCount: 1 });
}

// Copy this function to the private KWin script engine. Read the resulting
// stack bottom to top, including the actual click target on the red left edge.
function observe() {
  workspace.windowAdded.connect(function (w) {
    if (w.caption === "Shared") {
      w.frameGeometry = { x: 90, y: 120, width: 700, height: 402 };
      console.warn("Share-ID", String(w.internalId));
    }
    if (w.caption !== "Cover") return;
    w.frameGeometry = { x: 480, y: 240, width: 550, height: 360 };
    w.captionChanged.connect(function () {
      const stack = workspace.stackingOrder.filter(c => !c.deleted).map(c => {
        const name = c.caption.split(" "), g = c.frameGeometry;
        return [name[0] === "Teams-Freigaberahmen" ? name[2] : name[0],
          g.x, g.y, g.width, g.height, c.keepAbove, c.excludeFromCapture, c.minimized];
      });
      const hit = workspace.windowAt({ x: 92, y: 201 }, 1)[0];
      console.warn("Share-stack", JSON.stringify({ stack, hit: hit && hit.caption }));
    });
  });
}
fs.writeFileSync(home + "/probe.js", "(" + observe.toString() + ")()");
const kwin = (...args) => child.execFileSync("qdbus-qt6", ["org.kde.KWin", "/Scripting", ...args]);
kwin("org.kde.kwin.Scripting.loadScript", home + "/probe.js", "share-test");
kwin("org.kde.kwin.Scripting.start");
const log = () => fs.readFileSync(home + "/kw.log", "utf8");
let sample, sampleId, plasma, slow = 0, requests = 0, broken = "", hold = 0;
const selected = [];
// Only replace the portal's source list and source lookup. Use Electron's
// real display media request handler, picker, popup, preload and loopback.
const exec = child.execFile;
child.execFile = function (cmd, args, opts, cb) {
  if (cmd === "pw-dump" && plasma) return setImmediate(() => opts(null, JSON.stringify(plasma)));   // (cmd, options, callback)
  if (cmd !== "busctl" || args[4] !== "org.freedesktop.impl.portal.desktop.teamsapp") return exec.apply(this, arguments);
  const svc = { Active: true, Sources: JSON.stringify({ screens: [{ id: "s", name: "Virtual-0" }],
    windows: [{ id: sampleId, title: "Shared" }] }) };
  if (args[7] === "Select") selected.push(args[9]);
  if (args[7] === broken) return setImmediate(() => cb(Error("mock")));
  setTimeout(() => cb(null, JSON.stringify({ data: [svc[args[7]]] })), args[7] === "Sources" ? slow : 0);
};
// promisify(execFile) in audio.js relies on this and only ever calls pactl.
const { custom } = require("node:util").promisify;
let pulseDown = false;
child.execFile[custom] = (...args) => pulseDown ? Promise.reject(Error("pactl")) : exec[custom](...args);
desktopCapturer.getSources = async () => {
  // The system picker must never inherit an earlier choice.
  if (broken) assert.equal(selected.at(-1), "", broken);
  if (hold) {
    await sleep(hold);
    assert.equal(selected.at(-1), sampleId, "selection cleared by the previous share");
  }
  return [sample.webContents.mainFrame];
};
app.whenReady().then(() => {
  protocol.handle("https", () => new Response("<!doctype html><title>Call</title>", { headers: { "Content-Type": "text/html" } }));
  const ses = session.defaultSession, set = ses.setDisplayMediaRequestHandler.bind(ses);
  ses.setDisplayMediaRequestHandler = fn => set((req, cb) => { requests++; return fn(req, cb); });
});
require("../app/main.js");

function playTone() {
  const tone = child.spawn("pacat", ["--playback", "--device=Base", "--channels=2", "--format=s16le",
    "--rate=48000", "--client-name=Example", "--latency-msec=80"]);
  const buf = Buffer.alloc(4800 * 4);
  for (let i = 0; i < 4800; i++) for (let ch = 0; ch < 2; ch++)
    buf.writeInt16LE(Math.round(10000 * Math.sin(i * 2 * Math.PI * 440 / 48000)), 4 * i + 2 * ch);
  function feed() {
    if (!tone.stdin.write(buf)) tone.stdin.once("drain", feed);
    else setImmediate(feed);
  }
  tone.stdin.on("error", () => {});
  feed();
  return tone;
}
app.whenReady().then(async () => {
  const main = BrowserWindow.getAllWindows()[0], call = run(main);
  await until(() => call("!!window.__tcVer"), "Companion preload");
  const tone = playTone();
  async function example(title) {
    const w = new BrowserWindow({ title, width: 560, height: 380 });
    await w.loadURL("data:text/html,<title>" + title + "</title><body>Local example</body>");
    return w;
  }
  sample = await example("Shared");
  sampleId = await until(() => log().match(/Share-ID (\S+)/)?.[1], "KWin ID");
  const cover = await example("Cover");
  await call('window.open("about:blank?frame=false&alwaysOnTop=true","");true');
  const panel = await until(() => find(w => w.webContents.getURL().startsWith("about:blank?")), "Teams popup");
  const bar = run(panel);
  const html = '<div data-testid="presenter-toolbar-renderer-expanded-inner" style="display:flex"><div data-tid="ubar-toolbar-wrapper">' +
    '<button id="share-system-audio-button" disabled>Sound <span>Off</span></button></div></div>';
  // Like Teams: document.write() wipes every listener the preload and earlier injections have set on the window.
  const fill = w => run(w)("document.write(" + JSON.stringify('<!doctype html><html lang="en"><body style="margin:0">' + html) +
    ");document.close();window.restarts=0;document.onclick=()=>window.restarts++;true");
  await fill(panel);
  async function pick(selector) {
    const picker = await until(() => find(w => w.webContents.getURL().endsWith("/sharepicker.html") && w.isVisible()), "picker");
    await until(() => run(picker)('!!document.querySelector(".item")'), "sources");
    assert.notEqual(await run(picker)('document.querySelector("#sound")?.checked'), true);
    await click(picker, selector);
  }
  async function start() {
    await call("window.pending=navigator.mediaDevices.getDisplayMedia({video:true,audio:false});true");
    await pick(".grid:last-child .item");
    await call("pending.then(s=>{window.share=s;window.copy=s.clone();window.video=s.getVideoTracks()[0]})");
  }
  await start();
  await until(() => panel.isVisible() && bar('!!document.querySelector("[data-tc-sound-toggle]:enabled")'), "sound control");
  assert.equal(await bar('document.querySelector("#share-system-audio-button").getClientRects().length'), 0);
  // Collapsed, Teams sets a fixed width; the window follows the content instead.
  const collapsed = `document.body.innerHTML='<div data-testid="presenter-toolbar-renderer-minimized" style="display:flex;width:600px">' +
    '<button data-tid="presenter-toolbar-entry-point" style="flex:1 0 200px">Sharing</button></div>';true`;
  await bar(collapsed);
  await until(() => panel.getContentBounds().height === 50, "collapsed toolbar");
  assert(panel.getContentBounds().width < 400, JSON.stringify(panel.getContentBounds()));
  await bar("document.body.innerHTML=" + JSON.stringify(html) + ";true");
  await until(() => panel.getContentBounds().height === 68, "expanded toolbar");
  // Expanded as well: no invisible strip that would push the toolbar off centre and swallow clicks.
  const settled = () => until(async () => { const [left, right] = await edges(); return left + right === 20; }, "toolbar fills its window");
  const edges = () => bar(`(()=>{const r=document.querySelector("[data-tc-panel]").getBoundingClientRect();return[r.left,innerWidth-r.right].map(Math.round)})()`);
  await settled();
  assert.deepEqual(await bar('[...document.querySelectorAll("[data-tc-tools] button")].map(b => b.innerText.trim())'), ["Sound", ""]);
  await call("const ctx=new AudioContext(), meter=ctx.createAnalyser(); ctx.createMediaStreamSource(copy).connect(meter);" +
    "const peak=()=>{const b=new Float32Array(2048);meter.getFloatTimeDomainData(b);return Math.max(...b)};ctx.resume()");
  await bar('document.querySelector("[data-tc-sound-toggle]").click()');
  await call("window.__tcSound.toggle()");
  await sleep(300);
  assert.equal(await call("peak()"), 0);
  let n = 0;
  async function stackCheck(front, { minimized = false, screen = false } = {}) {
    front.focus();
    await until(() => front.isFocused(), "foreground");
    await sleep(150);
    const label = "Test" + ++n;
    cover.setTitle(label);
    const result = await until(() => {
      const row = log().split("\n").find(s => s.includes("Share-stack ") && s.includes('"' + label + '"'));
      return row && JSON.parse(row.split("Share-stack ")[1]);
    }, "stack snapshot");
    const names = result.stack.map(s => s[0]), source = names.indexOf("Shared"), other = names.indexOf(label);
    assert(source >= 0 && other >= 0);
    if (!minimized) assert.equal(result.hit, "Shared", JSON.stringify(result));
    const [x,y,width,height] = screen || sample.isFullScreen() ? [0,0,1366,768] : [90,120,700,402];
    for (const [side, rect] of Object.entries({
      top: [x,y,width,5], bottom: [x,y+height-5,width,5], left: [x,y,5,height], right: [x+width-5,y,5,height]
    })) {
      const i = names.indexOf(side);
      assert(i > source && (screen ? i > other : front === cover ? i < other : other < source), JSON.stringify(result));
      assert.deepEqual(result.stack[i].slice(1,5).map(Math.round), rect);
      assert.deepEqual(result.stack[i].slice(5), [screen, true, minimized]);
    }
    assert(names.indexOf("Teams-Freigabeleiste") > Math.max(other, source));
  }
  await stackCheck(sample);
  await stackCheck(cover);
  await stackCheck(sample);
  sample.minimize();
  await until(() => sample.isMinimized(), "minimize shared window");
  await stackCheck(cover, { minimized: true });
  sample.restore();
  await stackCheck(sample);
  sample.setFullScreen(true);
  await until(() => sample.isFullScreen() &&
    find(w => /^Teams-Freigaberahmen \S+ top /.test(w.getTitle()))?.getBounds().width === 1366, "fullscreen");
  await stackCheck(sample);
  async function sound(w, selector, on) {
    await click(w, selector);
    await until(async () => await run(w)('document.querySelector("' + selector + '").getAttribute("aria-pressed")') === String(on), "sound state");
    await until(async () => on ? (await call("peak()")) > .05 : (await call("peak()")) === 0, "signal on cloned track");
    assert(await call('video === share.getVideoTracks()[0] && video.readyState === "live"'));
  }
  for (const on of [true, false, true]) await sound(panel, "[data-tc-sound-toggle]", on);
  assert.equal(await bar("restarts"), 0);
  assert.equal(requests, 1, "sound switches requested another capture");
  // Everything else sits in one menu behind the arrow. Record it instead of opening it.
  const menu = async (w, label, whileOpen) => {
    let items;
    const build = Menu.buildFromTemplate;
    Menu.buildFromTemplate = list => { items = list; return { popup: ({ callback }) => { shown = callback; } }; };
    let shown;
    await click(w, "[data-tc-tool]");
    await until(() => shown, "toolbar menu");
    Menu.buildFromTemplate = build;
    const item = items.find(i => i.label === label);
    assert(item, JSON.stringify(items.map(i => i.label)));
    await whileOpen?.();
    item.click();
    shown();                                // the click arrives before or after the menu has closed
    return items;
  };
  const picture = 'document.querySelector("[data-tc-tools] img").checkVisibility()';
  pulseDown = true;                         // the menu must open without the sound server
  await menu(panel, "Show the outgoing picture");
  pulseDown = false;
  await until(() => bar(picture), "preview");
  await settled();
  assert.equal((await menu(panel, "Show the outgoing picture")).find(i => i.type === "checkbox").checked, true);
  await until(async () => !await bar(picture), "preview hidden");
  await settled();
  // Teams collapses the toolbar while the menu is open. Resizing the window then would drag the menu along.
  await menu(panel, "Show the outgoing picture", async () => {
    await bar(collapsed);
    await sleep(500);
    assert.equal(panel.getContentBounds().height, 68, "toolbar resized under its open menu");
  });
  await until(() => panel.getContentBounds().height === 50, "toolbar resized after the menu closed");
  await bar("document.body.innerHTML=" + JSON.stringify(html) + ";true");
  await until(() => panel.getContentBounds().height === 68, "toolbar expanded again");
  await menu(panel, "Show the outgoing picture");
  await until(async () => !await bar(picture), "preview hidden again");
  await settled();
  await bar('document.documentElement.lang = "de"');
  await until(() => bar('document.querySelector("[data-tc-sound-toggle]").innerText.trim() === "Ton"'), "German label");
  await menu(panel, "Fenster oder Bildschirm wechseln …");
  await until(() => find(w => w.webContents.getURL().endsWith("/sharepicker.html") && w.isVisible()), "picker from the menu");
  await call("window.frames = 0; window.probe = copy.getVideoTracks()[0].clone(); window.reader = new MediaStreamTrackProcessor({ track: probe }).readable.getReader();" +
    "(async () => { for (let r; !(r = await reader.read()).done; frames++) r.value.close(); })(); true");
  await sleep(250);
  const held = await call("frames");
  await run(sample)("document.body.append(Object.assign(document.createElement('p'), { textContent: 'changed' }))");
  await sleep(300);
  assert.equal(await call("frames"), held, "the old source stays frozen while choosing the next one");
  await call("reader.cancel(); probe.stop(); true");
  await pick(".grid .item");
  await until(() => panel.isVisible() && panel.getTitle().includes("Virtual-0"), "screen selected");
  await until(() => find(w => w.isVisible() && w.getTitle().startsWith("Teams-Freigaberahmen Virtual-0 ")), "screen frame");
  await stackCheck(sample, { screen: true });
  await stackCheck(cover, { screen: true });
  await until(async () => await call("peak()") > .05, "sound after changing source");
  await sound(panel, "[data-tc-sound-toggle]", false);
  await sound(panel, "[data-tc-sound-toggle]", true);
  assert.equal(requests, 2, "only changing the picture needs a second capture");
  const stop = async () => {
    await call("share.getVideoTracks()[0].stop();copy.getVideoTracks()[0].stop()");
    await until(() => !find(w => w.isVisible() && w.getTitle().startsWith("Teams-Freigabe")), "share ended");
    assert(await call('[copy,share].every(s=>s.getAudioTracks()[0].readyState==="ended")'));
  };
  // The share ends while the list for changing the source is still loading: no picker for nothing.
  slow = 600;
  await menu(panel, "Fenster oder Bildschirm wechseln …");
  await sleep(150);
  await stop();
  await sleep(1000);
  assert(!find(w => w.webContents.getURL().endsWith("/sharepicker.html")), "picker without a share");
  slow = 0;
  panel.destroy();
  // Teams fills its popup late: keep waiting instead of flashing the local bar.
  await call('window.open("about:blank?frame=false&alwaysOnTop=true","");true');
  const late = await until(() => find(w => w.webContents.getURL().startsWith("about:blank?")), "late popup");
  const localBar = () => find(w => w.webContents.getURL().endsWith("/sharebar.html"));
  await start();
  await sleep(1900);
  assert(!localBar() && !late.isVisible(), "local toolbar flashed before the original");
  await fill(late);
  await until(() => late.isVisible(), "late original toolbar");
  assert(!localBar());
  await sleep(300);
  await click(late, "[data-tc-sound-toggle]");
  await until(() => run(late)('document.querySelector("[data-tc-sound-toggle]").getAttribute("aria-pressed") === "true"'), "sound after a late start");
  await run(late)('window.moved = []; const set = Object.getOwnPropertyDescriptor(Document.prototype, "title").set;' +
    'Object.defineProperty(document, "title", { configurable: true, set(v) { moved.push(v); set.call(this, v); } }); true');
  await click(late, "[data-tc-grip]");
  await until(async () => (await run(late)("moved")).join() === "tc-grip-down,tc-grip-up", "toolbar grip");
  await stop();
  // An empty popup must not leave the user without a stop button.
  await run(late)('document.body.innerHTML="";true');
  await start();
  await until(() => localBar()?.isVisible(), "fallback next to an empty popup");
  await stop();
  late.destroy();
  // Teams' own share menu shows the screens and windows themselves. One click shares, without our picker.
  const world = code => main.webContents.executeJavaScriptInIsolatedWorld(999, [{ code }]);
  await world("{const a=Element.prototype.attachShadow;Element.prototype.attachShadow=function(o){return window.shadow=a.call(this,o)}}true");
  const openMenu = (go = true, native = true) => call(`document.body.innerHTML='<div id=menu tabindex=-1 style="width:420px;background:#292929">' +
    '${native ? "<label>Sound <input type=checkbox data-tid=system-audio-checkbox></label>" : ""}<div id=box><button data-tid=share-screen-window-or-tab>Screen</button></div>' +
    '<button id=ppt>PowerPoint</button></div>'; window.clicks=0; menu.focus();
    box.firstChild.onclick=()=>{clicks++; if(${go}) window.pending=navigator.mediaDevices.getDisplayMedia({video:true,audio:false})
      .then(s=>{menu.remove();window.share=s;window.copy=s.clone();window.video=s.getVideoTracks()[0]})};true`);
  const tiles = () => until(() => world("window.shadow?.host.isConnected && shadow.querySelectorAll('.item').length"), "tiles in the menu");
  const choose = async selector => {
    const { x, y } = await world(`(()=>{const r=shadow.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    for (const type of ["mouseDown", "mouseUp"])
      main.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: "left", clickCount: 1 });
  };
  const noPicker = () => assert(!find(w => w.webContents.getURL().endsWith("/sharepicker.html")), "a second picker opened");
  const peakNow = () => call("(()=>{const m=ctx.createAnalyser();ctx.createMediaStreamSource(copy).connect(m);window.peak2=()=>{const b=new Float32Array(2048);" +
    "m.getFloatTimeDomainData(b);return Math.max(...b)}})();true");
  for (const wanted of [false, true, null]) {      // null: Teams redraws its switch as off after the tick
    await openMenu();
    assert.equal(await tiles(), 2);
    assert(await call("!window.find('Shared') && document.activeElement !== document.body"), "titles stay hidden, focus is in the menu");
    assert(await call("!box.checkVisibility() && ppt.checkVisibility() && [...menu.children].every(e => !e.shadowRoot)"));
    if (wanted !== false) await click(main, "[data-tid=system-audio-checkbox]");
    if (wanted !== false) await until(() => call("menu.querySelector('input').checked"), "sound tick");
    if (wanted === null) await call("menu.querySelector('input').checked = false");
    await choose(".grid:last-child .item");
    await until(() => call("!document.getElementById('menu')"), "share from the menu");
    noPicker();
    assert.equal(selected.at(-1), sampleId);
    assert.equal(await call("clicks"), 1);
    await peakNow();
    if (wanted) await until(async () => await call("peak2()") > .05, "sound chosen in the menu");
    else { await sleep(400); assert.equal(await call("peak2()"), 0); }
    await stop();
  }
  // The web version has no sound switch of its own, so ours appears. It starts off every time.
  for (const wanted of [true, false]) {
    await openMenu(true, false);
    await tiles();
    assert.equal(await world("shadow.querySelector('#sound').checked"), false);
    if (wanted) await choose("#sound");
    if (wanted) await until(() => world("shadow.querySelector('#sound').checked"), "own sound switch");
    await choose(".grid:last-child .item");
    await until(() => call("!document.getElementById('menu')"), "share with own switch");
    noPicker();
    await peakNow();
    if (wanted) await until(async () => await call("peak2()") > .05, "sound from the own switch");
    else { await sleep(400); assert.equal(await call("peak2()"), 0); }
    await stop();
  }
  await openMenu(false);
  await tiles();
  assert.equal(await world("shadow.querySelector('#sound')"), null, "two sound switches");
  const expectPicker = async label => {
    await call("navigator.mediaDevices.getDisplayMedia({video:true}).catch(()=>{});true");
    (await until(() => find(w => w.webContents.getURL().endsWith("/sharepicker.html") && w.isVisible()), label)).destroy();
  };
  await expectPicker("a choice counts only once");
  // A choice Teams did not act on must not leak into a later request.
  await openMenu(false);
  await tiles();
  // Push-to-talk (Ctrl+Space) must not share the preselected screen. Plain Space selects it.
  const space = async modifiers => {
    for (const type of ["keyDown", "char", "keyUp"]) main.webContents.sendInputEvent({ type, keyCode: "Space", modifiers });
    await sleep(300);
    return call("clicks");
  };
  assert.equal(await space(["control"]), 0, "push-to-talk shared the screen");
  assert.equal(await space([]), 1, "keyboard selection");
  await openMenu(false);
  await tiles();
  await choose(".grid .item");
  await until(() => call("clicks === 1"), "choice handed to Teams");
  const before = selected.length;
  await openMenu(false);
  await tiles();
  await expectPicker("picker instead of an old choice");
  assert.equal(selected.length, before);
  // Without the service, Teams' own tile stays usable.
  broken = "Sources";
  await openMenu(false);
  await until(() => call("box.checkVisibility() && menu.children.length === 3"), "original tile");
  broken = "";
  await call("menu.remove()");
  // If our own picker fails, the request goes on to the system picker.
  for (broken of ["Active", "Sources", "Select"]) {
    await call("window.pending=navigator.mediaDevices.getDisplayMedia({video:true,audio:false});true");
    if (broken === "Select") await pick(".grid:last-child .item");
    await call("pending.then(s=>{window.share=s;window.copy=s.clone();window.video=s.getVideoTracks()[0]})");
    assert(!find(w => w.webContents.getURL().endsWith("/sharepicker.html")), broken);
    await stop();
  }
  // The system picker does not say what was shared. The toolbar follows once the stream shows it.
  broken = "Active";
  plasma = [];
  await call('window.open("about:blank?frame=false&alwaysOnTop=true","");true');
  const own = await until(() => find(w => w.webContents.getURL().startsWith("about:blank?")), "popup for the system picker");
  await fill(own);
  await call("navigator.mediaDevices.getDisplayMedia({video:true}).then(s=>{window.share=s;window.copy=s.clone();window.video=s.getVideoTracks()[0]})");
  await until(() => own.isVisible(), "toolbar while the target is unknown");
  // Finding the target must not end a drag. The new target applies once the grip is released.
  await run(own)('document.title = "tc-grip-down"');
  await until(() => own.getTitle().endsWith(" moving"), "drag while the target is unknown");
  plasma = [{ id: 1, type: "PipeWire:Interface:Node", info: { props: { "media.name": "kwin-screencast-Virtual-0" } } }];
  await until(() => find(w => w.getTitle().startsWith("Teams-Freigaberahmen Virtual-0 ")), "target found");
  assert(own.getTitle().endsWith(" moving"), "drag ended by the detected target");
  await run(own)('document.title = "tc-grip-up"');
  await until(() => /^Teams-Freigabeleiste Virtual-0 - [1-9]\d*x\d+$/.test(own.getTitle()), "toolbar on the shared screen");
  await call("share.getTracks().concat(copy.getTracks()).forEach(t=>t.stop())");
  await until(() => !own.isVisible(), "share from the system picker ended");
  plasma = null;
  own.destroy();
  broken = "";
  // The delayed clean-up of one share must not clear the selection of the next.
  await start();
  await stop();
  hold = 3100;
  await start();
  hold = 0;
  await stop();
  requests = 2;
  await start();
  const local = await until(() => find(w => w.isVisible() && w.webContents.getURL().endsWith("/sharebar.html")), "local toolbar");
  await until(() => run(local)('!!document.querySelector("#sound:enabled[aria-pressed]")'), "first presenter state");
  await call("ctx.createMediaStreamSource(copy).connect(meter);true");
  assert.equal(await run(local)('document.getElementById("sound").getAttribute("aria-pressed")'), "false");
  assert.equal(await call("peak()"), 0);
  await sound(local, "#sound", true);
  await sound(local, "#sound", false);
  assert.equal(requests, 3);
  await stop();
  await call("ctx.close()");
  tone.kill();
  // Nothing is left to share once the call has ended.
  let inCall = false;
  const print = console.log;
  console.log = (...args) => { inCall ||= /Gespräch begonnen/.test(args.join(" ")); print(...args); };
  await call('const leave = document.createElement("button"); leave.id = "hangup-main-btn"; leave.textContent = "Leave"; document.body.append(leave); true');
  await until(() => inCall, "call");
  await call('window.ended = ""; navigator.mediaDevices.getDisplayMedia({video:true}).catch(e=>{ended=e.name});true');
  const open = () => find(w => w.webContents.getURL().endsWith("/sharepicker.html") && w.isVisible());
  await until(open, "picker during the call");
  await call("leave.remove(); true");
  await until(async () => !open() && await call("ended"), "picker closed with the call");
  console.log("OK – KWin window border, click-through, stacking, popup and local toolbar, picker fallback, loopback and reset");
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
