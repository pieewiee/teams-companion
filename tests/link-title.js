// ELECTRON_RUN_AS_NODE=1 ~/.local/share/teams-app/electron/electron tests/link-title.js
const { DatabaseSync } = require("node:sqlite");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { localTitle, linkFormats, titleText } = require("../app/link-title");
const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "teams-links-"));
const config = path.join(home, ".config");
const link = "https://example.test/plan?q=1&n=2#abc";
const title = 'Plan <Q4> & "Start"';
function visit(root, name, when) {
  const dir = path.join(root, "Default");
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, "History"));
  db.exec("CREATE TABLE urls(url TEXT, title TEXT, last_visit_time INTEGER)");
  db.prepare("INSERT INTO urls VALUES(?,?,?)").run(link, name, when);
  db.close();
}
try {
  assert.equal(localTitle(link, home, config), null);
  visit(path.join(config, "microsoft-edge"), "Früher", 13300000000000000n);
  assert.equal(localTitle(link, home, config), "Früher");
  visit(path.join(home, ".var/app/com.google.Chrome/config/google-chrome"), title, 13400000000000000n);
  assert.equal(localTitle(link, home, config), title);
  assert.equal(localTitle(link.slice(0, -1), home, config), null);
  const base = link.split("#")[0];
  const db = new DatabaseSync(path.join(config, "microsoft-edge", "Default", "History"));
  db.prepare("INSERT INTO urls VALUES(?,?,?)").run(base, "Article", 13500000000000000n);
  db.close();
  assert.equal(localTitle(link, home, config), title);
  assert.equal(localTitle(base + "#section", home, config), "Article");
  assert.equal(localTitle(base + "#/other", home, config), null);
  assert.equal(localTitle(base.replace("q=1", "q=2") + "#section", home, config), null);
  assert.equal(titleText(link, link), null);
  const clip = linkFormats(link, title);
  assert.equal(clip["text/plain"], title);
  assert.equal(clip["text/html"], '<a href="https://example.test/plan?q=1&amp;n=2#abc">Plan &lt;Q4&gt; &amp; &quot;Start&quot;</a>');
  assert.deepEqual(linkFormats(link, null), { "text/plain": link });
  console.log("OK – Edge, Chrome, genaue URL, Titel, Sonderzeichen und Rückfall auf die Adresse");
} finally { fs.rmSync(home, { recursive: true, force: true }); }
