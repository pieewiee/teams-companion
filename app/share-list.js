// Kacheln für Bildschirme und Fenster, im Teilen-Menü von Teams (share-tray.js) und in sharepicker.html.
// Titel fremder Fenster nur als Text einsetzen. Die Bilder als canvas, damit keine Inhaltsrichtlinie der Seite greift.
const SHARE_CSS = `
  h2 { font-weight: 600; font-size: 12px; line-height: 16px; color: var(--colorNeutralForeground3, #adadad); margin: 14px 0 8px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(var(--tile, 190px), 100%), 1fr)); gap: 12px; }
  .item { font: inherit; color: inherit; cursor: pointer; min-width: 0; display: flex; flex-direction: column; gap: 6px; padding: 6px;
          border-radius: 6px; text-align: left; border: 2px solid transparent; background: var(--colorNeutralBackground3, #141414); }
  .item:hover, .item:focus-visible { border-color: var(--colorCompoundBrandStroke, #7f85f5); outline: 0; }
  .pic { width: 100%; aspect-ratio: 16 / 10; border-radius: 4px; background: #000; overflow: hidden;
         display: flex; align-items: center; justify-content: center; color: #adadad; font-size: 12px; }
  canvas { width: 100%; height: 100%; object-fit: contain; }
  .name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 12px; line-height: 16px; }
  .name::before { content: attr(title); }      /* als Textknoten fände window.find() der Seite die Titel */
  .sound { display: flex; align-items: center; justify-content: space-between; padding: 4px 0; cursor: pointer; }
  #sound { appearance: none; width: 40px; height: 20px; margin: 0; padding: 3px; box-sizing: border-box; border-radius: 10px;
           border: 1px solid currentColor; color: inherit; cursor: pointer; }
  #sound::before { content: ""; display: block; width: 12px; height: 12px; background: currentColor; border-radius: 50%; }
  #sound:checked { color: #fff; background: var(--colorBrandBackground, #5b5fc7); border-color: transparent; }
  #sound:checked::before { transform: translateX(20px); }
  .rdp { display: block; padding: 4px 0; font-size: 12px; line-height: 16px; }
  .rdp input { vertical-align: middle; accent-color: var(--colorBrandBackground, #5b5fc7); }
  .empty { padding: 40px 0; text-align: center; color: var(--colorNeutralForeground3, #adadad); }`;
function shareList(main, list, pick) {      // pick(Kennung, { controls: Leiste bei Remote Desktop zeigen, audio }, Klick)
  const t = (de, en) => /^de/i.test(document.documentElement.lang) ? de : en;
  const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text != null) e.textContent = text; return e; };
  const controls = el("input", ""), sound = el("input", "");
  Object.assign(controls, { type: "checkbox", checked: true });
  Object.assign(sound, { type: "checkbox", id: "sound", role: "switch", checked: list.sound === true });
  main.replaceChildren();
  if (typeof list.sound === "boolean") {
    const label = el("label", "sound", t("Ton einschließen", "Include sound"));
    label.title = t("Teilt alles, was der Computer abspielt, auch bei einem einzelnen Fenster. Lässt sich später in der Leiste umschalten.",
      "Shares everything your computer plays, even with a single window. You can switch it in the toolbar later.");
    label.append(sound);
    main.append(label);
  }
  if (list.screens?.some(s => s.name === "Virtual-Remote Monitor")) {
    const label = el("label", "rdp");
    label.append(controls, t(" Freigabeleiste bei Remote Desktop anzeigen", " Show the toolbar over Remote Desktop"), el("br", ""),
      t("Bei Bildschirmfreigabe bleiben oben 80 Pixel und an den anderen Rändern je 8 Pixel für die Bedienung frei. Einzelne Fenster werden vollständig geteilt.",
        "Sharing a screen then leaves out 80 pixels at the top and 8 at the other edges. Windows are shared in full."));
    main.append(label);
  }
  function section(title, items, name) {
    if (!items?.length) return;
    const grid = el("div", "grid");
    items.forEach((x, i) => {
      const b = el("button", "item"), pic = el("div", "pic", x.thumb ? null : x.min ? t("Minimiert", "Minimized") : t("Keine Vorschau", "No preview"));
      if (x.thumb) createImageBitmap(new Blob([Uint8Array.fromBase64(x.thumb)])).then(img => {
        const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
        c.getContext("2d").drawImage(img, 0, 0);
        pic.append(c);
      }).catch(() => { pic.textContent = t("Keine Vorschau", "No preview"); });
      b.type = "button";
      b.title = name(x, i);
      b.append(pic, Object.assign(el("div", "name"), { title: b.title }));
      b.onclick = e => pick(x.id, { controls: controls.checked, audio: sound.checked }, e);
      grid.append(b);
    });
    main.append(el("h2", "", `${title} (${items.length})`), grid);
  }
  section(t("Bildschirm", "Screen"), list.screens, (_x, i) => t("Bildschirm ", "Screen ") + (i + 1));
  section(t("Fenster", "Window"), list.windows, x => x.title);
  if (!main.querySelector(".item")) main.append(el("div", "empty", t("Nichts zum Teilen gefunden.", "Nothing to share.")));
  return main.querySelector(".item");
}
