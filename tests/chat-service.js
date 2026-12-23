// Only private temporary filesystem endpoints. This test never loads Teams.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { chatControl, validate } = require("../app/chat-control");
const { chatService } = require("../app/chat-service");
const home = process.env.XDG_RUNTIME_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "tc-api-"));
const settings = path.join(home, "chat-access");
const dir = path.join(home, "teams-companion");
const file = path.join(dir, "chat.sock");

const chat_id = "19:abc@thread.v2", text = "Hello";
for (const r of [{ op: "draft", text }, { op: "send", text, chat_id }, { op: "status" },
  { op: "list", query: "Bob", limit: 3 }, { op: "draft", chat_id: "48:notes", text }]) assert(validate(r));
for (const r of [null, [], {}, { op: "send", text }, { op: "send", chat_id }, { op: "draft", text, send: true },
  { op: "draft", text: " " }, { op: "draft", text: "hello\0" }, { op: "draft", text: "\udaaa" },
  { op: "draft", text: "x".repeat(16001) }, { op: "send", chat_id, text, draft_id: "a".repeat(36) },
  { op: "send", text, chat_id: "19:abc/../../x@thread.v2" }, { op: "send", text, chat_id: "19:abc@thread.tacv2" },
  { op: "list", limit: 0 }, { op: "status", code: "func()" }, { op: "__proto__" }]) assert(!validate(r));

async function until(check) {
  for (let i = 0; i < 80; i++) {
    if (check()) return;
    await delay(15);
  }
  throw Error("socket state timeout");
}
async function request(...chunks) {
  const c = net.connect(file);
  await once(c, "connect");
  let response = "";
  c.setEncoding("utf8").on("data", data => { response += data; });
  const done = once(c, "end");
  for (const chunk of chunks) { c.write(chunk); await delay(2); }
  await done;
  return JSON.parse(response);
}
const control = chatControl({ windows: () => [] });
let service;
(async () => {
  service = chatService(settings, control, () => {});
  assert.equal(fs.existsSync(file), false, "opt-in only");
  const switchTo = i => service.menu().submenu[i].click();
  switchTo(1);
  await until(() => fs.existsSync(file));
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(await request('{"op":', '"status"}\n'), { mode: "draft", teams_ready: false, open_chats: 0 });
  assert.equal((await request("bad json\n")).error, "invalid_request");
  const send = JSON.stringify({ op: "send", text, chat_id }) + "\n";
  assert.equal((await request(send)).error, "draft_only");
  switchTo(2);
  assert.equal((await request(send)).error, "not_teams");
  const client = net.connect(file);
  await once(client, "connect");
  const done = once(client, "close");
  switchTo(0);
  await done;
  await until(() => !fs.existsSync(file));
  assert.equal(fs.readFileSync(settings, "utf8").trim(), "off");
  switchTo(1);
  await until(() => fs.existsSync(file));
  service.close();
  await until(() => !fs.existsSync(file));
  const target = path.join(home, "do-not-touch");
  fs.writeFileSync(target, text);
  fs.symlinkSync(target, file);
  service = chatService(settings, control, () => {});
  assert(fs.lstatSync(file).isSymbolicLink());
  assert.equal(fs.readFileSync(target, "utf8"), text);
  assert.match(service.menu().label, /nicht verfügbar/);
  console.log("OK – chat API validation, local-only permissions, access changes, disconnect and symlinks");
})().catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => { service?.close(); fs.rmSync(home, { force: true, recursive: true }); });
