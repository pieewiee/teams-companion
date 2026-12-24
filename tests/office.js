// Test the real navigation handlers without a Teams account or Office process.
const { app, protocol, BrowserWindow, shell, Menu } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const profile = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "teams-office-"));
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
const letter = "ms-word:ofe|u|https://tenant.sharepoint.com/sites/Team/Brief%20%C3%84.docx?web=1";
const args = () => fs.existsSync(output) ? fs.readFileSync(output, "utf8").trimEnd().split("\n") : [];
const { officeRequest, officeFile } = require("../app/office");
const site = "https://tenant.sharepoint.com/sites/Team/";
for (const [app, exts] of Object.entries({ word: "doc docx docm dot dotx dotm rtf", excel: "xls xlsx xlsm xlsb xlt xltx xltm csv",
  powerpoint: "ppt pptx pptm pps ppsx ppsm pot potx potm" }))
  for (const ext of exts.split(" ")) {
    const url = site + "a." + ext, link = `ms-${app}:ofe|u|${url}`;
    assert.equal(officeFile(url)?.link, link);
    assert.equal(officeRequest(link)?.link, link);
    for (const other of ["word", "excel", "powerpoint"]) if (other !== app) assert.equal(officeRequest(`ms-${other}:ofe|u|${url}`), null);
  }
assert.equal(officeRequest("MS-EXCEL:OFV%7Cu%7C" + encodeURIComponent(workbook)).link, view);
assert.equal(officeRequest("ms-excel:nft|u|" + workbook), null);
assert.equal(officeRequest("ms-excel:ofe|u|https%3A%2F%2F%FF"), null);
require("../app/main");
app.whenReady().then(async () => {
  let wc;
  const home = "https://teams.cloud.microsoft/";
  await until(() => (wc = BrowserWindow.getAllWindows().map(w => w.webContents)
    .find(w => w.getURL() === home && !w.isLoading())), "Teams fixture");
  const run = (action, url) => wc.executeJavaScript(`{ const url=${JSON.stringify(url)}; ${action}; true }`, true);
  await run("window.open(url)", edit);
  await until(() => args().length >= 2, "new window did not launch Excel");
  assert.deepEqual(args(), ["open-uri", edit]);
  await run("location.href=url", view);
  await until(() => args().length >= 4, "view did not launch Excel");
  await run('const f=document.createElement("iframe"); f.src=url; document.body.append(f)', letter);
  await until(() => args().length >= 6, "frame did not launch Word");
  await run("window.open(url)", workbook);
  await until(() => browser.length, "ordinary browser link");
  for (const bad of ["file:///tmp/a.xlsx", "http://tenant.sharepoint.com/a.xlsx", "https://tenant.sharepoint.com.evil.invalid/a.xlsx",
    "https://user@tenant.sharepoint.com/a.xlsx", "https://tenant.sharepoint.com/a.exe", workbook + "|s|file:///tmp/x"]) {
    await run("window.open(url)", "ms-excel:ofe|u|" + bad);
  }
  await sleep(150);
  assert.equal(wc.getURL(), home);
  assert.deepEqual(browser, [workbook]);
  assert.deepEqual(args(), ["open-uri", edit, "open-uri", view, "open-uri", letter]);
  let menu;
  const build = Menu.buildFromTemplate;
  try {
    Menu.buildFromTemplate = items => ({ popup() { menu = items; } });
    wc.emit("context-menu", {}, { linkURL: site + "Vortrag.pptx" });
  } finally { Menu.buildFromTemplate = build; }
  menu.find(item => item.label === "In Microsoft PowerPoint öffnen").click();
  await until(() => args().length === 8, "PowerPoint context menu");
  assert.deepEqual(args().slice(-2), ["open-uri", `ms-powerpoint:ofe|u|${site}Vortrag.pptx`]);
  await run('const popup=window.open("about:blank"); popup.location.href=url', view);
  await until(() => args().length >= 10, "blank popup did not launch Excel");
  assert.deepEqual(args().slice(8), ["open-uri", view]);
  await until(() => !BrowserWindow.getAllWindows().some(w => w.webContents.getURL() === "about:blank"),
    "blank popup left open");
  // An embedded page of someone else must not start Office on its own. Its popup requests carry no referrer.
  await run(`const f=document.createElement("iframe"); f.id="tab"; f.src="https://tab.invalid/"; document.body.append(f)`, "");
  let tab;
  await until(() => tab = wc.mainFrame.framesInSubtree.find(f => f.url === "https://tab.invalid/"), "embedded page");
  const { dialog } = require("electron"), asked = [];
  dialog.showMessageBox = async (_w, o) => { asked.push(o); return { response: asked.length === 1 ? 1 : 0 }; };
  const before = args().length;
  await tab.executeJavaScript(`window.open(${JSON.stringify(letter)}); true`, true);
  await until(() => asked.length === 1, "question before opening for an embedded page");
  await sleep(150);
  assert.equal(args().length, before, "opened without consent");
  await tab.executeJavaScript(`window.open(${JSON.stringify(letter)}); true`, true);
  await until(() => args().length === before + 2, "opened after consent");
  await run('document.getElementById("tab").remove()', "");
  await until(() => !wc.mainFrame.framesInSubtree.some(f => f.url === "https://tab.invalid/"), "embedded page removed");
  fs.unlinkSync(path.join(bin, "ms365"));
  await run("window.open(url)", edit);
  await until(() => browser.length === 2, "missing launcher fallback");
  assert.deepEqual(browser, [workbook, workbook]);
  await wc.loadURL("https://example.invalid/");
  await run("window.open(url)", edit);
  await run("location.href=url", view);
  await sleep(150);
  assert.deepEqual(browser, [workbook, workbook], "non-Teams origin triggered desktop fallback");
  console.log("OK - Word, Excel and PowerPoint: edit, read-only, frame, popup, browser, invalid links, context menu, fallback and origin");
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
