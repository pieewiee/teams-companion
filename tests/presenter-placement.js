// Mit Node oder ELECTRON_RUN_AS_NODE=1 ausführen. Simuliert KWin-Signale ohne echten Desktop.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
function signal() {
  const handlers = new Set();
  return { connect: f => handlers.add(f), disconnect: f => handlers.delete(f),
    emit: (...args) => handlers.forEach(f => f(...args)), count: () => handlers.size };
}
const script = fs.readFileSync(path.join(__dirname, "../kwin/contents/code/main.js"), "utf8");
// Wayland can signal activation before KWin has added the notification.
// Simulate either order without the installed focus rule.
for (const activatedFirst of [true, false]) {
  const editor = { resourceClass: "editor" };
  const workspace = { activeWindow: editor, windowAdded: signal(), windowRemoved: signal(), windowActivated: signal(),
    clientArea: () => ({ x: 0, y: 0, width: 1400, height: 900 }) };
  vm.runInNewContext(script, { workspace, KWin: { PlacementArea: 1 } });
  const toast = { resourceClass: "teams-app", caption: "Teams-Benachrichtigung Hinweis",
    captionChanged: signal(), frameGeometryChanged: signal(), frameGeometry: { width: 372, height: 150 } };
  function activate() { workspace.activeWindow = toast; workspace.windowActivated.emit(toast); }
  if (activatedFirst) activate();
  workspace.windowAdded.emit(toast);
  if (!activatedFirst) activate();
  assert.equal(workspace.activeWindow, editor);
  toast.caption = "Teams-Benachrichtigung Antwort";
  toast.captionChanged.emit();
  activate();
  assert.equal(workspace.activeWindow, toast);
}
for (const remote of [true, false]) {
  const screen = { name: remote ? "Virtual-Remote Monitor" : "DP-1", geometry: { x: 0, y: 0, width: 1400, height: 900 } };
  const workspace = { activeScreen: screen, screens: [screen], windowAdded: signal(), windowRemoved: signal(),
    windowActivated: signal(), cursorPosChanged: signal(), cursorPos: { x: 330, y: 25 } };
  vm.runInNewContext(script, { workspace });
  const title = "Teams-Freigabeleiste " + encodeURIComponent(screen.name) + " - 0x0" + (remote ? " rdp" : "");
  const w = { resourceClass: "teams-app", caption: title, captionChanged: signal(), frameGeometryChanged: signal(),
    frameGeometry: { x: 0, y: 0, width: 800, height: 68 } };
  workspace.windowAdded.emit(w);
  assert.equal(w.frameGeometry.x, 300);
  assert.equal(w.excludeFromCapture, !remote);
  w.caption = title + " moving";
  w.captionChanged.emit();
  workspace.cursorPos = { x: 530, y: 425 };
  workspace.cursorPosChanged.emit();
  assert.equal(w.frameGeometry.x, 500);
  assert.equal(w.frameGeometry.y, remote ? 8 : 408);
  w.caption = title;
  w.captionChanged.emit();
  assert.equal(workspace.cursorPosChanged.count(), 0);
  w.frameGeometry.width = 320;
  w.frameGeometryChanged.emit();
  assert.equal(w.frameGeometry.x, 740);
  w.caption = title + " moving";
  w.captionChanged.emit();
  workspace.cursorPos = { x: -1800, y: -900 };
  workspace.cursorPosChanged.emit();
  assert.equal(w.frameGeometry.x, 0);
  const win = { internalId: "test", output: screen, frameGeometryChanged: signal(),
    frameGeometry: { x: 10, y: 80, width: 900, height: 500 } };
  workspace.windowList = () => [win];
  const handlers = w.captionChanged.count();
  for (let i = 0; i < 3; i++) {
    w.caption = "Teams-Freigabeleiste win%3Atest - 0x0" + (remote ? " rdp" : "");
    w.captionChanged.emit();
    assert.equal(workspace.cursorPosChanged.count(), 0);
    assert.equal(win.frameGeometryChanged.count(), 1);
    w.caption = title;
    w.captionChanged.emit();
    assert.equal(win.frameGeometryChanged.count(), 0);
    assert.equal(w.frameGeometryChanged.count(), 1);
    assert.equal(w.captionChanged.count(), handlers);
    assert.equal(w.frameGeometry.y, 8);
  }
  workspace.windowRemoved.emit(w);
  assert.equal(workspace.cursorPosChanged.count(), 0);
}
// Das Fenster überspannt zwei Ausgänge. Der Rand darf an der Naht weder
// abgeschnitten werden noch beim schnellen Verschieben hängen bleiben.
for (const remote of [false, true]) {
  const screen = { name: remote ? "Virtual-Remote Monitor" : "DP-1", geometry: { x: 0, y: 0, width: 1400, height: 900 } };
  const win = { internalId: "example", output: screen, desktops: ["one"], activities: ["work"], minimized: false,
    frameGeometry: { x: -110, y: 35, width: 730, height: 390 }, frameGeometryChanged: signal(),
    minimizedChanged: signal(), desktopsChanged: signal(), activitiesChanged: signal() };
  const links = new Map();
  const workspace = { activeScreen: screen, screens: [screen], windowList: () => [win],
    windowAdded: signal(), windowRemoved: signal(), windowActivated: signal(),
    constrain: (below, above) => links.set(above, below),
    unconstrain: (below, above) => { assert.equal(links.get(above), below); links.delete(above); } };
  vm.runInNewContext(script, { workspace });
  function edge(key, side) {
    const w = { resourceClass: "teams-app", frameGeometry: { x: 0, y: 0, width: 5, height: 5 },
      caption: "Teams-Freigaberahmen " + encodeURIComponent(key) + " " + side + " 0x0" + (remote ? " rdp" : ""),
      captionChanged: signal(), frameGeometryChanged: signal(), closeWindow() { this.closed = true; } };
    workspace.windowAdded.emit(w);
    return w;
  }
  const full = edge(screen.name, "bottom");
  assert(full.keepAbove && full.onAllDesktops);
  assert.equal(full.excludeFromCapture, !remote);
  assert.equal(full.frameGeometry.y, 895);
  assert.equal(links.size, 0);
  const left = edge("win:example", "left"), right = edge("win:example", "right");
  assert.equal(left.frameGeometry.x, -110);
  assert.equal(links.get(right), win);
  assert.equal(right.keepAbove, false);
  assert.equal(right.excludeFromCapture, !remote);
  for (let i = 0; i < 240; i++) {
    win.frameGeometry.x++;
    win.frameGeometry.width += 2;
    win.frameGeometryChanged.emit();
    assert.equal(right.frameGeometry.x, win.frameGeometry.x + win.frameGeometry.width - 5);
  }
  right.frameGeometry.width = 4.8;
  right.frameGeometryChanged.emit();
  assert.equal(right.frameGeometry.x + right.frameGeometry.width, win.frameGeometry.x + win.frameGeometry.width);
  win.desktops = ["two"];
  win.desktopsChanged.emit();
  assert.deepEqual(right.desktops, ["two"]);
  workspace.windowRemoved.emit(left);
  assert.equal(links.size, 1);
  workspace.windowRemoved.emit(win);
  assert.equal(links.size, 0);
  assert(right.closed && !full.closed);
  for (const s of [win.minimizedChanged, win.activitiesChanged, win.desktopsChanged, win.frameGeometryChanged]) assert.equal(s.count(), 0);
  assert(edge("win:gone", "bottom").closed);
  delete workspace.constrain;
  assert(edge("win:example", "top").closed, "Ohne Stapelregel keinen schwebenden Rahmen zeigen");
}
console.log("OK · Verschieben, Rahmen, Größenwechsel, Arbeitsflächen und RDP-Schutzbereich");
