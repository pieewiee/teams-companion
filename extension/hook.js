// Läuft im Seitenkontext von Teams: ersetzt die Browser-Benachrichtigungen durch Karten
// des Teams-Begleiters (unten rechts im Teams-Design). Klicks kommen zurück an Teams.
(() => {
  const Orig = window.Notification;
  if (!Orig || Orig.__tc) return;
  const live = new Map();

  const normT = (s) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();
  function viewingChatOf(title) {       // liest du genau diesen Chat gerade? dann keine Karte
    if (!document.hasFocus() || document.visibilityState !== "visible") return false;
    const t = normT(document.querySelector('[data-tid="chat-title"]')?.textContent);
    const w = normT(title);
    return !!t && !!w && (t === w || t.includes(w) || w.includes(t));
  }
  let seq = 0;
  const post = (m, transfer = []) => window.postMessage({ __tc: "from-page", ...m }, location.origin, transfer);

  // Fetch in Teams' page context. Start before Teams can revoke a blob URL.
  // Only the image crosses the bridge, never a URL for the companion to fetch.
  async function notificationIcon(src) {
    try {
      if (/^data:image\//i.test(src)) return src.length <= 6 * 1024 * 1024 ? src : null;
      const url = new URL(src, document.baseURI);
      if (!["blob:", "https:"].includes(url.protocol)) return null;
      const cdn = /(^|\.)(cdn\.office\.net|onecdn\.static\.microsoft|msftauthimages\.net)$/.test(url.hostname);
      const response = await fetch(url, { credentials: cdn ? "omit" : "include", signal: AbortSignal.timeout(3500) });
      if (!response.ok || +response.headers.get("content-length") > 4 * 1024 * 1024) return null;
      const blob = await response.blob();
      return blob.size <= 4 * 1024 * 1024 ? blob : null;
    } catch { return null; }
  }

  class TeamsNotification extends EventTarget {
    constructor(title, options) {
      super();
      const o = options || {};
      Object.assign(this, {
        title: String(title ?? ""), body: String(o.body ?? ""), icon: o.icon || "", tag: o.tag || "",
        data: o.data ?? null, requireInteraction: !!o.requireInteraction, silent: !!o.silent,
        badge: o.badge || "", image: o.image || "", renotify: !!o.renotify, dir: o.dir || "auto",
        lang: o.lang || "", timestamp: o.timestamp || Date.now(), vibrate: [], actions: [],
        onclick: null, onclose: null, onshow: null, onerror: null,
      });
      this.__id = "tc" + Date.now().toString(36) + "-" + seq++;
      this.__opts = o;
      if (this.tag) for (const [id, n] of live) if (n.tag === this.tag) { live.delete(id); post({ type: "close", id }); }
      if (viewingChatOf(this.title)) { setTimeout(() => this.__fire("close"), 0); return; }
      live.set(this.__id, this);
      const msg = { type: "notify", id: this.__id, title: this.title, body: this.body,
        tag: this.tag, requireInteraction: this.requireInteraction };
      if (!this.icon) { post(msg); return; }
      // A one-shot port keeps even slow photos paired with their own card.
      const { port1, port2 } = new MessageChannel();
      post(msg, [port2]);
      notificationIcon(this.icon).then(icon => {
        port1.postMessage(live.get(this.__id) === this ? icon : null);
        port1.close();
      });
    }
    close() { if (live.delete(this.__id)) { post({ type: "close", id: this.__id }); this.__fire("close"); } }
    __fire(type) {
      const ev = new Event(type, { cancelable: true });
      this.dispatchEvent(ev);
      const h = this["on" + type];
      if (typeof h === "function") { try { h.call(this, ev); } catch (e) { console.error(e); } }
    }
    // Edge selbst zeigt für Teams keine Benachrichtigungen (Richtlinie), Teams soll sie trotzdem senden
    static get permission() { return "granted"; }
    static requestPermission(cb) { if (typeof cb === "function") cb("granted"); return Promise.resolve("granted"); }
    static get maxActions() { return 0; }
  }
  TeamsNotification.__tc = true;

  // Antwort aus der Karte: Chat öffnen (wie Klick), nur senden wenn der richtige Chat offen
  // und das Eingabefeld leer ist (kein Entwurf), sonst nichts anfassen.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();
  async function sendReply(n, text) {
    const want = norm(n.title);
    if (!text.trim() || !want) return "leer";
    let seen = "";
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      const t = norm(document.querySelector('[data-tid="chat-title"]')?.textContent);
      const box = document.querySelector('[data-tid="ckeditor"][contenteditable="true"]');
      seen = t ? "anderer Chat offen" : "kein Chat offen";
      if (!t || !box || !(t === want || t.includes(want) || want.includes(t))) continue;
      if (norm(box.textContent)) return "Entwurf im Eingabefeld";
      // Teams' Editor nimmt Text nur als Einfügen an (execCommand wird ignoriert)
      const dt = new DataTransfer();
      dt.setData("text/plain", text);
      box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      await sleep(400);
      if (!norm(box.textContent)) return "Text nicht eingefügt";
      const btn = document.querySelector('button[data-tid="sendMessageCommands-send"]');
      if (!btn || btn.disabled || btn.getAttribute("aria-disabled") === "true") return "Senden-Knopf inaktiv";
      btn.click();
      await sleep(1500);
      return norm(document.querySelector('[data-tid="ckeditor"]')?.textContent) ? "nach Senden noch Text im Feld" : "ok";
    }
    return seen || "Zeitüberschreitung";
  }

  // Knopf im Teams-Fenster drücken (Anruf annehmen/ablehnen, Besprechung beitreten) – nur einen,
  // der in einem Bereich steht, der Anrufer bzw. Besprechung der Meldung nennt.
  async function pressButton(n, patterns) {
    const keys = [n.title, n.body].map(norm).filter((k) => k.length >= 4);
    for (let i = 0; i < 24; i++) {
      // Der Klick auf die Meldung kann die Vorschau bereits geöffnet haben.
      // Mikrofon und Kamera bestätigt der Benutzer dort selbst.
      if (patterns === JOIN && document.querySelector('[data-tid*="prejoin"],[data-tid="calling-pre-join-screen"],#hangup-main-btn')?.checkVisibility()) return true;
      const btns = Array.from(document.querySelectorAll('button, [role="button"]'));
      for (const re of patterns) for (const b of btns) {
        const label = [b.getAttribute("aria-label"), b.title, b.textContent].join(" ");
        if (!re.test(label) || b.disabled || b.getAttribute("aria-disabled") === "true") continue;
        if (patterns === JOIN && (/prejoin/i.test(b.dataset.tid || "") || /\b(join (a )?team|team beitreten)\b/i.test(label))) continue;
        let a = b, ok = false;
        for (let k = 0; k < 12 && a && a !== document.body && !ok; k++, a = a.parentElement)
          ok = keys.some((x) => norm(a.textContent).includes(x));
        if (ok) { b.click(); return true; }
      }
      await sleep(250);
    }
    return false;
  }
  const ACCEPT = [/(accept|annehmen).*(audio|ton)|audio.*(accept|annehmen)/i, /\b(accept|annehmen)\b/i];
  const VIDEO = [/(accept|annehmen).*video|video.*(accept|annehmen)/i];
  const DECLINE = [/\b(decline|ablehnen)\b/i];
  const JOIN = [/^\s*(join|beitreten|teilnehmen)\b/i, /\b(join|beitreten|teilnehmen)\b/i];

  // --- Teams' eigene Zusatzfenster (Anrufmonitor). Die Web-App zeichnet sie selbst in ein Fenster, das sie über
  // Document Picture-in-Picture anfordert. Electron kennt die Schnittstelle, zeigt aber kein Fenster; darum
  // öffnet sie hier ein leeres Fenster der App (main.js macht daraus ein schwebendes Fenster "tc-pip").
  if (window === top && window.documentPictureInPicture) {
    const ev = new EventTarget();
    let cur = null, onenter = null;
    const dim = (v, def) => Math.min(1200, Math.max(120, Math.round(Number(v)) || def));
    const api = {
      get window() { return cur && !cur.closed ? cur : null; },
      get onenter() { return onenter; },
      set onenter(f) { onenter = typeof f === "function" ? f : null; },
      async requestWindow(o) {
        if (api.window) cur.close();
        const pip = window.open("about:blank", "tc-pip", `popup,width=${dim(o && o.width, 400)},height=${dim(o && o.height, 300)}`);
        if (!pip) throw new DOMException("Picture-in-Picture window could not be opened", "NotAllowedError");
        cur = pip;
        pip.addEventListener("pagehide", () => { if (cur === pip) cur = null; });
        const e = new Event("enter");
        Object.defineProperty(e, "window", { value: pip, enumerable: true });
        ev.dispatchEvent(e);
        if (onenter) onenter.call(api, e);
        return pip;
      },
      addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev),
      dispatchEvent: ev.dispatchEvent.bind(ev),
    };
    try { Object.defineProperty(window, "documentPictureInPicture", { value: api, configurable: true, enumerable: true }); } catch {}
    window.addEventListener("pagehide", () => { if (api.window) cur.close(); });
  }

  // --- Bildschirmfreigabe: Beginn und Ende melden; Rahmen und Freigabeleiste zeigt main.js.
  // Teams arbeitet teils mit Kopien der Spur, darum zählen Original und Kopien; Ende ist, wenn keine mehr läuft.
  // Nur im freigebenden Frame arbeiten. Teams' eigene Schaltflächen haben Vorrang.
  // Keine Suche über Texte (z. B. Anruf starten statt laufende Kamera umschalten).
  const presenterIds = {
    mic: "microphone-button", camera: "video-button", sound: "share-system-audio-button",
    motion: "optimise-video-content", pause: "pause-screenshare-button", chat: "chat-button",
  };
  let presenting = false;
  let shared = [], sound = [], timer = 0, lastState = "", motion = null;
  const mutedHere = new Set();
  let systemAudio = null;
  function nativeControl(key) {
    const id = presenterIds[key];
    const matches = Array.from(document.querySelectorAll(`#${id},[data-tid="${id}"]`))
      .filter(b => b.matches('button,[role="button"],[role="switch"]') && b.getClientRects().length);
    return matches.length === 1 ? matches[0] : null;
  }
  function nativeState(b) {
    const state = b.getAttribute("data-state") || b.getAttribute("aria-pressed") || b.getAttribute("aria-checked");
    return { enabled: !b.disabled && b.getAttribute("aria-disabled") !== "true",
      on: /^(true|on|unmuted|enabled)$/i.test(state) ? true : /^(false|off|muted|disabled)$/i.test(state) ? false : null,
      title: (b.getAttribute("aria-label") || b.title || "").slice(0, 100) };
  }
  function updatePresenter(action) {
    if (!shared.length) return;
    const state = {};
    for (const key of Object.keys(presenterIds)) {
      const button = key === "sound" && window.__tcSound ? null : nativeControl(key);
      if (button && !(key === "sound" && mutedHere.size)) {
        if (key === action && nativeState(button).enabled) button.click();
        state[key] = nativeState(button);
      } else if (key === "motion") {
        const video = shared.filter(t => "contentHint" in t);
        if (!video.length) continue;
        if (action === key) {
          motion = video[0].contentHint === "motion" ? "detail" : "motion";
          for (const t of video) t.contentHint = motion;
        }
        state.motion = { enabled: true, on: video[0].contentHint === "motion", title: "Video für Bewegung optimieren (WebRTC)" };
      } else if (key === "sound") {
        // Nur den Systemton dieser Freigabe umschalten. Nie ein von Teams stumm
        // geschaltetes Mikrofon oder eine fremde Audiospur aktivieren.
        const live = sound.filter(t => t.readyState === "live");
        if (systemAudio) {
          state.sound = systemAudio.state();
          continue;
        }
        if (action === key) {
          const mute = live.some(t => t.enabled);
          for (const t of live) {
            if (mute && t.enabled) { mutedHere.add(t); t.enabled = false; }
            else if (!mute && mutedHere.delete(t)) t.enabled = true;
          }
        }
        state.sound = { enabled: live.some(t => t.enabled || mutedHere.has(t)), on: live.some(t => t.enabled),
          title: live.length ? "Computerton einschließen" : "Computerton nicht verfügbar" };
      }
    }
    window.__tcSound?.sync(state.sound);
    const next = JSON.stringify(state);
    if (action || next !== lastState) { lastState = next; post({ type: "presenter", state }); }
  }
  function watchShare(t, source) {
    if (shared.includes(t) || sound.includes(t) || t.readyState === "ended") return;
    const audio = t.kind === "audio";
    if (audio) {
      sound.push(t);
      if (mutedHere.has(source)) { mutedHere.add(t); t.enabled = false; }
    } else {
      shared.push(t);
      if (motion) t.contentHint = motion;
    }
    const end = () => {
      if (audio) {
        sound = sound.filter(x => x !== t);
        mutedHere.delete(t);
        if (!sound.length && systemAudio) systemAudio.close();
        return;
      }
      if (!shared.includes(t)) return;
      shared = shared.filter(x => x !== t);
      if (!shared.length) {
        if (stopRemoteSource) { stopRemoteSource(); stopRemoteSource = null; }
        clearInterval(timer); lastState = ""; motion = null;
        systemAudio?.close();
        systemAudio = null;
        for (const a of sound.slice()) a.stop();
        mutedHere.clear();
        if (window.__tcSound) {
          delete window.__tcSound.toggle;
          window.__tcSound.sync(null);
        }
        post({ type: "share", on: false });
      }
    };
    t.addEventListener("ended", end, { once: true });
    const stop = t.stop, clone = t.clone;
    t.stop = function () { try { end(); } catch {} return stop.apply(this, arguments); };
    t.clone = function () { const c = clone.apply(this, arguments); try { watchShare(c, t); } catch {} return c; };
  }
  // MediaStream.clone() kopiert die Spuren intern, ohne track.clone() aufzurufen.
  function watchStream(stream) {
    const clone = stream.clone;
    stream.clone = function () {
      const copy = clone.apply(this, arguments);
      const sources = this.getTracks();
      copy.getTracks().forEach((t, i) => {
        if (shared.includes(sources[i]) || sound.includes(sources[i])) watchShare(t, sources[i]);
      });
      watchStream(copy);
      return copy;
    };
  }
  // Teams and its clones keep one video track. The picker can replace the
  // reader without renegotiating the call or exposing the picker to viewers.
  let stopRemoteSource = null;
  function remoteStream(stream, source, geometry) {
    const output = new MediaStreamTrackGenerator({ kind: "video" });
    const writer = output.writable.getWriter();
    let current, last, closed = false, hold = false, switching = false, timestamp = -1;
    function frameForShare(frame, geometry) {
      const options = { timestamp: Math.max(timestamp + 1, frame.timestamp) };
      if (geometry?.w > 320 && geometry?.h > 240) {
        const r = frame.visibleRect;
        const even = x => Math.ceil(x / 2) * 2;
        const x = even(8 * r.width / geometry.w);
        const y = even(80 * r.height / geometry.h);
        const bottom = even(8 * r.height / geometry.h);
        const rect = { x: r.x + x, y: r.y + y, width: r.width - 2*x, height: r.height - y - bottom };
        Object.assign(options, { visibleRect: rect, displayWidth: rect.width, displayHeight: rect.height });
      }
      return new VideoFrame(frame, options);
    }
    function release(reader) {
      if (!reader) return;
      reader.source.stop();
      reader.pipe.cancel().catch(() => {});
    }
    function finish(reader) {
      if (reader !== current || closed) return;
      for (const t of shared.slice()) { t.stop(); t.dispatchEvent(new Event("ended")); }
    }
    async function pump(reader) {
      try {
        while (!closed && reader === current) {
          const { value: frame, done } = await reader.pipe.read();
          if (done) break;
          try {
            if (hold || closed || reader !== current) continue;
            const next = frameForShare(frame, reader.geometry);
            timestamp = next.timestamp;
            last?.close();
            last = next.clone();
            await writer.write(next);
          } finally { frame.close(); }
        }
      } catch { /* source lost or stopped */ }
      finally { finish(reader); }
    }
    function readerFor(track, geometry) {
      const processor = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 });
      return { source: track, geometry, pipe: processor.readable.getReader() };
    }
    function stop() {
      closed = true;
      release(current);
      last?.close(); last = null;
      writer.close().catch(() => {});
      if (window.__tcPresentation === controls) delete window.__tcPresentation;
    }
    const controls = {
      hold(value) { if (!switching) hold = value; },      // das Menü schließt nach dem Klick auf "wechseln"
      preview() {
        if (!last || closed) return null;
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = Math.min(480, Math.max(1, Math.round(320 * last.displayHeight / last.displayWidth)));
        canvas.getContext("2d").drawImage(last, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/jpeg", .78);
      },
      async switchSource() {
        if (closed || switching) return false;
        switching = true;
        hold = true;
        let extra, next;
        try {
          extra = await origGDM.call(navigator.mediaDevices, { video: true, audio: false });
          const track = extra.getVideoTracks()[0];
          if (closed || !track) return false;
          const geometry = window.__tcRemoteGeometry;
          window.__tcRemoteGeometry = null;
          next = readerFor(track, geometry);
          // Keep the previous source alive until the replacement delivers a frame.
          let timeout;
          const result = await Promise.race([next.pipe.read(), new Promise(resolve => {
            timeout = setTimeout(() => resolve(null), 6500);
          })]).finally(() => clearTimeout(timeout));
          if (!result?.value || closed) { result?.value?.close(); return false; }
          const frame = result.value;
          try {
            const first = frameForShare(frame, geometry);
            const size = { width: frame.displayWidth, height: frame.displayHeight, cropped: !!geometry };
            timestamp = first.timestamp;
            last?.close(); last = first.clone();
            await writer.write(first);
            if (closed) return false;
            const previous = current;
            current = next;
            release(previous);
            pump(next);
            return size;
          } finally { frame.close(); }
        } catch { return false; }
        finally {
          if (next && current !== next) release(next);
          for (const t of extra?.getTracks() || []) if (t !== current.source) t.stop();
          switching = false;
          hold = false;
        }
      }
    };
    current = readerFor(source, geometry);
    stopRemoteSource = stop;
    window.__tcPresentation = controls;
    output.contentHint = source.contentHint;
    stream.removeTrack(source);
    stream.addTrack(output);
    pump(current);
    return output;
  }
  const MD = window.MediaDevices && MediaDevices.prototype, origGDM = MD && MD.getDisplayMedia;
  // Teams kopiert die Spuren beim Start. Die Kopien bekommen durchgehend
  // dieselbe Web-Audio-Ausgabe, niemals die lokale Loopback-Spur.
  const startAudioBlock = window.AudioBufferSourceNode?.prototype.start;
  function prepareSystemAudio(stream, initial, plan) {
    const context = new AudioContext({ sampleRate: 48000 });
    const output = context.createMediaStreamDestination();
    // Continue sending actual zero samples when muted so a remote decoder
    // does not synthesize the last audible signal as packet loss concealment.
    const silence = context.createConstantSource();
    silence.offset.value = 0;
    silence.connect(output);
    silence.start();
    let input = null, node = null, closed = false, busy = false, error = false;
    function disconnect() {
      appId = null;
      if (input) input.enabled = false;
      if (!plan.key) { input?.stop(); input = null; }
      node?.disconnect();
      node = null;
    }
    function reserve(track) {
      track.enabled = false;
      input = track;
      track.addEventListener("ended", () => {
        if (input !== track) return;
        input = null;
        if (appSelected || closed) return;
        error = !!node;
        disconnect();
        updatePresenter();
      }, { once: true });
    }
    function connect() {
      node = context.createMediaStreamSource(new MediaStream([input]));
      node.connect(output);
      input.enabled = true;
    }
    // PCM from the chosen PulseAudio playback stream. Schedule short blocks
    // with limited lookahead. Disconnect the gain node immediately on mute.
    let appId = null, playAt = 0, appSelected = false;
    async function application(id) {
      if (closed || busy) return false;
      disconnect();
      appSelected = id !== null;
      if (appSelected) {
        await context.resume();
        if (closed) return false;
        node = context.createGain();
        node.connect(output);
        appId = id;
        playAt = 0;
      }
      error = false;
      updatePresenter();
      return true;
    }
    function samples(e) {
      if (closed || !appId || e.source !== window || e.data?.__tc !== "share-pcm" || e.data.id !== appId) return;
      const bytes = e.data.bytes;
      if (!(bytes instanceof Uint8Array) || bytes.length < 4 || bytes.length % 4 || bytes.length > 384000) return;
      const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
      if (playAt > context.currentTime + 0.25) return;
      const buffer = context.createBuffer(2, pcm.length / 2, 48000);
      for (let ch = 0; ch < 2; ch++) {
        const data = buffer.getChannelData(ch);
        for (let i = 0; i < data.length; i++) data[i] = pcm[2*i + ch] / 32768;
      }
      const block = context.createBufferSource();
      block.buffer = buffer;
      block.connect(node);
      if (playAt < context.currentTime) playAt = context.currentTime + 0.06;
      startAudioBlock.call(block, playAt);
      playAt += buffer.duration;
    }
    async function toggle(key) {
      if (closed || busy || (plan.key && key !== plan.key)) return;
      error = false;
      if (node) {
        disconnect();
        updatePresenter();
        return;
      }
      if (appSelected) return; // main.js öffnet nur die zuvor gewählte Anwendung.
      busy = true;
      updatePresenter();
      let extra;
      try {
        if (!input || input.readyState !== "live") {
          // Nur falls die ursprüngliche Quelle fehlt oder getrennt wurde.
          extra = await origGDM.call(navigator.mediaDevices, {
            video: true, systemAudio: "include",
            audio: { autoGainControl: false, noiseSuppression: false, echoCancellation: true, restrictOwnAudio: true }
          });
          for (const t of extra.getVideoTracks()) t.stop();
          const track = extra.getAudioTracks()[0];
          if (closed || !track || track.readyState !== "live") return;
          reserve(track);
        }
        await context.resume();
        if (!closed && input) connect();
      } catch {
        disconnect();
        if (!closed) diag("Computerton nicht verfügbar");
      } finally {
        for (const t of extra?.getTracks() || []) if (t !== input) t.stop();
        busy = false;
        error = !node;
        if (!closed) updatePresenter();
      }
    }
    function close() {
      if (closed) return;
      closed = true;
      disconnect();
      input?.stop();
      input = null;
      window.removeEventListener("message", samples);
      if (window.__tcSound.toggle === toggle) {
        delete window.__tcSound.toggle;
        delete window.__tcSound.application;
      }
      silence.stop();
      context.close().catch(() => {});
    }
    try {
      if (initial) {
        reserve(initial);
        if (plan.on) connect();
      }
      stream.addTrack(output.stream.getAudioTracks()[0]);
      window.__tcSound.toggle = toggle;
      window.__tcSound.application = application;
      window.addEventListener("message", samples);
    } catch (e) { close(); throw e; }
    return {
      close,
      state() {
        const on = !!node && !closed;
        return { enabled: !busy && !closed, prepared: input?.readyState === "live", on, busy, error, appId, appSelected,
          title: busy ? "Computerton wird verbunden …" : error ? "Computerton nicht verfügbar – erneut versuchen"
            : appSelected ? (appId ? "Anwendungston ausschalten" : "Anwendungston einschalten") : on ? "Computerton ausschalten" : "Computerton einschalten (gesamte Systemausgabe)" };
      }
    };
  }
  if (origGDM) MD.getDisplayMedia = function () {
    let args = arguments;
    const managed = window.__tcSound;
    const plan = {};
    function prepare(key, on) {
      if (shared.length || plan.key || !key) return false;
      plan.key = key;
      plan.on = on === true;
      return true;
    }
    if (managed) {
      // Auch bei reiner Videoanfrage eine stumme Spur von Anfang an mitgeben.
      if (!shared.length) managed.prepare = prepare;
      const opts = arguments[0] || {};
      args = [{ ...opts, systemAudio: "include", audio: {
        echoCancellation: true, ...opts.audio, noiseSuppression: false,
        autoGainControl: false, restrictOwnAudio: true
      } }];
    }
    return origGDM.apply(this, args).then((stream) => {
      // Vor jeder weiteren Verarbeitung abtrennen. Auch bei einem Fehler in
      // Web Audio darf kein ungedämpfter Computerton an Teams gelangen.
      let initial;
      if (managed) {
        for (const track of stream.getAudioTracks()) {
          track.enabled = false;
          stream.removeTrack(track);
          if (!initial && plan.key) initial = track;
          else track.stop();
        }
      }
      try {                                    // nie die Freigabe selbst gefährden
        let t = stream.getVideoTracks()[0];
        const geometry = window.__tcRemoteGeometry;
        window.__tcRemoteGeometry = null;
        if (t) {
          const first = !shared.length, set = t.getSettings();
          let cropped = false;
          if (first && window.__tcSound && window.MediaStreamTrackGenerator && window.MediaStreamTrackProcessor) {
            try { t = remoteStream(stream, t, geometry); cropped = !!geometry; }
            catch { diag("RDP: Videoausschnitt nicht verfügbar"); }
          }
          if (first && window.__tcSound) {
            try { systemAudio = prepareSystemAudio(stream, initial, plan); initial = null; }
            catch {
              window.__tcSound.toggle = () => updatePresenter("sound");
              diag("Nachträglicher Computerton nicht verfügbar");
            }
          }
          watchShare(t);
          for (const a of stream.getAudioTracks()) watchShare(a);
          diag("Systemton der Freigabe: " + (systemAudio?.state().on ? "ein" : "aus"));
          watchStream(stream);
          if (first) {
            post({ type: "share", on: true, cropped, width: set.width || 0, height: set.height || 0 });
            timer = setInterval(updatePresenter, 500);
            updatePresenter();
          }
        }
      } catch {} finally { initial?.stop(); }
      return stream;
    }).finally(() => {
      if (managed?.prepare === prepare) delete managed.prepare;
    });
  };

  window.addEventListener("message", (e) => {
    const d = e.data;
    if (e.source !== window || !d || d.__tc !== "to-page") return;
    if (d.type === "presenting") { presenting = !!d.on; return; }
    if (d.type === "presenter") { updatePresenter(d.action); return; }
    if (d.type === "share-stop") {             // "Präsentation beenden" in der Freigabeleiste
      for (const t of shared.slice()) { try { t.stop(); t.dispatchEvent(new Event("ended")); } catch {} }
      return;
    }
    const n = live.get(d.id);
    if (!n) return;
    if (d.type === "shown") n.__fire("show");
    else if (d.type === "action") {
      live.delete(d.id);
      if (d.action === "reply") {
        n.__fire("click");
        sendReply(n, d.text || "").catch((err) => "Fehler: " + err).then((r) => {
          post({ type: "reply-result", id: d.id, ok: r === "ok", reason: String(r) });
          n.__fire("close");
        });
        return;
      }
      if (d.action === "decline") { pressButton(n, DECLINE).finally(() => n.__fire("close")); return; }
      const press = { accept: ACCEPT, video: VIDEO, join: JOIN }[d.action];
      if (press || d.action === "click") n.__fire("click");
      if (press) { pressButton(n, press).finally(() => n.__fire("close")); return; }
      n.__fire("close");
    } else if (d.type === "fallback") {           // Begleiter nicht erreichbar: normale Benachrichtigung
      live.delete(d.id);
      try {
        const real = new Orig(n.title, n.__opts);
        real.onclick = () => n.__fire("click");
        real.onclose = () => n.__fire("close");
        n.close = () => real.close();
      } catch {}
    }
  });

  // Nur das Hauptfenster spielt Benachrichtigungen. Die sekundären Fenster bekommen
  // dieselben Meldungen manchmal mehrere Sekunden später und mit einer neuen Blob-URL.
  const secondary = !!window.__tcSecondary;
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (!(this instanceof HTMLAudioElement) || this.srcObject || this.loop || this.controls) return origPlay.call(this);
    const src = this.currentSrc || this.src || "";
    const notification = /notification|notify|new[_-]?message|chat[_-]?message/i.test(src) ||
      (/^blob:/.test(src) && (!this.isConnected || this.duration < 4) && !(this.duration >= 4));
    if (notification && (secondary || presenting || shared.length)) return Promise.resolve();
    if (!notification || !navigator.locks) return origPlay.call(this);
    return new Promise((res, rej) => navigator.locks.request("tc-sound", { ifAvailable: true }, (lock) => {
      post({ type: "diag", text: "Ton " + src.split("/").pop().slice(0, 50) + (lock ? " gespielt" : " doppelt, übersprungen") });
      if (!lock) return res();
      origPlay.call(this).then(res, rej);
      return sleep(450);                 // Echos im Hauptfenster abfangen
    }).catch(rej));
  };

  // Gespräch erkennen: Audio fließt über eine WebRTC-Verbindung (RTP-Bytes wachsen). Teams lässt die
  // Verbindung nach dem Auflegen offen, daher zählt nur der Datenfluss; Ende nach 8 s ohne Audio.
  window.__tcVer = "1.7";
  window.__tcInCall = false;
  const diag = (text) => post({ type: "diag", text });
  const OrigPC = window.RTCPeerConnection;
  if (OrigPC) {
    const pcs = new Map();             // pc -> {n, bytes}
    let pcSeq = 0, inCall = false, lastFlow = 0, lastReport = 0, rx = 0, tx = 0;
    const check = async () => {
      let flow = false;
      for (const [pc, info] of pcs) {
        if (pc.connectionState === "closed") { pcs.delete(pc); continue; }
        let r = 0, t = 0;
        try {
          (await pc.getStats()).forEach((x) => {
            if (x.kind !== "audio") return;
            if (x.type === "inbound-rtp") r += x.bytesReceived || 0;
            if (x.type === "outbound-rtp") t += x.bytesSent || 0;
          });
        } catch { continue; }
        if (r + t > info.bytes) flow = true;
        if (inCall) { rx += Math.max(0, r - info.r); tx += Math.max(0, t - info.t); }
        info.bytes = r + t; info.r = r; info.t = t;
      }
      const now = Date.now();
      if (flow) lastFlow = now;
      const next = now - lastFlow < 8000;
      if (next !== inCall) {
        inCall = window.__tcInCall = next;
        diag(next ? "Gespräch: Audio fließt" : "Gespräch: seit 8 s kein Audio mehr");
        post({ type: "call", active: next });
        rx = tx = 0; lastReport = now;
      } else if (inCall && now - lastReport > 10000) {   // zeigt u. a., ob das Mikrofon sendet
        diag(`Gespräch läuft: Audio empfangen ${(rx / 1024).toFixed(0)} kB, gesendet ${(tx / 1024).toFixed(0)} kB (10 s)`);
        rx = tx = 0; lastReport = now;
      }
    };
    window.RTCPeerConnection = window.webkitRTCPeerConnection = new Proxy(OrigPC, {
      construct(T, args, nt) {
        const pc = Reflect.construct(T, args, nt);
        const n = ++pcSeq;
        pcs.set(pc, { n, bytes: 0, r: 0, t: 0 });
        pc.addEventListener("connectionstatechange", () => diag(`WebRTC #${n}: ${pc.connectionState}`));
        return pc;
      },
    });
    setInterval(() => { if (pcs.size || inCall) check(); }, 2000);
  }

  // Kurze Web-Audio-Töne (Teams spielt manche Hinweistöne so) ebenfalls nur in einem Fenster:
  // Zeitstempel im localStorage gilt für alle Fenster derselben Herkunft (start() muss synchron bleiben).
  if (window.AudioBufferSourceNode) {
    const origStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...a) {
      const d = this.buffer ? this.buffer.duration : 0;
      if (d > 0 && d < 4 && !this.loop && !window.__tcInCall) {
        if (presenting || shared.length) return;
        if (secondary && !document.querySelector("#hangup-main-btn,[data-tid=hangup-main-btn]")) return;
        let last = 0;
        try { last = +localStorage.getItem("tc-webaudio") || 0; } catch {}
        if (Date.now() - last < 2000) { diag(`Web-Audio-Ton ${d.toFixed(1)} s doppelt, übersprungen`); return; }
        try { localStorage.setItem("tc-webaudio", String(Date.now())); } catch {}
        diag(`Web-Audio-Ton ${d.toFixed(1)} s gespielt`);
      }
      return origStart.apply(this, a);
    };
  }

  // Mikrofon-Diagnose: welche Geräte Teams öffnet, Fehler, und wann eine Audiospur endet/stumm wird
  const md = navigator.mediaDevices;
  if (md && md.getUserMedia) {
    const origGUM = md.getUserMedia.bind(md);
    md.getUserMedia = (c) => origGUM(c).then((stream) => {
      stream.getAudioTracks().forEach((tr) => {
        diag(`Mikrofon geöffnet: „${tr.label}“${tr.muted ? " (stumm vom System)" : ""}`);
        tr.addEventListener("ended", () => diag(`Mikrofon-Spur beendet: „${tr.label}“`));
        tr.addEventListener("mute", () => diag(`Mikrofon liefert nichts mehr (mute): „${tr.label}“`));
        tr.addEventListener("unmute", () => diag(`Mikrofon liefert wieder: „${tr.label}“`));
      });
      return stream;
    }, (e) => { if (c && c.audio) diag(`Mikrofon-Fehler: ${e.name}: ${e.message}`); throw e; });
  }

  window.Notification = TeamsNotification;
  if (window.ServiceWorkerRegistration) {
    ServiceWorkerRegistration.prototype.showNotification = function (title, options) {
      new TeamsNotification(title, options);
      return Promise.resolve();
    };
  }
})();
