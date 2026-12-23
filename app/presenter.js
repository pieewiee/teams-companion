// Wird im Originalfenster und in der lokalen Freigabeleiste ausgeführt.
// Das Windows-Layout mit Griff, Steuerelementen und Pin bleibt Teams überlassen.
(() => {
  const de = /^de/i.test(document.documentElement.lang);
  const local = document.getElementById("bar")?.getAttribute("role") === "toolbar" && location.protocol === "file:";
  const entry = document.querySelector('[data-tid="presenter-toolbar-entry-point"]');
  const controls = document.querySelector('[data-tid="ubar-toolbar-wrapper"]');
  const compact = local ? document.getElementById("bar").classList.contains("small") : !!entry;
  const anchor = compact ? entry : controls;
  if (!anchor && !local) return null;
  let panel = local ? document.getElementById("bar") : anchor.parentElement;
  if (!local) {
    // Teams verwendet im Web teilweise nur data-tid. Die umgebenden data-testid fehlen dann.
    panel = anchor.closest('[data-testid="presenter-toolbar-renderer-expanded-inner"],[data-testid="presenter-toolbar-renderer-minimized"]') || panel;
    if (!panel || panel === document.body) return null;
    // Nach dem Ersetzen des letzten Teams-Knopfs kann der Wrapper leer sein.
    // Beim Quellenwechsel bleibt dann allein die lokale Gruppe messbar.
    if (!anchor.getBoundingClientRect().width && !panel.querySelector("[data-tc-tools]")?.getBoundingClientRect().width) return null;
    if (!panel.hasAttribute("data-tc-panel")) {
      panel.setAttribute("data-tc-panel", "");
      const originalGrip = panel.querySelector('[data-testid="presenter-toolbar-draggable-area"]') ||
        anchor.previousElementSibling?.closest('button,[role="button"]');
      const grip = originalGrip || document.createElement("button");
      if (!originalGrip) { grip.type = "button"; panel.prepend(grip); }
      grip.dataset.tcGrip = "";
      grip.title = de ? "Freigabeleiste verschieben" : "Move the toolbar";
      grip.setAttribute("aria-label", grip.title);
      // Auch bei abgeschaltetem Teams-Symbol bleibt ein erkennbarer Griff.
      if (!grip.querySelector("svg")) grip.textContent = "⠿";
    }
    const height = compact ? 46 : 64;
    const set = (el, key, value) => {
      if (el.style.getPropertyValue(key) !== value) el.style.setProperty(key, value, "important");
    };
    set(panel, "width", "max-content");      // Teams gibt zugeklappt feste 600 px vor
    set(panel, "box-sizing", "border-box");
    set(panel, "height", height + "px");
    set(panel, "min-height", height + "px");
    set(panel, "max-height", height + "px");
    set(panel, "align-items", "center");
    set(panel, "border-radius", "10px");
    set(panel, "overflow", "visible");
    set(panel, "-webkit-app-region", "no-drag");
    if (entry) {
      set(entry, "min-height", "42px");
      set(entry, "font-size", "14px");
      set(entry, "padding-inline", "12px");
    }
    const grip = panel.querySelector("[data-tc-grip]");
    if (grip) {
      for (const [k,v] of Object.entries({
        width: "42px", "min-width": "42px", height: (height - 4) + "px", padding: "0px",
        margin: "0px", "touch-action": "none", cursor: "grab", "border-radius": "8px",
        "-webkit-app-region": "no-drag", "font-size": "22px", "align-self": "center"
      })) set(grip, k, v);
      const icon = grip.querySelector("svg");
      if (icon) { set(icon, "width", "22px"); set(icon, "height", "22px"); }
    }
  }
  // Wie Teams bei Kamera und Mikrofon: ein Schalter für den Ton und daneben ein Pfeil für alles Weitere (Menü in main.js).
  if (!compact && !panel.querySelector("[data-tc-tools]")) {
    const ns = "http://www.w3.org/2000/svg";
    const button = (size, width, ...lines) => {
      const b = document.createElement("button"), svg = document.createElementNS(ns, "svg");
      b.type = "button";
      b.style.cssText = `cursor:pointer;display:grid;place-items:center;align-content:center;border:0;border-radius:4px;padding:0;min-width:${width}px;height:42px;color:inherit;background:transparent;font:10px/14px var(--fontFamilyBase,"Segoe UI",system-ui,sans-serif)`;
      b.onmouseenter = () => b.style.background = "rgba(128,128,128,.18)";
      b.onmouseleave = () => b.style.background = "transparent";
      svg.style.cssText = `width:${size}px;height:${size}px`;
      for (const [key, value] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
        "stroke-width": 1.5, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": true })) svg.setAttribute(key, value);
      for (const d of lines) svg.appendChild(document.createElementNS(ns, "path")).setAttribute("d", d);
      b.append(svg);
      return b;
    };
    const group = document.createElement("div"), image = document.createElement("img");
    image.alt = "";
    group.dataset.tcTools = "";
    group.style.cssText = "display:flex;align-items:center;margin:0 4px;flex:none";
    image.style.cssText = "display:none;width:78px;height:44px;margin-right:4px;object-fit:contain;background:#111;border-radius:4px";
    window.__tcPreview = url => {
      if (url) image.src = url;
      else image.removeAttribute("src");
      image.style.display = url ? "block" : "none";
      if (local) window.dispatchEvent(new Event("resize"));
    };
    group.append(image);
    if (!local) {                                  // sharebar.html hat bereits einen Schalter
      const sound = button(20, 48, "M3 9h4l6-5v16l-6-5H3zM16 8q4 4 0 8M19 5q6 7 0 14", "M2 2l20 20");
      sound.dataset.tcSoundToggle = "";
      sound.append(document.createElement("span"));
      group.append(sound);
    }
    const more = button(12, 24, "M4 8l8 8 8-8");
    more.dataset.tcTool = "menu";
    more.setAttribute("aria-haspopup", "menu");
    group.append(more);
    if (local) document.getElementById("sound").after(group);
    else {
      panel.insertBefore(group, [...panel.children].find(e => e.matches('[data-tid="presenter-toolbar-pin-button"]')) || null);
      window.__tcSound.paint();
    }
  }
  const more = panel.querySelector("[data-tc-tool]");
  if (more) {
    more.title = de ? "Quelle wechseln, Vorschau und Tonquelle" : "Change source, preview and sound source";
    more.setAttribute("aria-label", more.title);
  }
  if (!window.__tcGripInstalled) {
    window.__tcGripInstalled = true;
    let pointer = null;
    const finish = e => {
      if (pointer === null || (e.pointerId != null && e.pointerId !== pointer)) return;
      pointer = null;
      document.title = "tc-grip-up";
    };
    window.addEventListener("pointerdown", e => {
      if (e.button !== 0 || !e.isPrimary || pointer !== null) return;
      const hit = e.target.closest("[data-tc-grip]") ||
        (e.target.closest("[data-tc-panel]") && !e.target.closest('button,a,input,[role="button"],[role="menuitem"],[data-tid="presenter-toolbar-entry-point"]'));
      if (!hit) return;
      try { document.documentElement.setPointerCapture(e.pointerId); } catch { return; }
      e.preventDefault(); e.stopImmediatePropagation();
      pointer = e.pointerId;
      // Auch das about:blank-Fenster des Originals hat einen Fenstertitel. main.js fängt
      // die beiden Signale ab, ohne der Seite einen weiteren IPC-Kanal zu geben.
      document.title = "tc-grip-down";
    }, true);
    for (const name of ["pointerup", "pointercancel", "lostpointercapture", "blur", "pagehide"])
      window.addEventListener(name, finish, true);
  }
  const rect = panel.getBoundingClientRect();
  if (!rect.width || getComputedStyle(panel).visibility === "hidden") return null;
  return { compact, width: Math.ceil(Math.max(rect.width, panel.scrollWidth)) };
})()
