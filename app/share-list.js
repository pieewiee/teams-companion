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
  .rdp { display: block; padding: 4px 0; font-size: 12px; line-height: 16px; }
  .rdp input { vertical-align: middle; accent-color: var(--colorBrandBackground, #5b5fc7); }
  .empty { padding: 40px 0; text-align: center; color: var(--colorNeutralForeground3, #adadad); }`;
function shareList(main, list, pick) {      // pick(Kennung, Leiste bei Remote Desktop zeigen)
  const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text != null) e.textContent = text; return e; };
  const controls = el("input", "");
  Object.assign(controls, { type: "checkbox", checked: true });
  main.replaceChildren();
  if (list.screens?.some(s => s.name === "Virtual-Remote Monitor")) {
    const label = el("label", "rdp");
    label.append(controls, " Freigabeleiste bei Remote Desktop anzeigen", el("br", ""),
      "Bei Bildschirmfreigabe bleiben oben 80 Pixel und an den anderen Rändern je 8 Pixel für die Bedienung frei. Einzelne Fenster werden vollständig geteilt.");
    main.append(label);
  }
  function section(title, items, name) {
    if (!items?.length) return;
    const grid = el("div", "grid");
    items.forEach((x, i) => {
      const b = el("button", "item"), pic = el("div", "pic", x.thumb ? null : x.min ? "Minimiert" : "Keine Vorschau");
      if (x.thumb) createImageBitmap(new Blob([Uint8Array.fromBase64(x.thumb)])).then(img => {
        const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
        c.getContext("2d").drawImage(img, 0, 0);
        pic.append(c);
      }).catch(() => { pic.textContent = "Keine Vorschau"; });
      b.type = "button";
      b.title = name(x, i);
      b.append(pic, Object.assign(el("div", "name"), { title: b.title }));
      b.onclick = e => pick(x.id, controls.checked, e);
      grid.append(b);
    });
    main.append(el("h2", "", `${title} (${items.length})`), grid);
  }
  section("Gesamter Bildschirm", list.screens, (_x, i) => `Bildschirm ${i + 1}`);
  section("Fenster", list.windows, x => x.title);
  if (!main.querySelector(".item")) main.append(el("div", "empty", "Nichts zum Freigeben gefunden."));
  return main.querySelector(".item");
}
