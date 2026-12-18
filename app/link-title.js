const path = require("node:path");
const { execFile } = require("node:child_process");
const { pathToFileURL } = require("node:url");

function titleText(text, url) {
  const title = (text || "").replace(/\s+/g, " ").trim();
  if (!title || title === url || /^https?:\/\//i.test(title) || title.length > 512) return null;
  return title;
}

// Nur bei einem echten Einfügen bzw. „Link kopieren“. Keine Seiten abrufen,
// keine Browserprofile durchsuchen. Nur die URL im Standardprofil nachschlagen.
function localTitle(url, home, config) {
  if (!/^https?:\/\/\S+$/i.test(url) || url.length > 8192) return null;
  let href;
  try { href = new URL(url).href; } catch { return null; }
  const roots = [
    path.join(config, "microsoft-edge"),
    path.join(config, "google-chrome"),
    path.join(home, ".var/app/com.google.Chrome/config/google-chrome"),
    path.join(home, ".var/app/com.microsoft.Edge/config/microsoft-edge"),
    path.join(config, "chromium")
  ];
  // A browser can store the page without the in-page anchor. Keep the
  // original URL (including its fragment and query) as the hyperlink.
  const hash = href.indexOf("#");
  const base = hash > 0 && !/^#(?:!|\/)/.test(href.slice(hash)) ? href.slice(0, hash) : null;
  let hit;
  for (const root of roots) {
    let db;
    try {
      const file = pathToFileURL(path.join(root, "Default", "History"));
      // Auch bei geöffnetem Browser weder Sperren noch Hilfsdateien anlegen.
      db = new (require("node:sqlite").DatabaseSync)(file.href + "?mode=ro&immutable=1", { readOnly: true });
      const find = db.prepare("SELECT title, CAST(last_visit_time AS REAL) AS last_visit_time FROM urls WHERE url = ? LIMIT 1");
      for (const key of base ? [href, base] : [href]) {
        const row = find.get(key);
        const title = titleText(row?.title, url);
        if (!title) continue;
        const exact = key === href;
        if (!hit || (exact && !hit.exact) || (exact === hit.exact && row.last_visit_time > hit.time))
          hit = { title, time: row.last_visit_time, exact };
        break;
      }
    } catch { /* Kein Profil, nicht lesbar oder gerade im Umbau. */ }
    finally { db?.close(); }
  }
  return hit?.title || null;
}

function linkFormats(url, title) {
  if (!title) return { "text/plain": url };
  const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return { "text/plain": title, "text/html": '<a href="' + esc(url) + '">' + esc(title) + '</a>' };
}

// Only called after a native paste of one URL. Send it through stdin so
// neither the browser history nor process arguments contain the pasted URL.
async function publicTitle(url) {
  if (typeof url !== "string" || url.length > 8192 || !URL.canParse(url)) return null;
  const target = new URL(url);
  if (target.protocol !== "https:" || target.username || target.password || target.port) return null;
  target.hash = "";
  return new Promise(resolve => {
    const child = execFile("/usr/bin/python3", ["-I", path.join(__dirname, "web_title.py")],
      { timeout: 3500, maxBuffer: 4096 }, (err, output) => resolve(err ? null : titleText(output, url)));
    child.stdin.on("error", () => {});
    child.stdin.end(target.href);
  });
}

module.exports = { titleText, localTitle, linkFormats, publicTitle };
