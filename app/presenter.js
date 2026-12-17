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
    if (!panel || panel === document.body || !anchor.getBoundingClientRect().width) return null;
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
