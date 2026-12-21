// Test the real navigation handlers without a Teams account or Office process.
const { app, protocol, BrowserWindow, shell, Menu } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const profile = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "teams-excel-"));
for (const key of ["userData", "sessionData", "home"]) app.setPath(key, profile);
app.on("quit", () => fs.rmSync(profile, { recursive: true, force: true }));
app.commandLine.appendSwitch("disable-background-networking");
process.argv.push("--test");
const browser = [];
shell.openExternal = async url => { browser.push(url); };
app.whenReady().then(() => protocol.handle("https", () =>
  new Response("<body>Test</body>", { headers: { "Content-Type": "text/html" } })));
const bin = path.join(profile, ".local/bin");
const output = path.join(bin, "args");
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(bin, "ms365"), '#!/bin/sh\nprintf "%s\\n" "$@" >> "${0%/*}/args"\n', { mode: 0o700 });
const sleep = n => new Promise(resolve => setTimeout(resolve, n));
async function until(check, label) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await sleep(25);
  }
  throw Error(label);
}
const workbook = "https://tenant.sharepoint.com/sites/Team/Plan%20%23%C3%A4.xlsx?d=a%2Bb&x=3";
const edit = "ms-excel:ofe|u|" + workbook;
const view = "ms-excel:ofv|u|" + workbook;
const args = () => fs.existsSync(output) ? fs.readFileSync(output, "utf8").trimEnd().split("\n") : [];
const { excelRequest } = require("../app/excel");
assert.deepEqual(excelRequest("MS-EXCEL:OFV%7Cu%7C" + encodeURIComponent(workbook)),
  { url: workbook, readOnly: true });
assert.equal(excelRequest("ms-excel:nft|u|" + workbook), null);
assert.equal(excelRequest("ms-excel:ofe|u|https%3A%2F%2F%FF"), null);
require("../app/main");
app.whenReady().then(async () => {
  let wc;
  const home = "https://teams.cloud.microsoft/";
  await until(() => (wc = BrowserWindow.getAllWindows().map(w => w.webContents)
    .find(w => w.getURL() === home && !w.isLoading())), "Teams fixture");
  const run = (action, url) => wc.executeJavaScript(`{ const url=${JSON.stringify(url)}; ${action}; true }`, true);
  await run("window.open(url)", edit);
  await until(() => args().length >= 3, "new window did not launch Excel");
  assert.deepEqual(args(), ["run", "excel", workbook]);
  await run("location.href=url", view);
  await until(() => args().length >= 7, "view did not launch Excel");
  await run('const f=document.createElement("iframe"); f.src=url; document.body.append(f)', edit);
  await until(() => args().length >= 10, "frame did not launch Excel");
  await run("window.open(url)", workbook);
  await until(() => browser.length, "ordinary browser link");
  for (const bad of ["file:///tmp/a.xlsx", "http://tenant.sharepoint.com/a.xlsx", "https://tenant.sharepoint.com.evil.invalid/a.xlsx",
    "https://user@tenant.sharepoint.com/a.xlsx", "https://tenant.sharepoint.com/a.exe", workbook + "|s|file:///tmp/x"]) {
    await run("window.open(url)", "ms-excel:ofe|u|" + bad);
  }
  await sleep(150);
  assert.equal(wc.getURL(), home);
  assert.deepEqual(browser, [workbook]);
  assert.deepEqual(args(), ["run", "excel", workbook, "run", "excel", "/r", workbook, "run", "excel", workbook]);
  let menu;
  const build = Menu.buildFromTemplate;
  try {
    Menu.buildFromTemplate = items => ({ popup() { menu = items; } });
    wc.emit("context-menu", {}, { linkURL: workbook });
  } finally { Menu.buildFromTemplate = build; }
  menu.find(item => item.label === "In Microsoft Excel öffnen").click();
  await until(() => args().length === 13, "Excel context menu");
  assert.deepEqual(args().slice(-3), ["run", "excel", workbook]);
  await run('const popup=window.open("about:blank"); popup.location.href=url', view);
  await until(() => args().length >= 17, "blank popup did not launch Excel");
  assert.deepEqual(args().slice(13), ["run", "excel", "/r", workbook]);
  await until(() => !BrowserWindow.getAllWindows().some(w => w.webContents.getURL() === "about:blank"),
    "blank popup left open");
  fs.unlinkSync(path.join(bin, "ms365"));
  await run("window.open(url)", edit);
  await until(() => browser.length === 2, "missing launcher fallback");
  assert.deepEqual(browser, [workbook, workbook]);
  await wc.loadURL("https://example.invalid/");
  await run("window.open(url)", edit);
  await run("location.href=url", view);
  await sleep(150);
  assert.deepEqual(browser, [workbook, workbook], "non-Teams origin triggered desktop fallback");
  console.log("OK - Excel edit, read-only, frame, popup, browser, invalid links, context menu, fallback and origin");
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
