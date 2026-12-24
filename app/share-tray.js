// Teilen-Menü von Teams: Im Browser zeigt es für Bildschirme und Fenster nur die eine Kachel "Bildschirm, Fenster
// oder Registerkarte" und danach die Auswahl des Browsers. Hier stehen stattdessen die Bildschirme und Fenster selbst,
// ein Klick gibt frei. Der Rest des Menüs (Ton, PowerPoint, Whiteboard, Layout) bleibt unverändert.
// Teams startet weiterhin selbst: main.js merkt sich die Wahl, dann wird die ausgeblendete Kachel geklickt.
// Läuft im isolierten Preload; das geschlossene Shadow DOM hält Titel und Bilder fremder Fenster von der Seite fern.
if (window === top) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(SHARE_CSS + `
    main { --tile: 130px; box-sizing: border-box; width: 100%; min-height: 120px; max-height: min(50vh, 440px); overflow-y: auto;
           scrollbar-width: thin; scrollbar-color: var(--colorNeutralStroke1, #666) transparent;
           padding: 0 12px 12px; font: 400 14px/20px var(--fontFamilyBase, "Segoe UI", system-ui, sans-serif);
           color: var(--colorNeutralForeground1, #fff); user-select: none; }`);
  let tile = null, host = null;
  const check = () => {
    const next = document.querySelector('[data-tid="share-screen-window-or-tab"]');
    if (next === tile && (!host || host.isConnected)) return;
    host?.remove();
    tile = host = null;
    if (!next || next.disabled || next.getAttribute("aria-disabled") === "true") return;       // z. B. per Richtlinie gesperrt
    tile = next;
    const box = tile.parentElement.childElementCount === 1 ? tile.parentElement : tile;       // samt Rahmen ausblenden
    const mine = host = document.createElement("div"), main = document.createElement("main");
    const root = mine.attachShadow({ mode: "closed" });
    root.adoptedStyleSheets = [sheet];
    const wait = document.createElement("div");
    wait.className = "empty";
    wait.textContent = /^de/i.test(document.documentElement.lang) ? "Wird geladen …" : "Loading…";
    main.append(wait);
    root.append(main);
    box.before(mine);
    // Unsichtbar, aber fokussierbar: Teams setzt den Fokus auf seine Kachel, sonst fehlt er im Menü (Esc, Tab).
    box.style.cssText = "position: absolute !important; opacity: 0 !important; pointer-events: none !important";
    ipcRenderer.invoke("tc", { type: "share-sources" }).catch(() => null).then(list => {
      if (mine !== host) return;
      if (!list) {                        // Dienst nicht verfügbar: Teams' Kachel und der bisherige Weg
        box.style.cssText = "";
        mine.remove();
        host = null;
        return;
      }
      let chosen = false;
      // Im Web fehlt der Tonschalter von Teams. Blendet Teams ihn doch ein, gilt seiner (sound.js).
      if (!document.querySelector('#system-audio-checkbox-id,[data-tid="system-audio-checkbox"]')) list.sound = false;
      const first = shareList(main, list, async (id, options, e) => {
        if (!e.isTrusted || chosen || e.ctrlKey) return;       // Strg+Leertaste ist in Teams die Sprechtaste
        chosen = true;
        await ipcRenderer.invoke("tc", { type: "share-choose", id, ...options }).catch(() => {});  // sonst öffnet sich das Auswahlfenster
        next.click();
        setTimeout(() => { chosen = false; }, 1000);       // nach einem Fehlschlag aus dem Chat bleibt das Menü offen
      });
      if (document.activeElement === next || document.activeElement?.contains(mine)) first?.focus();   // nicht aus dem Tonschalter reißen
      box.style.setProperty("display", "none", "important");
    });
  };
  new MutationObserver(check).observe(document, { childList: true, subtree: true });
}
