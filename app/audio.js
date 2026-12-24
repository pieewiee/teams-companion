// PipeWire's PulseAudio interface exposes stable device names and stream serials.
// Never change the desktop default or move monitor streams to a microphone.
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { createInterface } = require("node:readline");
const fs = require("node:fs");
const run = promisify(execFile);
const pulse = async (...args) => (await run("pactl", args, { timeout: 2500, maxBuffer: 8 << 20 })).stdout.trim();
const list = async kind => JSON.parse(await pulse("-f", "json", "list", kind));
const ours = item => item.properties["application.name"] === "teams-app";
const choices = {
  playback: { devices: "sinks", streams: "sink-inputs", dest: "sink", command: "move-sink-input", label: "Lautsprecher" },
  record: { devices: "sources", streams: "source-outputs", dest: "source", command: "move-source-output", label: "Mikrofon" }
};
const isMic = source => !source.name.endsWith(".monitor") && source.properties["device.class"] !== "monitor";

// Follow the headset Teams is actually recording from. A Zone Vibe 100 on
// Bluetooth reports a hardware gain of exactly zero with mute still false.
// This is the configured input volume, never a measurement of speech/silence.
function headsetState(sources, streams) {
  const active = sources.filter(s => isMic(s) && streams.some(t => ours(t) && !t.corked &&
    t.source === s.index && t.properties["stream.capture.sink"] !== "true"));
  if (active.length !== 1) return null;
  const [source] = active;
  if (source.properties["device.form_factor"] !== "headset" && !source.name.startsWith("bluez_input.") &&
      !/headset/i.test(source.active_port || "")) return null;
  const levels = Object.values(source.volume || {});
  if (typeof source.mute !== "boolean" || !levels.length || levels.some(v => !Number.isInteger(v.value))) return null;
  return { id: source.index, muted: source.mute || levels.every(v => v.value === 0) };
}

