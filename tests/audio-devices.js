// Run through isolated.sh with a private PipeWire server.
const { audioPreferences, applications, headsetState } = require("../app/audio");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
assert.equal(process.env.PULSE_SERVER, "unix:" + process.env.HOME + "/run/pulse/native");
const sample = { index: 1, name: "bluez_input.mock", properties: { "device.form_factor": "headset" },
  volume: { mono: { value: 0 } }, mute: false };
const stream = { source: 1, properties: { "application.name": "teams-app" } };
assert.deepEqual(headsetState([sample], [stream]), { id: 1, muted: true });
assert.deepEqual(headsetState([{ ...sample, volume: { left: { value: 0 }, right: { value: 1 } } }], [stream]),
  { id: 1, muted: false });
for (const other of [{ ...stream, corked: true }, { ...stream, properties: { "application.name": "Other" } },
  { ...stream, properties: { ...stream.properties, "stream.capture.sink": "true" } }])
  assert.equal(headsetState([sample], [other]), null);
for (const other of [{ ...sample, name: "headset.monitor" }, { ...sample, name: "laptop", properties: {} },
  { ...sample, volume: {} }]) assert.equal(headsetState([other], [stream]), null);
assert.equal(headsetState([sample, { ...sample, index: 2 }], [stream, { ...stream, source: 2 }]), null);
const sleep = n => new Promise(r => setTimeout(r, n));
const pulse = (...args) => execFileSync("pactl", args).toString().trim();
const list = k => JSON.parse(pulse("-f", "json", "list", k));
const load = () => [
  pulse("load-module", "module-null-sink", "sink_name=Headset", "sink_properties=device.description=Headset"),
  pulse("load-module", "module-remap-source", "master=Base.monitor", "source_name=MicB", "source_properties=device.description=MicB")
];
const save = process.env.HOME + "/prefs.json";
let prefs = audioPreferences(save, () => {});
function verify(speaker, mic) {
  for (const [kind, target] of [["sink", speaker], ["source", mic]]) {
    const streams = list(kind === "sink" ? "sink-inputs" : "source-outputs"), devices = list(kind + "s");
    const active = streams.map(x => [x.properties["application.name"], devices.find(d => d.index === x[kind])?.name]);
    assert(active.some(([app, name]) => app === "teams-app" && name === target), JSON.stringify(active));
    assert(active.some(([app, name]) => kind === "sink" ? app === "Another" && name === "Base" :
      app === "teams-app" && name === "Base.monitor"));
  }
  assert.equal(pulse("get-default-sink"), "Base");
  assert.equal(pulse("get-default-source"), "MicA");
}
async function until(check) {
  for (let i = 0; i < 25; i++) {
    await sleep(120);
    try { check(); return; } catch (e) { if (i === 24) throw e; }
  }
}
(async () => {
  const ids = load();
  const pick = (key, label) => prefs.menu(key).submenu.find(o => o.label === label);
  await until(() => assert(pick("playback", "Headset") && pick("record", "MicB")));
  assert.equal(prefs.rotateMenu().checked, true);
  prefs.rotateMenu().click({ checked: false });
  verify("Base", "MicA");
  const apps = await applications();
  assert(apps.some(item => item.label.includes("Another")));
  assert(!apps.some(item => item.label.includes("teams-app")));
  pick("playback", "Headset").click();
  pick("record", "MicB").click();
  await until(() => verify("Headset", "MicB"));
  for (const id of ids) pulse("unload-module", id);
  await until(() => assert(prefs.menu("record").submenu.some(item => item.checked && item.label.includes("getrennt"))));
  load();
  await until(() => verify("Headset", "MicB"));
  prefs.close();
  prefs = audioPreferences(save, () => {});
  await until(() => assert(pick("playback", "Headset")?.checked && pick("record", "MicB")?.checked));
  assert.equal(prefs.rotateMenu().checked, false);
  prefs.rotateMenu().click({ checked: true });
  assert.equal(prefs.rotateMenu().checked, true);
  for (const key of ["playback", "record"]) prefs.menu(key).submenu[0].click();
  await until(() => verify("Base", "MicA"));
  console.log("OK – device choice, reconnect, saved settings, reset and monitor isolation");
})().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => prefs.close());
