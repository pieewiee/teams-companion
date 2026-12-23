// Wird im Originalfenster und in der lokalen Freigabeleiste ausgeführt.
// Das Windows-Layout mit Griff, Steuerelementen und Pin bleibt Teams überlassen.
(() => {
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
      grip.title = "Freigabeleiste verschieben";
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
  // Inline tools stay inside the protected strip on a remote display.
  if (!compact && !panel.querySelector("[data-tc-tools]")) {
    const group = document.createElement("div");
    group.dataset.tcTools = "";
    group.style.cssText = "display:flex;align-items:center;gap:2px;margin:0 4px;flex:none";
    for (const [action, label, icon] of [
      ["switch", "Wechseln", "M3 4h18v13H3z M9 21h6M12 17v4M7 10h10l-3-3M17 11H7l3 3"],
      ["preview", "Vorschau", "M2 12Q12 -3 22 12Q12 27 2 12ZM9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"],
      ["sound", "Sound aus", "M3 9h4l6-5v16l-6-5H3zM16 8q4 4 0 8M19 5q6 7 0 14"],
      ["audio", "Tonquelle", "M4 10v4M8 5v14M12 2v20M16 7v10M20 9v6"]
    ]) {
      if (local && action === "sound") continue; // sharebar.html hat bereits einen Schalter
      const b = document.createElement("button");
      b.type = "button";
      if (action === "sound") b.dataset.tcSoundToggle = "";
      else b.dataset.tcTool = action;
      b.title = action === "sound" ? "Computerton einschalten" : action === "audio" ? "Ton einer Anwendung oder gesamten Computerton teilen" :
        action === "preview" ? "Live-Vorschau ein- oder ausblenden" : "Fenster oder Bildschirm wechseln";
      b.setAttribute("aria-label", b.title);
      b.style.cssText = "cursor:pointer;display:grid;place-items:center;align-content:center;gap:3px;border:0;border-radius:6px;padding:0 6px;min-width:60px;height:54px;color:inherit;background:transparent;font:12px/16px system-ui";
      b.onmouseenter = () => b.style.background = "rgba(128,128,128,.18)";
      b.onmouseleave = () => b.style.background = "transparent";
      const ns = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(ns, "svg"), path = document.createElementNS(ns, "path");
      for (const [key,value] of Object.entries({ viewBox:"0 0 24 24", width:22, height:22,
          fill:"none", stroke:"currentColor", "stroke-width":1.5, "stroke-linecap":"round", "stroke-linejoin":"round" }))
        svg.setAttribute(key, value);
      path.setAttribute("d", icon);
      svg.appendChild(path);
      if (action === "sound") {
        const slash = document.createElementNS(ns, "path");
        slash.setAttribute("d", "M2 2l20 20");
        svg.appendChild(slash);
        b.style.minWidth = "84px";
      }
      const text = document.createElement("span");
      text.textContent = label;
      b.append(svg, text);
      if (action === "preview") {
        const image = document.createElement("img");
        image.style.cssText = "display:none;width:96px;height:52px;object-fit:contain;background:#111;border-radius:4px";
        image.alt = "Gesendetes Bild";
        b.appendChild(image);
        window.__tcPreview = url => {
          if (url) image.src = url;
          else image.removeAttribute("src");
          image.style.display = url ? "block" : "none";
          svg.style.display = text.style.display = url ? "none" : "block";
          b.setAttribute("aria-pressed", String(!!url));
          if (local) window.dispatchEvent(new Event("resize"));
        };
      }
      group.appendChild(b);
    }
    if (local) panel.insertBefore(group, document.getElementById("stop"));
    else {
      panel.appendChild(group);
      window.__tcSound.paint();
    }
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
