// Teams-App: eigene Hilfsfenster der App an ihren Platz setzen. Unter Wayland darf ein Fenster das nicht selbst.
// Der Fenstertitel sagt, was es ist:
//   "Teams-Benachrichtigung Hinweis|Antwort"        Karten (app/toast.html): unten rechts auf dem aktiven Bildschirm
//   "Teams-Anrufmonitor"                            Teams' eigener Anrufmonitor: nur im Vordergrund halten
//   "Teams-Freigabeleiste <Ziel> - <BxH>"           Leiste oben mittig auf dem Bildschirm des Geteilten
//   "Teams-Freigaberahmen <Ziel> <Seite> <BxH>"     eine Seite des roten Rahmens um das Geteilte
// <Ziel> (URI-kodiert, ohne Leerzeichen) ist ein Ausgang (DP-1), "win:<Fensterkennung>" oder das Programm eines
// geteilten Fensters (org.kde.dolphin); bei mehreren Fenstern des Programms entscheidet die aufgenommene
// Größe <BxH>, sonst das oberste.
// Die Fenster wachsen und schrumpfen; dabei bleibt die obere linke Ecke stehen, darum wird bei jeder
// Größenänderung neu angelegt. Fenster, Tray und Tastenkürzel macht die App selbst (app/main.js).
const TOAST = "Teams-Benachrichtigung", BAR = "Teams-Freigabeleiste", FRAME = "Teams-Freigaberahmen";
const LINE = 5;                            // Rahmenbreite wie im Windows-Client
let ours = [];
let lastNormal = workspace.activeWindow;   // letztes normales aktives Fenster
function isOurs(w) { return ours.some(function (o) { return o.w === w; }); }
function screenNamed(name) {
    const s = workspace.screens;
    for (let i = 0; i < s.length; i++) if (s[i].name == name) return s[i];
    return null;
}
function windowById(id) {
    const list = workspace.windowList();
    for (let i = 0; i < list.length; i++) if (String(list[i].internalId) == id) return list[i];
    return null;
}
function findWindow(app, size) {
    const want = size.split("x"), order = workspace.stackingOrder;
    let best = null, bestD = 1e9;
    for (let i = order.length - 1; i >= 0; i--) {          // von oben nach unten: bei Gleichstand gewinnt das oberste
        const w = order[i];
        if (w.desktopFileName != app || !w.normalWindow || isOurs(w)) continue;
        if (w.resourceClass == "teams-app" && /^Teams-(Freigabe|Benachrichtigung|Anrufmonitor)/.test(w.caption)) continue;
        const g = w.frameGeometry;
        const d = want[0] > 0 ? Math.abs(g.width - want[0]) + Math.abs(g.height - want[1]) : 0;
        if (d < bestD) { bestD = d; best = w; }
    }
    return best;
}
function target(kind, side, g, f) {        // g: Bildschirm bzw. Fläche des Geteilten, f: jetzige Lage des Hilfsfensters
    if (kind == TOAST) return { x: g.x + g.width - f.width, y: g.y + g.height - f.height, width: f.width, height: f.height };
    if (kind == BAR) return { x: Math.round(g.x + (g.width - f.width) / 2), y: g.y + 8, width: f.width, height: f.height };
    if (side == "top") return { x: g.x, y: g.y, width: g.width, height: LINE };
    if (side == "bottom") return { x: g.x, y: g.y + g.height - LINE, width: g.width, height: LINE };
    if (side == "left") return { x: g.x, y: g.y + LINE, width: LINE, height: g.height - 2 * LINE };
    return { x: g.x + g.width - LINE, y: g.y + LINE, width: LINE, height: g.height - 2 * LINE };
}
function adopt(w) {
    if (w.resourceClass != "teams-app" || isOurs(w)) return;
    if (w.caption == "Teams-Anrufmonitor") {     // Teams' eigener Anrufmonitor: schwebt über allem, sonst frei beweglich
        w.keepAbove = true; w.onAllDesktops = true; w.skipTaskbar = true;
        try { w.excludeFromCapture = true; } catch (e) {}
        return;
    }
    const p = w.caption.split(" "), kind = p[0];
    if (kind != TOAST && kind != BAR && kind != FRAME) return;
    let out = workspace.activeScreen, win = null;          // win: geteiltes Fenster, sonst ganzer Bildschirm out
    if (kind != TOAST) {
        // Vor der Platzierung aus der Aufnahme ausschließen, auch wenn das Ziel fehlt.
        try {
            const localRdp = p[4] === "rdp" && !!screenNamed("Virtual-Remote Monitor");
            w.excludeFromCapture = !localRdp;
            if (w.excludeFromCapture !== !localRdp) { w.closeWindow(); return; }
        } catch (e) { w.closeWindow(); return; }
        const key = decodeURIComponent(p[1] || "");
        const s = screenNamed(key);
        if (s) out = s;
        else {
            win = key.indexOf("win:") == 0 ? windowById(key.slice(4)) : findWindow(key, p[3] || "0x0");
            if (win) out = win.output;
            else if (kind == FRAME) { w.closeWindow(); return; }     // Ziel unbekannt: kein Rahmen
        }
    }
    w.keepAbove = true; w.skipTaskbar = true; w.skipPager = true; w.skipSwitcher = true; w.onAllDesktops = true;
    const o = { w: w, kind: kind, n: 0, t0: 0 };
    ours.push(o);
    function area() {
        if (kind == TOAST) return workspace.clientArea(KWin.PlacementArea, out, workspace.currentDesktop);
        if (!win) return out.geometry;
        if (kind == BAR) return win.output.geometry;
        const g = win.frameGeometry, s = win.output.geometry;    // Rahmen außen um das Fenster, aber nie über den Bildschirmrand
        const x1 = Math.max(g.x - LINE, s.x), y1 = Math.max(g.y - LINE, s.y);
        const x2 = Math.min(g.x + g.width + LINE, s.x + s.width), y2 = Math.min(g.y + g.height + LINE, s.y + s.height);
        return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
    }
    // Beim Ein- und Ausklappen bleibt der Mittelpunkt erhalten. Bei RDP-Vollbild
    // muss die gesamte Leiste immer innerhalb der 80 ausgesparten Pixel bleiben.
    const topOnly = p[4] === "rdp" && !win;
    let center = null, offsetY = 8, drag = null;
    function place() {
        if (ours.indexOf(o) === -1) return;
        let t;
        try { t = target(kind, p[2], area(), w.frameGeometry); } catch (e) { return; }    // geteiltes Fenster ist weg
        const f = w.frameGeometry;
        if (kind == BAR && center !== null) {
            const g = area();
            t.x = Math.round(g.x + Math.max(0, Math.min(g.width - t.width, center - t.width / 2)));
            t.y = Math.round(g.y + (topOnly ? 8 : Math.max(0, Math.min(g.height - 68, offsetY))));
        }
        if (f.x == t.x && f.y == t.y && f.width == t.width && f.height == t.height) return;
        const now = Date.now();                 // Notbremse, falls ein Fenster die Größe nicht annimmt
        if (now - o.t0 > 2000) { o.t0 = now; o.n = 0; }
        if (kind != BAR && ++o.n > 60) return;
        w.frameGeometry = t;
    }
    if (kind == BAR) {
        function follow() {
            if (!drag || ours.indexOf(o) === -1) return;
            const g = area(), cursor = workspace.cursorPos;
            center = cursor.x - g.x - drag.x + w.frameGeometry.width / 2;
            offsetY = cursor.y - g.y - drag.y;
            place();
        }
        function release() {
            if (!drag) return;
            drag = null;
            workspace.cursorPosChanged.disconnect(follow);
        }
        w.captionChanged.connect(function onCaption() {
            if (ours.indexOf(o) === -1) return;
            const updated = w.caption.split(" ");
            if (updated[1] !== p[1] || updated[4] !== p[4] && (updated[4] === "rdp" || p[4] === "rdp")) {
                release();
                w.captionChanged.disconnect(onCaption);
                w.frameGeometryChanged.disconnect(place);
                if (win) { try { win.frameGeometryChanged.disconnect(place); } catch (e) {} }
                ours = ours.filter(function (item) { return item !== o; });
                adopt(w);
                return;
            }
            if (w.caption.indexOf(" moving") < 0) { release(); return; }
            if (drag) return;
            const f = w.frameGeometry, cursor = workspace.cursorPos;
            drag = { x: cursor.x - f.x, y: cursor.y - f.y };
            workspace.cursorPosChanged.connect(follow);
        });
        o.release = release;
    }
    w.frameGeometryChanged.connect(place);
    if (win) {
        win.frameGeometryChanged.connect(place);
        if (kind == FRAME) {
            w.minimized = win.minimized;
            win.minimizedChanged.connect(function () { if (isOurs(w)) w.minimized = win.minimized; });
        }
    }
    if (workspace.activeWindow === w && lastNormal) workspace.activeWindow = lastNormal;
    place();
}
workspace.windowAdded.connect(function (w) {
    adopt(w);
    w.captionChanged.connect(function () { adopt(w); });
});
// Die Hilfsfenster sollen beim Erscheinen keinen Fokus nehmen, erst beim Hineinklicken (Antworten)
workspace.windowActivated.connect(function (w) {
    if (!w) return;
    const o = ours.find(function (x) { return x.w === w; });
    if (!o) {
        // Unter Wayland kann windowActivated vor windowAdded eintreffen.
        // Das neue Hilfsfenster darf den bisherigen Empfänger nicht ersetzen.
        if (w.resourceClass == "teams-app" && [TOAST, BAR, FRAME].includes(w.caption.split(" ")[0])) return;
        lastNormal = w;
        return;
    }
    if (o.kind == TOAST && w.caption != TOAST + " Hinweis") return;
    if (lastNormal && lastNormal !== w) workspace.activeWindow = lastNormal;
});
workspace.windowRemoved.connect(function (w) {
    if (w === lastNormal) lastNormal = null;
    for (const o of ours) if (o.w === w && o.release) o.release();
    ours = ours.filter(function (o) { return o.w !== w; });
});
