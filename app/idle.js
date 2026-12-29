// Meldet, ob seit `ms` weder Tastatur noch Maus benutzt wurde. Chromium fragt unter Wayland die Leerlaufmeldung ab, die
// eine Videowiedergabe in irgendeinem Programm anhält. Teams hielte dich dann für anwesend. KWin kennt auch die reine
// Eingabepause (ext_idle_notifier_v1, Version 2), nur Chromium nutzt sie nicht. Fehlt sie, bleibt es bei Chromium.
const net = require("node:net"), path = require("node:path");

function watchIdle(ms, changed) {
  if (!process.env.XDG_RUNTIME_DIR) return;
  const sock = net.connect(path.resolve(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY || "wayland-0"));
  const u32 = (...n) => { const b = Buffer.alloc(4 * n.length); n.forEach((v, i) => b.writeUInt32LE(v, 4 * i)); return b; };
  const send = (object, opcode, body) => sock.write(Buffer.concat([u32(object, (8 + body.length) * 65536 + opcode), body]));
  const REGISTRY = 2, SEAT = 3, NOTIFIER = 4, NOTIFICATION = 5, ids = {};
  const bind = (name, version, id) => {
    const text = Buffer.alloc(Math.ceil((name.length + 1) / 4) * 4);
    text.write(name);
    send(REGISTRY, 0, Buffer.concat([u32(ids[name], name.length + 1), text, u32(version, id)]));
  };
  let buf = Buffer.alloc(0), bound = false;
  send(1, 1, u32(REGISTRY));                                           // wl_display.get_registry
  sock.on("data", data => {
    buf = Buffer.concat([buf, data]);
    for (let size; buf.length >= 8 && buf.length >= (size = buf.readUInt16LE(6)); buf = buf.subarray(size)) {
      if (size < 8) return sock.destroy();
      const object = buf.readUInt32LE(0), opcode = buf.readUInt16LE(4);
      if (object === REGISTRY && opcode === 0) {                       // global: Nummer, Name, Version
        const length = buf.readUInt32LE(12), name = buf.toString("utf8", 16, 15 + length);
        if (name !== "ext_idle_notifier_v1" || buf.readUInt32LE(size - 4) >= 2) ids[name] ??= buf.readUInt32LE(8);
      } else if (object === NOTIFICATION) changed(opcode === 0);       // idled, resumed
    }
    if (bound || !ids.wl_seat || !ids.ext_idle_notifier_v1) return;
    bound = true;
    bind("wl_seat", 1, SEAT); bind("ext_idle_notifier_v1", 2, NOTIFIER);
    send(NOTIFIER, 2, u32(NOTIFICATION, ms, SEAT));                    // get_input_idle_notification
    changed(false);
  });
  sock.on("error", () => {});
  sock.on("close", () => { if (bound) changed(null); });
  return sock;
}

module.exports = { watchIdle };
