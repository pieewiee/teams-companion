// One newline-delimited JSON request per connection. Only local processes
// running as this desktop user can reach the socket. No TCP or HTTP listener.
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");

function privateDirectory(dir) {
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) throw Error("unsafe directory");
}

function chatService(settings, handle, changed) {
  const labels = { off: "Aus", draft: "Nur Entwürfe", send: "Entwürfe und expliziter Versand" };
  const clients = new Set();
  let mode = "off", server = null, failed = false;
  try {
    const saved = fs.readFileSync(settings, "utf8").trim();
    if (Object.hasOwn(labels, saved)) mode = saved;
  } catch {}

  function connection(socket) {
    if (mode === "off" || clients.size >= 12) return socket.destroy();
    const controller = new AbortController();
    clients.add(socket);
    socket.setTimeout(22000, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.on("close", () => { controller.abort(); clients.delete(socket); });
    const reply = result => { if (!socket.destroyed) socket.end(JSON.stringify(result) + "\n"); };
    let data = "", received = false;
    socket.setEncoding("utf8");
    socket.on("data", chunk => {
      if (received) return socket.destroy();
      data += chunk;
      if (data.length > 100000) return socket.destroy();
      if (!data.includes("\n")) return;
      received = true;
      let request;
      try { request = JSON.parse(data); } catch { return reply({ error: "invalid_request" }); }
      handle(request, controller.signal, mode).then(reply, () =>
        reply({ error: request?.op === "send" ? "submission_unknown" : "unavailable" }));
    });
  }
  function close() {
    for (const socket of clients) socket.destroy();
    server?.close();
    server = null;
  }
  function start() {
    if (mode === "off" || server) return;
    const root = process.env.XDG_RUNTIME_DIR || "/run/user/" + process.getuid();
    const dir = path.join(root, "teams-companion");
    const endpoint = path.join(dir, "chat.sock");
    const listener = server = net.createServer(connection);
    function unavailable() {
      if (listener !== server) return;
      close();
      failed = true;
      console.warn("Lokale Teams-Chatschnittstelle nicht verfügbar");
      changed();
    }
    function listen() {
      if (listener !== server) return;
      listener.on("error", unavailable);
      listener.listen(endpoint, () => {
        try { fs.chmodSync(endpoint, 0o600); } catch { unavailable(); }
      });
    }
    try {
      privateDirectory(root);
      fs.mkdirSync(dir, { mode: 0o700, recursive: true });
      privateDirectory(dir);
      const old = fs.lstatSync(endpoint, { throwIfNoEntry: false });
      if (!old) return listen();
      if (!old.isSocket() || old.uid !== process.getuid()) return unavailable();
      // An interrupted process can leave a stale pathname. Never remove a
      // working endpoint belonging to another running profile.
      const probe = net.connect(endpoint);
      probe.once("connect", () => { probe.destroy(); unavailable(); });
      probe.once("error", err => {
        if (listener !== server) return;
        try {
          if (err.code !== "ECONNREFUSED" || fs.lstatSync(endpoint).ino !== old.ino) return unavailable();
          fs.unlinkSync(endpoint);
          listen();
        } catch { unavailable(); }
      });
    } catch { unavailable(); }
  }
  function menu() {
    return { label: "Lokale Chatschnittstelle" + (failed ? " (nicht verfügbar)" : ""),
      submenu: Object.entries(labels).map(([key, label]) => ({
        label, type: "radio", checked: key === mode,
        click() {
          try { fs.writeFileSync(settings, key + "\n", { mode: 0o600 }); }
          catch { changed(); return; }
          if (key !== mode) for (const socket of clients) socket.destroy();
          mode = key;
          failed = false;
          if (mode === "off") close(); else start();
          changed();
        }
      })) };
  }
  start();
  return { close, menu };
}
module.exports = { chatService };