function audioPreferences(file, changed) {
  let pref = {}, stopped = false, timer, observer, retry;
  try { pref = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
  const devices = { playback: [], record: [] };
  const pending = {};
  let receiver = null, lastMic = null, micTimer, revision = 0;
  function reportMic(next) {
    // Never carry permission to unmute over to another source, call or session.
    if (lastMic && next?.id !== lastMic.id) receiver?.(null);
    if (next && (lastMic?.id !== next.id || lastMic.muted !== next.muted)) receiver?.(next.muted);
    lastMic = next;
  }
  function scheduleMic() {
    clearTimeout(micTimer);
    const request = ++revision;
    if (stopped || !receiver || pref.rotateToMute === false) return;
    micTimer = setTimeout(async () => {
      let state = null;
      try { state = headsetState(...await Promise.all([list("sources"), list("source-outputs")])); } catch {}
      if (request === revision) reportMic(state);
    }, 50);
  }
  function followMic(send) {
    reportMic(null);
    receiver = send;
    scheduleMic();
  }
  function rotateMenu() {
    return { label: "Rotate to Mute (Mikrofonarm)", type: "checkbox", checked: pref.rotateToMute !== false,
      click(item) {
        pref.rotateToMute = item.checked;
        followMic(receiver);
        fs.writeFileSync(file, JSON.stringify(pref), { mode: 0o600 });
        changed();
      } };
  }
  async function refresh(key, reset = false, attempts = 2) {
    const preference = pref[key];
    const { devices: type, streams, dest, command } = choices[key];
    const found = await list(type);
    if (stopped || preference !== pref[key]) return;
    const available = found.filter(d => key !== "record" || isMic(d));
    const previous = devices[key];
    devices[key] = available.map(d => ({ name: d.name, label: d.description || d.name }));
    if (JSON.stringify(previous) !== JSON.stringify(devices[key])) changed();
    if (!pref[key] && !reset) return;
    const name = pref[key] || await pulse("get-default-" + dest);
    const device = available.find(d => d.name === name);
    if (!device) return; // Keep the preference while a headset or RDP device is away.
    for (const stream of await list(streams)) {
      if (!ours(stream) || device.index === stream[dest]) continue;
      if (key === "record" && (stream.properties["stream.capture.sink"] === "true" ||
        !available.some(d => d.index === stream.source))) continue;
      if (stopped || pref[key] !== preference) return;
      await pulse(command, String(stream.index), name).catch(() => {});
      // A new node can be listed before WirePlumber has finished linking it.
      if (attempts && !stopped && pref[key] === preference) {
        clearTimeout(pending[key]);
        pending[key] = setTimeout(() => {
          if (pref[key] === preference) refresh(key, reset, attempts - 1).catch(() => {});
        }, 650);
      }
    }
  }
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const key of Object.keys(choices)) refresh(key).catch(() => {});
    }, 250);
  };
  function watch() {
    schedule();
    scheduleMic();
    observer = spawn("pactl", ["subscribe"], { env: { ...process.env, LC_ALL: "C" }, stdio: ["ignore", "pipe", "ignore"] });
    observer.on("error", () => {});
    createInterface({ input: observer.stdout }).on("line", line => {
      if (stopped) return;
      if (/(new|remove)' on (sink|source)|change' on server/.test(line)) schedule();
      if (receiver && /' on source(-output)? #/.test(line)) scheduleMic();
    });
    observer.on("close", () => {
      if (stopped) return;
      ++revision;
      clearTimeout(micTimer);
      reportMic(null);
      retry = setTimeout(watch, 4000);
    });
  }
  watch();
  function menu(key) {
    const options = [{ name: "", label: "Systemstandard" }, ...devices[key]];
    if (pref[key] && !options.some(o => o.name === pref[key]))
      options.push({ name: pref[key], label: (pref[key + "Label"] || pref[key]) + " (getrennt)" });
    return { label: choices[key].label, submenu: options.map(o => ({
      label: o.label, type: "radio", checked: (pref[key] || "") === o.name,
      click() {
        pref[key] = o.name;
        pref[key + "Label"] = o.label;
        fs.writeFileSync(file, JSON.stringify(pref), { mode: 0o600 });
        changed();
        refresh(key, true).catch(() => {});
      }
    })) };
  }
  function close() {
    stopped = true;
    followMic(null);
    clearTimeout(timer);
    clearTimeout(retry);
    Object.values(pending).forEach(clearTimeout);
    observer?.kill();
  }
  return { menu, rotateMenu, followMic, close };
}

async function applications() {
  const inputs = await list("sink-inputs");
  return inputs.filter(i => !ours(i) && i.properties["application.name"] !== "Electron" && !i.corked && i.properties["media.role"] !== "event" &&
    !["kwin_wayland", "plasmashell"].includes(i.properties["application.process.binary"]) &&
    Number.isSafeInteger(i.index) && i.index > 0 && String(i.index) === String(i.properties["object.serial"]))
    .map(i => {
      const app = i.properties["application.name"] || i.properties["node.name"] || "Audio";
      const media = i.properties["media.name"];
      return { id: i.index, label: (media && media !== app ? app + " – " + media : app).slice(0, 90) };
    });
}

// One specific playback stream, never the default microphone. If the selected
// stream closes, PipeWire must destroy this recorder instead of redirecting it.
function capture(id, send, ended) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Invalid stream");
  const child = spawn("parec", ["--monitor-stream=" + id, "--property=node.dont-reconnect=true",
    "--property=node.dont-fallback=true", "--latency-msec=40", "--rate=48000", "--channels=2", "--format=s16le"],
    { stdio: ["ignore", "pipe", "ignore"] });
  let stopped = false, tail = Buffer.alloc(0);
  child.stdout.on("data", block => {
    if (stopped) return;
    const data = tail.length ? Buffer.concat([tail, block]) : block;
    const n = data.length - data.length % 4;
    tail = data.subarray(n);
    if (n) send(data.subarray(0, n));
  });
  child.on("error", () => {});
  child.once("close", () => { if (!stopped) ended(); });
  return () => { stopped = true; child.kill(); };
}

module.exports = { audioPreferences, applications, capture, headsetState };
