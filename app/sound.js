// Im Teams-Fenster und im separat gerenderten Presenter. Die Desktop-Schaltfläche
// versucht sonst, einen Audiotreiber zu installieren, den es hier nicht gibt.
(() => {
  if (window.__tcSound) return window.__tcSound.listen();
  const button = '#share-system-audio-button,[data-tid="share-system-audio-button"],[data-track-module-name="shareSystemAudioButton" i]';
  const toggle = '#system-audio-checkbox-id,[data-tid="system-audio-checkbox"],label[for="system-audio-checkbox-id"]';
  let state = null, toolbar = false, preference = null;
  // Das Häkchen im Teilen-Menü gilt, solange das Menü offen ist, danach noch bis zum Ablauf.
  const wanted = () => !!preference && (preference.box.isConnected || preference.until > Date.now());
  const control = el => el.control || el.querySelector('input,[role="switch"]') || el;
  const set = (el, name, value) => {
    if (el.getAttribute(name) !== String(value)) el.setAttribute(name, value);
  };
  function paint() {
    const on = !!state?.on;
    const de = /^de/i.test(document.documentElement.lang);
    const hint = state?.busy ? (de ? "Computerton wird verbunden …" : "Connecting computer sound…")
      : state?.error ? (de ? "Computerton nicht verfügbar – erneut versuchen" : "Computer sound not available – try again")
      : !state?.enabled ? (de ? "Computerton ist nicht verfügbar" : "Computer sound is not available")
      : state?.appSelected ? (de ? "Anwendungston " + (state.appId ? "ausschalten" : "einschalten") : "Turn app sound " + (state.appId ? "off" : "on"))
      : on ? (de ? "Computerton ausschalten" : "Turn computer sound off") : (de ? "Computerton einschalten (gesamte Systemausgabe)" : "Turn computer sound on (everything you hear)");
    const own = toolbar && document.querySelector("[data-tc-sound-toggle]");
    for (const b of document.querySelectorAll(button + ",[data-tc-sound-toggle]")) {
      if (!state && !toolbar) continue;
      // Teams kann seinen Schalter beim Start ohne Ton sperren oder einen
      // Neustart verlangen. Im Popup übernimmt die lokale Leiste diesen Platz.
      if (own && b !== own) {
        b.style.setProperty("display", "none", "important");
        b.removeAttribute("data-tc-sound");
        continue;
      }
      set(b, "data-tc-sound", state?.enabled ? "ready" : "waiting");
      set(b, "aria-pressed", on);
      set(b, "aria-busy", !!state?.busy);
      set(b, "aria-disabled", !state?.enabled);
      set(b, "aria-label", hint);
      set(b, "title", hint);
      if (b === own) {
        b.disabled = !state?.enabled;
        const label = de ? "Ton" : "Sound";           // den Zustand zeigen Strich und Linie, wie bei Mikrofon und Kamera
        const text = b.querySelector("span");
        if (text.textContent !== label) text.textContent = label;
        b.querySelector("path:last-child").style.display = on ? "none" : "";
      }
      // Teams kennt den Zustand des lokalen Loopbacks nicht. Auch die sichtbare
      // Statusangabe im Original ändern, ohne Icon oder Tastenkürzel zu ersetzen.
      const nodes = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      while (nodes.nextNode()) {
        const node = nodes.currentNode;
        const text = node.data.replace(/^(on|off)$/i, on ? "On" : "Off")
          .replace(/^(an|ein|aus)$/i, on ? "Ein" : "Aus");
        if (node.data !== text) node.data = text;
      }
      const line = state?.error ? "inset 0 -3px #e76168" : state?.busy ? "inset 0 -3px #c2c2c2"
        : on ? "inset 0 -3px #9299ff" : "none";
      if (b.dataset.tcLine !== line) {
        b.dataset.tcLine = line;
        b.style.setProperty("box-shadow", line, "important");
      }
    }
    const el = document.querySelector(toggle);
    if (!el) return;
    const box = control(el);
    if (state?.enabled) set(el, "data-tc-sound", "ready");
    else el.removeAttribute("data-tc-sound");
    const checked = state ? on : preference?.box === box;
    if (box.matches("input")) box.checked = checked;
    set(box, "aria-checked", checked);
    set(box, "data-checked", checked);
  }
  window.__tcSound = {
    paint,
    listen() { window.addEventListener("click", click, true); },      // nach document.write() in der Teams-Leiste erneut nötig
    sync(next, panel = false) { state = next; toolbar = panel; preference = null; paint(); },
    takePreference(open) {                // open: nur, was im offenen Menü gerade angehakt ist
      const selected = open ? !!preference?.box.isConnected && preference.box.checked !== false : wanted();
      preference = null;
      return selected;
    }
  };
  function click(e) {
    const el = e.target.closest?.(toggle);
    const b = e.target.closest?.(button + ",[data-tc-sound-toggle]");
    if (!el && !b) return;
    e.preventDefault();
    e.stopPropagation();                  // nicht "Immediate": preload.js hört am selben Fenster auf den echten Klick
    if (e.isTrusted && !state && el && !toolbar) {
      const box = control(el);
      if (!box.disabled && box.getAttribute("aria-disabled") !== "true")
        preference = preference?.box === box ? null : { box, until: Date.now() + 30000 };
    }
    // Ein abgebrochener Checkbox-Klick setzt checked nach dem Listener zurück.
    setTimeout(paint, 0);
  }
  window.__tcSound.listen();
})();
