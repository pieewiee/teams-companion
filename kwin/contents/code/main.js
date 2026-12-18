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
        if ((w.desktopFileName || w.resourceClass) != app || !w.normalWindow || isOurs(w)) continue;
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
    // Bei 125 % sind 5 logische Pixel nach der Rundung in Wayland z. B. 4,8.
    // Außenkante an der tatsächlichen Dicke ausrichten und die Ecken überlappen.
    const horizontal = side == "top" || side == "bottom";
    function thickness(size) { return Math.abs(size - LINE) <= 0.5 ? size : LINE; }
    const width = horizontal ? Math.round(g.width) : thickness(f.width);
    const height = horizontal ? thickness(f.height) : Math.round(g.height);
    return { x: side == "right" ? g.x + g.width - width : g.x,
             y: side == "bottom" ? g.y + g.height - height : g.y,
             width: width, height: height };
}
function sameRect(f, t) {
    return Math.abs(f.x - t.x) < 0.001 && Math.abs(f.y - t.y) < 0.001 &&
        Math.round(f.width) == Math.round(t.width) && Math.round(f.height) == Math.round(t.height);
}
function stackAbove(o, lower) {
    if (o.lower === lower || typeof workspace.constrain !== "function" || typeof workspace.unconstrain !== "function") return;
    if (o.lower) workspace.unconstrain(o.lower, o.w);
    if (lower) workspace.constrain(lower, o.w);
    o.lower = lower;
}
// Aktive Vollbildfenster liegen in KWin sogar über "Immer im Vordergrund".
// Auf einem geteilten Bildschirm dem aktiven Programm folgen, auch wenn
// es erst danach in den Vollbildmodus wechselt. Einzelrahmen bleiben am Ziel.
function screenLayers(active) {
    if (!active || !active.normalWindow || isOurs(active)) return;
    for (const o of ours) if (o.screen && o.screen === active.output) stackAbove(o, active);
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
    const windowFrame = kind == FRAME && !!win;
    w.skipTaskbar = true; w.skipPager = true; w.skipSwitcher = true;
    if (kind == FRAME) w.skipsCloseAnimation = true;
    if (windowFrame) {
        // KWin sortiert zuerst nach Ebenen und hebt den Streifen dann genau
        // bis über das Ziel an. Alles darüber verdeckt Fenster und Rahmen gemeinsam.
        w.keepAbove = false;
        w.keepBelow = true;
        if (!w.keepBelow || w.keepAbove || typeof workspace.constrain !== "function" || typeof workspace.unconstrain !== "function") {
            w.closeWindow(); return;
        }
    } else {
        w.keepAbove = true; w.onAllDesktops = true;
    }
    const o = { w: w, kind: kind, target: windowFrame ? win : null, screen: !win && kind != TOAST ? out : null, n: 0, t0: 0 };
    ours.push(o);
    if (win) stackAbove(o, win);
    else if (o.screen) screenLayers(workspace.activeWindow);
    function area() {
        if (kind == TOAST) return workspace.clientArea(KWin.PlacementArea, out, workspace.currentDesktop);
        if (!win) return out.geometry;
        // Innen bündig, auch über zwei Ausgänge hinweg. KWin schneidet selbst ab.
        return kind == BAR ? win.output.geometry : win.frameGeometry;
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
        if (sameRect(f, t)) return;
        const now = Date.now();                 // Notbremse, falls ein Fenster die Größe nicht annimmt
        // Echte Bewegungen können weit mehr als 60 Änderungen pro Sekunde auslösen.
        if (now - o.t0 > 2000 || !o.last || !sameRect(o.last, t)) { o.t0 = now; o.n = 0; }
        o.last = t;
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
                o.release();
                stackAbove(o, null);
                w.captionChanged.disconnect(onCaption);
                w.frameGeometryChanged.disconnect(place);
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
        o.release = function () {
            release();
            if (win) { try { win.frameGeometryChanged.disconnect(place); } catch (e) {} }
        };
    }
    w.frameGeometryChanged.connect(place);
    if (win) {
        win.frameGeometryChanged.connect(place);
        if (windowFrame) {
            function visibility() {
                w.desktops = win.desktops;
                w.activities = win.activities;
                w.minimized = win.minimized;
            }
            visibility();
            win.desktopsChanged.connect(visibility);
            win.activitiesChanged.connect(visibility);
            win.minimizedChanged.connect(visibility);
            o.release = function () {
                win.frameGeometryChanged.disconnect(place);
                win.desktopsChanged.disconnect(visibility);
                win.activitiesChanged.disconnect(visibility);
                win.minimizedChanged.disconnect(visibility);
            };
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
        screenLayers(w);
        return;
    }
    if (o.kind == TOAST && w.caption != TOAST + " Hinweis") return;
    if (lastNormal && lastNormal !== w) workspace.activeWindow = lastNormal;
});
workspace.windowRemoved.connect(function (w) {
    if (w === lastNormal) lastNormal = null;
    for (const o of ours) {
        if (o.w === w || o.lower === w) stackAbove(o, null);
        if ((o.w === w || o.target === w) && o.release) o.release();
        if (o.target === w) o.w.closeWindow();
    }
    ours = ours.filter(function (o) { return o.w !== w && o.target !== w; });
});
