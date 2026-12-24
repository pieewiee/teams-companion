// Fügt Teams im Browser die Pop-out-Funktionen des Desktop-Clients hinzu.
(() => {
  const { chatRow, chatId, chatIdOf, selectedRow, openThread } = teamsChatDOM();
  let isPopout = false, isCallWindow = false, pendingCall = false;
  let canPopout = false;
  let lastChat = null, lastChatAt = 0;
  const diag = (t) => chrome.runtime.sendMessage({ type: "diag", text: t }, () => void chrome.runtime.lastError);

  // Ein ausgeklappter Chat darf selbst ein Anruffenster öffnen. Nur im
  // Anruffenster muss der an Teams weitergereichte Klick ungehindert ankommen.
  chrome.runtime.sendMessage({ type: "popout-info" }, (r) => {
    // The full-size companion chat beside an incoming call is also a spare
    // (popout: true), but has no assigned thread and needs its own controls.
    canPopout = !r?.popout || (chrome.runtime.id === "teams-app" && !r.chat && !r.dedicated);
    addHeaderButton();
    if (!r?.popout) return;
    isPopout = true;
    isCallWindow = r.dedicated ?? !!(r.url || r.call);
    checkReady();
    if (r.navigate) location.replace(r.url || "https://teams.microsoft.com/l/chat/" + r.chat + "/conversations");
    else if (r.call) { pendingCall = true; startCall(r.call, r.chat); }
  });

  // Outlook-Kalender im iframe. Vor Teams verarbeiten, sonst tritt auch das Hauptfenster bei.
  window.addEventListener("message", e => {
    if (isCallWindow) return;
    let d = e.data;
    if (typeof d === "string") {
      if (!d.includes("meeting.joinMeeting")) return;
      try { d = JSON.parse(d); } catch { return; }
    }
    if (d?.func !== "meeting.joinMeeting") return;
    const url = teamsCallLink(d.args?.[0]?.joinWebUrl);
    if (!url) return;
    e.stopImmediatePropagation();
    chrome.runtime.sendMessage({ type: "popout", url });
  }, true);

  const controls = {
    audio: ["default-chat-call-audio-button", "chat-call-audio-button", "dropdown-audio-call-primary-btn",
            "dropdown-audio-call-btn", "inline-chat-audio-call-button"],
    video: ["default-chat-call-video-button", "chat-call-video-button", "dropdown-video-call-btn", "inline-chat-video-call-button"],
    join: ["chat-join-button", "call-join-button"],
  };
  const selector = names => names.map(name => '[data-tid="' + name + '"]').join(",");
  const callButtons = selector(Object.values(controls).flat());
  const more = '[data-tid="dropdown-calling-toggle-more-options-btn"]';
  const disabled = b => b.disabled || b.getAttribute("aria-disabled") === "true";
  function menuKind(item) {
    const label = (item?.textContent || "").trim();
    if (/^(video ?call|videoanruf)\b/i.test(label)) return "video";
    if (/^(audio ?call|audioanruf)\b/i.test(label)) return "audio";
  }
  function callChat(button) {
    const row = button.closest(chatRow);
    if (row) return chatIdOf(row);
    // Keine Nummern, Kontaktkarten oder Beiträge mit dem offenen Chat verwechseln.
    if (button.closest('[data-mid],[role="dialog"],[role="listitem"]')) return null;
    const pane = button.closest("[data-track-thread-id]");
    if (pane) return chatId(pane.dataset.trackThreadId);
    const selected = selectedRow();
    const threads = new Set([...document.querySelectorAll("[data-track-thread-id]")]
      .filter(x => !x.closest(chatRow) && x.checkVisibility()).map(x => chatId(x.dataset.trackThreadId)).filter(Boolean));
    if (selected) threads.add(selected);
    return threads.size === 1 ? [...threads][0] : null;
  }

  let menuOpened = 0;
  function routeClick(e) {
    if (isCallWindow || !e.target.closest || e.defaultPrevented) return;
    const link = e.target.closest('a[href],:is(button,[role="button"],[role="menuitem"]):is([data-join-web-url],[data-join-url],[data-meeting-url])');
    if (link) {
      if (disabled(link)) return;
      const url = teamsCallLink(link.href) || teamsCallLink(link.dataset.joinWebUrl || link.dataset.joinUrl || link.dataset.meetingUrl);
      if (url) {
        e.preventDefault(); e.stopImmediatePropagation();
        chrome.runtime.sendMessage({ type: "popout", url });
        return;
      }
    }
    if (e.type !== "click") return;
    const inMenu = Date.now() - menuOpened < 15000;
    menuOpened = e.target.closest(more) ? Date.now() : 0;
    const item = e.target.closest('[role="menuitem"]');
    const button = e.target.closest(callButtons) || (inMenu && item);
    if (!button || disabled(button)) return;
    const kind = Object.keys(controls).find(k => controls[k].includes(button.dataset.tid)) || menuKind(item);
    const chat = kind && callChat(button);
    if (!chat) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (item) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    chrome.runtime.sendMessage({ type: "popout", chat, call: kind });
  }
  window.addEventListener("click", routeClick, true);
  window.addEventListener("auxclick", e => { if (e.button === 1) routeClick(e); }, true);

  // Wer im neuen Fenster selbst aktiv wird, übernimmt. Ein noch ladender
  // Knopf darf dann nicht später ein zweites Mal oder im falschen Chat wählen.
  function finishCallRequest() {
    pendingCall = false;
    chrome.runtime.sendMessage({ type: "popout-call-done" });
  }
  for (const type of ["pointerdown", "keydown"])
    window.addEventListener(type, e => { if (pendingCall && e.isTrusted) finishCallRequest(); }, true);

  // Erst bei eindeutig passendem Chat auslösen. "Beitreten" ist weder ein
  // neuer Anruf noch die Bestätigung von Mikrofon/Kamera in der Vorschau.
  async function startCall(kind, chat) {
    if (!controls[kind] || !chat) return;
    const buttons = selector(controls[kind]);
    let expanded = false, matched = false;
    for (let i = 0; i < 240; i++) {
      if (!pendingCall) return;
      if (wasCalling || wasPreview) return finishCallRequest();
      if (threadMatches(chat)) {
        matched = true;
        const ready = b => !disabled(b) && b.checkVisibility() && callChat(b) === chat;
        const b = [...document.querySelectorAll(buttons)].find(ready) ||
          (expanded && [...document.querySelectorAll('[role="menuitem"]')].find(x => ready(x) && menuKind(x) === kind));
        if (b) {
          finishCallRequest();
          b.click();
          return;
        }
        const toggle = !expanded && kind !== "join" && document.querySelector(more);
        if (toggle && ready(toggle)) { expanded = true; toggle.click(); }
      } else if (matched) break;
      await new Promise(r => setTimeout(r, 80));
    }
    finishCallRequest();
    diag("Anruf-Fenster: Kein passender Knopf im Zielchat");
  }

  // --- Reservefenster: Chat ohne Neuladen öffnen (Eintrag in der Liste anklicken); steht er dort nicht,
  // per Direktlink laden – den Anruf-Auftrag holt sich dann die neu geladene Seite.
  const threadMatches = chat => openThread() === chat;
  chrome.runtime.onMessage.addListener(async (m) => {
    if (m.type !== "open-chat" || window !== top) return;
    if (!m.sync) {
      isCallWindow = pendingCall = !!m.call;
      canPopout = false;
      addHeaderButton();
    }
    const ready = () => (openThread() || (!m.call && selectedRow())) === m.chat;
    const alreadyOpen = ready();
    const item = alreadyOpen ? null : [...document.querySelectorAll(chatRow)].find((x) => chatIdOf(x) === m.chat);
    if (item) item.click();
    if (m.sync) return;                    // nur mitlaufen: das Reservefenster zeigt vorab den Chat des Hauptfensters
    let open = false;
    for (let t = 0; !open && t < (item ? 4000 : 50); t += 50) {
      open = ready();
      if (!open) await new Promise((r) => setTimeout(r, 50));
    }
    chrome.runtime.sendMessage({ type: "popout-shown" });
    if (m.call && !pendingCall) return;
    if (!open) {
      diag("Reservefenster: Chat nicht in der Liste, lade per Direktlink");
      location.replace(location.origin + "/l/chat/" + m.chat + "/conversations");
    } else if (m.call) {
      if (!alreadyOpen) await new Promise((r) => setTimeout(r, 150));        // Kopfzeile des neuen Chats stehen lassen
      startCall(m.call, m.chat);
    }
  });

  function selectedChat() {
    return selectedRow() || openThread() ||
      chatIdOf(document.querySelector('[data-item-type="chat"][tabindex="0"]'));
  }
  function popout(chat) {
    if (chat) chrome.runtime.sendMessage({ type: "popout", chat });
  }

  // --- Doppelklick auf einen Chat in der Liste
  document.addEventListener("dblclick", (e) => {
    if (!canPopout || e.button !== 0 || e.target.closest?.('button,[role="button"],[role="menuitem"],input')) return;
    const chat = chatIdOf(e.target);
    if (chat) { e.preventDefault(); e.stopPropagation(); popout(chat); }
  }, true);

  // Teams puts message actions in a separate portal. Its zero-delay React
  // mouseleave easily closes the toolbar on the way to a reaction. Only
  // defer exits near the open toolbar, without covering links in other rows.
  const MESSAGE = '[data-tid="chat-pane-message"][data-mid]';
  const ACTIONS = '[data-tid="message-actions-container"]';
  const HOVER_PART = MESSAGE + ", " + ACTIONS + ", [data-safe-zone]";
  function toolbarFor(part) {
    if (!part) return null;
    if (part.matches(ACTIONS)) return part;
    const bar = part.matches(MESSAGE) ? document.getElementById(part.dataset.mid + "-popover-surface")
                                     : part.nextElementSibling;  // Fluent's SVG safe zone
    return bar?.matches(ACTIONS) ? bar : null;
  }
  function nearBar(rect, e) {
    return rect.width && rect.height && e.clientX >= rect.left - 24 && e.clientX <= rect.right + 24 &&
      e.clientY >= rect.top - 16 && e.clientY <= rect.bottom + 16;
  }

  let pendingExit = null;
  function finishExit(to = null) {
    if (!pendingExit) return;
    const { timer, from, bar, point } = pendingExit;
    pendingExit = null;
    clearTimeout(timer);
    document.removeEventListener("mousemove", followExit, true);
    if (!bar.isConnected || toolbarFor(to?.closest(HOVER_PART)) === bar) return;
    // React derives both leave and enter from mouseout. Pass the current
    // destination so a deliberate switch still activates the right row.
    const source = from.isConnected ? from : bar;  // an icon may have been replaced
    source.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, composed: true,
      relatedTarget: to?.isConnected ? to : null, clientX: point.clientX, clientY: point.clientY }));
  }
  function followExit(e) {
    if (!e.isTrusted) return;
    pendingExit.point = e;
    if (!nearBar(pendingExit.rect, e)) finishExit(e.target);
  }
  document.addEventListener("mouseout", e => {
    if (!e.isTrusted) return;
    const to = e.relatedTarget;
    if (!to || e.buttons) { finishExit(); return; }
    if (pendingExit && !pendingExit.bar.isConnected) finishExit();
    if (pendingExit) {
      // Crossing a sliver of the row above must not open a second toolbar.
      const row = to.closest?.(MESSAGE);
      if (row && !row.contains(e.target) && toolbarFor(row) !== pendingExit.bar) e.stopPropagation();
      return;
    }
    const part = e.target.closest?.(HOVER_PART);
    if (!part || part.contains(to)) return;
    const bar = toolbarFor(part);
    if (!bar || toolbarFor(to.closest?.(HOVER_PART)) === bar) return;
    const rect = bar.getBoundingClientRect();
    if (!nearBar(rect, e)) return;
    e.stopPropagation();
    const exit = { from: e.target, bar, rect, point: e, to };
    exit.timer = setTimeout(() => finishExit(exit.to), 280);
    pendingExit = exit;
    document.addEventListener("mousemove", followExit, true);
  }, true);
  document.addEventListener("mouseover", e => {
    if (!pendingExit || !e.isTrusted) return;
    pendingExit.to = e.target;
    const part = e.target.closest?.(HOVER_PART);
    if (toolbarFor(part) === pendingExit.bar) finishExit(e.target);
    else if (part?.matches(MESSAGE) && !part.contains(e.relatedTarget)) e.stopPropagation();
  }, true);
  for (const type of ["pointerdown", "keydown", "scroll", "blur"]) {
    window.addEventListener(type, () => finishExit(), true);
  }

  // Fluent renders the menu in a portal outside the row. Remember the target
  // of the gesture, including keyboard activation and the chat header menu.
  const testId = id => '[data-tid="' + id + '"],[data-testid="' + id + '"]';
  const headerMore = testId("chat-header-more-menu-trigger");
  const popoutLabel = () => /^de\b/i.test(document.documentElement.lang || navigator.language)
    ? "Chat in neuem Fenster öffnen" : "Pop out chat";
  function remember(e) {
    if (!canPopout || e.target.closest?.('[role="menu"]')) return;
    lastChat = e.target.closest?.(headerMore) ? selectedChat() : chatIdOf(e.target);
    lastChatAt = Date.now();
  }
  for (const event of ["pointerdown", "contextmenu", "click"]) document.addEventListener(event, remember, true);
  document.addEventListener("keydown", e => {
    if (["ContextMenu", "Enter", " "].includes(e.key) || (e.shiftKey && e.key === "F10")) remember(e);
  }, true);

  const chatMenuActions = ["copy-chat-to-link-menu-item", "chat-header-copy-link-to-chat",
    "hide-chat-menu-item", "leave-chat-menu-item", "hide-chat-header-item", "mute-chat-header-item",
    "chat-manage-apps-menu-item"].map(testId).join(",");
  const nativePopout = ["open-in-pop-out-menu-item", "chat-header-popout-chat", "btn-chat-popout"].map(testId).join(",");
  function addMenuItem(menu) {
    const old = menu.querySelector("[data-tc-popout]");
    if (!canPopout || menu.querySelector(nativePopout)) { old?.remove(); return; }
    if (!lastChat || Date.now() - lastChatAt > 4000) return;
    const first = menu.querySelector('[role="menuitem"]:not([data-tc-popout],[disabled],[aria-disabled="true"])');
    if (!first || (!menu.querySelector(chatMenuActions) &&
      !/copy (?:chat )?link|link (?:zum chat )?kopieren|hide chat|chat ausblenden/i.test(menu.textContent))) return;
    if (old?.dataset.tcPopout === lastChat) return;
    old?.remove();
    const chat = lastChat;
    const item = document.createElement("div");
    item.className = first.className;
    item.setAttribute("role", "menuitem");
    item.tabIndex = 0;
    item.dataset.tcPopout = chat;
    const glyph = document.createElement("span"), text = document.createElement("span");
    glyph.className = first.querySelector(".fui-MenuItem__icon")?.className || "";
    if (!glyph.className) glyph.style.marginInlineEnd = "8px";
    glyph.append(icon());
    text.className = first.querySelector(".fui-MenuItem__content")?.className || "";
    text.textContent = popoutLabel();
    item.append(glyph, text);
    function choose(e) {
      e.preventDefault(); e.stopImmediatePropagation();
      popout(chat);
      item.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    }
    item.addEventListener("click", choose);
    item.addEventListener("keydown", e => { if (!e.repeat && (e.key === "Enter" || e.key === " ")) choose(e); });
    first.before(item);
  }

  // Teams changes the accessible name when the details pane is open. Prefer
  // stable IDs, including the overflow menu in narrow layouts. Never inherit
  // Teams' original action, disabled state, IDs or aria-controls.
  const headerAnchors = [testId("chat-info-pane-button"), testId("chat-header-find-in-chat-search"), headerMore,
    testId("chat-header-participant-button"),
    'button[aria-label*="chat details" i],button[aria-label*="Chatdetails" i]'];
  const headerSelector = headerAnchors.join(",");
  const visible = el => el.checkVisibility({ visibilityProperty: true });
  function addHeaderButton() {
    const old = document.querySelector("[data-tc-popout-btn]");
    if (!canPopout) { old?.remove(); return; }
    const next = old?.nextElementSibling;
    if (next?.matches(headerSelector) && visible(old) && visible(next)) return;
    let ref;
    for (const anchor of headerAnchors) {
      ref = [...document.querySelectorAll(anchor)].find(b => b.matches('button,[role="button"]') &&
        !b.closest('[role="menu"],[data-mid],[role="dialog"]') && visible(b));
      if (ref) break;
    }
    if (old && old.nextElementSibling === ref) return;
    old?.remove();
    if (!ref) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = ref.className;
    btn.dataset.tcPopoutBtn = "1";
    btn.title = popoutLabel();
    btn.setAttribute("aria-label", btn.title);
    btn.append(icon());
    btn.addEventListener("click", e => {
      e.preventDefault(); e.stopImmediatePropagation();
      popout(selectedChat());
    });
    ref.before(btn);
  }
  window.addEventListener("resize", addHeaderButton);

  // Als DOM gebaut: Teams verlangt Trusted Types, HTML-Text (outerHTML) wird in der App blockiert
  const ICON_PATHS = [
    "M6 3a3 3 0 0 0-3 3v8a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3v-2.5a.5.5 0 0 0-1 0V14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6c0-1.1.9-2 2-2h2.5a.5.5 0 0 0 0-1H6Z",
    "M11 3.5c0-.28.22-.5.5-.5h5c.28 0 .5.22.5.5v5a.5.5 0 0 1-1 0V4.7l-5.15 5.15a.5.5 0 0 1-.7-.7L15.29 4H11.5a.5.5 0 0 1-.5-.5Z"];
  function icon() {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    for (const [k, v] of [["width", "20"], ["height", "20"], ["viewBox", "0 0 20 20"], ["fill", "currentColor"], ["aria-hidden", "true"]])
      svg.setAttribute(k, v);
    for (const d of ICON_PATHS) svg.appendChild(document.createElementNS(NS, "path")).setAttribute("d", d);
    return svg;
  }

  // Never cancel the native paste. A title lookup is optional and may complete
  // after Teams has changed editors or the user has typed the next character.
  let plainPaste = false, pasteSequence = 0;
  document.addEventListener("keydown", e => {
    plainPaste = (e.ctrlKey || e.metaKey) && e.shiftKey && e.code === "KeyV";
  }, true);
  document.addEventListener("keyup", () => { plainPaste = false; }, true);
  window.addEventListener("blur", () => { plainPaste = false; pasteSequence++; });
  document.addEventListener("paste", e => {
    if (!e.isTrusted) return;
    const seq = ++pasteSequence;
    const data = e.clipboardData, editor = e.target.closest?.('[contenteditable="true"],[contenteditable=""]');
    if (!editor || plainPaste || !data || data.files.length || !editor.isContentEditable) return;
    const url = data.getData("text/plain");
    if (!/^https?:\/\/\S+$/i.test(url) || url.length > 8192 || !URL.canParse(url)) return;
    const html = data.getData("text/html");
    let title;
    if (html) {
      const template = document.createElement("template");
      template.innerHTML = html;
      const fragment = template.content, links = fragment.querySelectorAll("a[href]");
      if (links.length > 1 || fragment.querySelector("img,table,pre,code") || fragment.textContent.trim() !== url) return;
      if (links.length && links[0].href !== new URL(url).href) return;
      title = links[0]?.title.trim();
    }
    const [address, label] = data.getData("text/x-moz-url").split(/\r?\n/);
    if (!title && address === url) title = label?.trim();
    const selection = document.getSelection();
    if (!selection?.rangeCount || !editor.contains(selection.anchorNode)) return;
    const before = selection.getRangeAt(0).cloneRange();
    before.selectNodeContents(editor);
    const after = before.cloneRange(), current = selection.getRangeAt(0);
    before.setEnd(current.startContainer, current.startOffset);
    after.setStart(current.endContainer, current.endOffset);
    // CKEditor renders non-breaking spaces and a zero-width caret filler
    // around links. They are absent from its text model.
    const normalized = text => text.replace(/\u2060{7}/g, "").replace(/\u00a0/g, " ");
    const prefix = normalized(before.toString()), suffix = normalized(after.toString());
    const ck = editor.matches('[data-tid="ckeditor"],.ck-editor__editable');
    function currentLabel() {
      if (seq !== pasteSequence || !editor.isConnected || !editor.contains(document.activeElement) ||
          !selection.isCollapsed || !editor.contains(selection.focusNode)) return null;
      const caret = document.createRange();
      caret.selectNodeContents(editor);
      caret.setEnd(selection.focusNode, selection.focusOffset);
      const left = normalized(caret.toString());
      if (!left.startsWith(prefix) || normalized(editor.textContent) !== left + suffix) return null;
      const display = left.slice(prefix.length);
      if (display === url) return url;
      // Teams may abbreviate a long address during a native paste.
      // Check the actual target again inside the editor model before replacing it.
      if (ck && /^https?:\/\/.*(?:…|\.{3})$/i.test(display) &&
          url.startsWith(display.replace(/(?:…|\.{3})$/, ""))) return display;
      return null;
    }
    async function enrich(name) {
      if (!name || name === url || name.length > 512) return;
      const display = currentLabel();
      if (!display) return;
      if (typeof applyEditorTitle === "function") {
        try {
          if (await applyEditorTitle(url, name, display)) return;
        } catch { return; }
      }
      if (display !== url || currentLabel() !== url) return;
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
      let offset = prefix.length;
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (offset >= node.length) { offset -= node.length; continue; }
        if (node.data.slice(offset, offset + url.length) !== url) return;
        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(node, offset + url.length);
        const link = document.createElement("a");
        link.href = url;
        link.textContent = name;
        selection.removeAllRanges();
        selection.addRange(range);
        if (!document.execCommand("insertHTML", false, link.outerHTML)) selection.collapseToEnd();
        return;
      }
    }
    // Edge can take several seconds to commit a newly opened tab to History.
    // Retry only local metadata while the same link is still at the caret.
    const delays = [1200, 3000, 6500];
    function lookup(attempt) {
      chrome.runtime.sendMessage({ type: "title-for-url", url, localOnly: attempt > 0 }, r => {
        if (r?.title) { enrich(r.title.trim()); return; }
        if (ck && attempt < delays.length && typeof applyEditorTitle === "function")
          setTimeout(() => { if (currentLabel()) lookup(attempt + 1); }, delays[attempt]);
      });
    }
    if (title) setTimeout(() => enrich(title), 0);
    else lookup(0);
  }, true);

  // --- Brücke Seite <-> Erweiterung für Benachrichtigungen (hook.js)
  // Nach Neuladen der Erweiterung ist ein altes content.js abgehängt: dann Teams' Einblendungen
  // wieder sichtbar machen, statt Benachrichtigungen still zu verschlucken.
  function alive() {
    try { if (chrome.runtime && chrome.runtime.id) return true; } catch {}
    hideCss.remove();
    return false;
  }
  if (window === top) chrome.runtime.sendMessage({ type: "hello" }, () => void chrome.runtime.lastError);
  window.addEventListener("message", (e) => {
    const d = e.data;
    if (e.source !== window || !d || d.__tc !== "from-page") return;
    if (!alive()) {                        // Erweiterung neu geladen, diese Seite nicht: Teams selbst zeigen lassen
      if (d.type === "notify") window.postMessage({ __tc: "to-page", type: "fallback", id: d.id }, location.origin);
      return;
    }
    if (d.type === "notify") {
      const { id, title, body, tag, requireInteraction } = d;
      const now = Date.now();
      const recent = { id, title, body, t: now };
      recentTitles.add(recent);
      setTimeout(() => recentTitles.delete(recent), 8000);
      sendCard({ type: "notif-notify", id, title, body, tag, requireInteraction }, notificationAvatar(e.ports[0]), r => {
        void chrome.runtime.lastError;
        window.postMessage({ __tc: "to-page", type: r?.ok ? "shown" : "fallback", id }, location.origin);
      });
      return;
    }
    chrome.runtime.sendMessage({ ...d, type: "notif-" + d.type }, () => void chrome.runtime.lastError);
  });
  chrome.runtime.onMessage.addListener((m) => {
    if (m.type === "notif-action" && inApp[m.id]) {
      const ok = inAppAction(inApp[m.id], m.action, m.text || "");
      delete inApp[m.id];
      if (m.action === "reply")
        setTimeout(() => chrome.runtime.sendMessage({ type: "notif-reply-result", id: m.id, ok, reason: ok ? "ok" : "Einblendung weg" },
                                                    () => void chrome.runtime.lastError), 800);
      return;
    }
    if (m.type === "notif-action")
      window.postMessage({ __tc: "to-page", type: "action", id: m.id, action: m.action, text: m.text || "" }, location.origin);
    if (m.type === "presenter") window.postMessage({ __tc: "to-page", type: "presenter", action: m.action }, location.origin);
    if (m.type === "presenting") window.postMessage({ __tc: "to-page", type: "presenting", on: !!m.on }, location.origin);
    if (m.type === "share-stop") window.postMessage({ __tc: "to-page", type: "share-stop" }, location.origin);
  });

  // --- Teams' eigene Einblendungen im Fenster ausblenden; die Karte unten rechts ersetzt sie.
  // Schickt Teams dazu keine Benachrichtigung, wird aus der Einblendung selbst eine Karte.
  const AREA = '[data-tid="app-layout-area--in-app-notifications"]';
  const hideCss = document.createElement("style");
  hideCss.textContent = AREA + " { opacity: 0 !important; pointer-events: none !important; }";
  (function addCss() {
    const root = document.head || document.documentElement;
    if (root) root.appendChild(hideCss); else setTimeout(addCss, 10);
  })();

  const recentTitles = new Set();                 // von hook.js gemeldete Benachrichtigungen
  const normC = (x) => (x || "").replace(/\s+/g, " ").trim().toLowerCase();
  const mirrored = new WeakSet();
  const inApp = {};                        // Karten-ID -> Einblendung
  let iaSeq = 0;
  function leafTexts(el) {
    const out = [];
    el.querySelectorAll("*").forEach((e) => {
      if (!e.children.length && !e.closest(AVATAR + ", .fui-Avatar") && e.textContent.trim()) out.push(e.textContent.trim());
    });
    return out;
  }
  // Render decoded pixels before sending them. Teams supplies SVGs,
  // photos and blob URLs. A 144px PNG covers the largest card at 2x scale.
  function avatarPng(img) {
    if (!img?.complete) return "";
    const w = img.naturalWidth, h = img.naturalHeight, edge = Math.min(w, h);
    if (edge < 2) return "";
    try {
      const canvas = document.createElement("canvas");
      const size = canvas.width = canvas.height = Math.min(144, edge);
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, (w - edge) / 2, (h - edge) / 2, edge, edge, 0, 0, size, size);
      const pixels = ctx.getImageData(0, 0, size, size).data;
      for (let i = 3; i < pixels.length; i += 4)
        if (pixels[i]) return canvas.toDataURL("image/png").split(",")[1];
    } catch {}  // Cross-origin pixels may be unavailable.
    return "";
  }

  async function notificationAvatar(port) {
    if (!port) return "";
    let url;
    try {
      const src = await new Promise(resolve => {
        const timer = setTimeout(() => resolve(null), 4000);
        port.onmessage = e => { clearTimeout(timer); resolve(e.data); };
      });
      port.close();
      const img = new Image();
      if (src instanceof Blob && src.size <= 4 * 1024 * 1024) {
        url = URL.createObjectURL(src);
        img.src = url;
      } else if (typeof src === "string" && /^data:image\//i.test(src) && src.length <= 6 * 1024 * 1024) {
        img.src = src;
      } else return "";
      await img.decode();
      return avatarPng(img);
    } catch { return ""; }
    finally { if (url) URL.revokeObjectURL(url); }
  }

  // The Electron card can appear immediately. An older native messaging
  // host has only a single show operation, so send it the PNG inline.
  function sendCard(msg, image, callback) {
    if (chrome.runtime.id !== "teams-app") {
      image.then(icon => chrome.runtime.sendMessage({ ...msg, icon }, callback));
      return;
    }
    chrome.runtime.sendMessage(msg, r => {
      callback(r);
      if (r?.ok) image.then(icon => updateAvatar(msg.id, icon));
    });
  }
  function updateAvatar(id, icon) {
    if (icon && alive()) chrome.runtime.sendMessage({ type: "notif-avatar", id, icon });
  }

  const AVATAR = '[data-testid="normal-toast-image"], [data-testid="msn-image"]';
  function cardImage(group) {
    const slot = group.querySelector(AVATAR);
    if (slot?.matches("img")) return slot;
    const images = Array.from((slot || group).querySelectorAll("img")).filter(img =>
      !img.closest('button, [role="button"], [data-testid^="teams-icon"], [data-testid*="badge"], [data-testid^="reaction-"], .fui-Avatar__badge'));
    if (slot) return images.find(img => img.matches(".fui-Avatar__image")) || images[0];
    // Call cards may include a smaller queue photo above the caller.
    const avatars = images.filter(img => img.closest(".fui-Avatar, .fui-Avatar__image"));
    if (avatars.length) return avatars.sort((a, b) => b.width - a.width)[0];
    return images.length === 1 && images[0].width >= 28 ? images[0] : null;
  }

  // Use the image Teams has already loaded, even if its blob URL has
  // since been revoked. React may mount or replace the avatar later.
  function inAppAvatar(group) {
    return new Promise(resolve => {
      const observer = new MutationObserver(check);
      const timer = setTimeout(() => finish(""), 3800);
      function finish(icon) {
        clearTimeout(timer);
        observer.disconnect();
        group.removeEventListener("load", check, true);
        resolve(icon);
      }
      function check() {
        if (!group.isConnected) return finish("");
        const icon = avatarPng(cardImage(group));
        if (icon) finish(icon);
      }
      observer.observe(group, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "srcset"] });
      group.addEventListener("load", check, true);
      check();
    });
  }
  function checkInApp() {
    if (!alive()) return;
    const area = document.querySelector(AREA);
    if (!area) return;
    area.querySelectorAll('[role="group"]').forEach((g) => {
      if (mirrored.has(g)) return;
      mirrored.add(g);
      setTimeout(() => {
        if (!g.isConnected) return;
        const lines = leafTexts(g).filter((t) => !/^microsoft teams$/i.test(t));
        if (!lines.length) return;
        const title = lines[0], body = lines.slice(1).join(" ").slice(0, 300);
        const now = Date.now();
        const log = (t) => chrome.runtime.sendMessage({ type: "diag", text: "Teams-Einblendung: " + title.slice(0, 60) + " -> " + t },
                                                       () => void chrome.runtime.lastError);
        const reveal = () => area.style.setProperty("opacity", "1", "important") ||
                             area.style.setProperty("pointer-events", "auto", "important");
        const matches = [...recentTitles].filter(r => now - r.t < 8000 && (normC(r.title) === normC(title) ||
          normC(g.textContent).includes(normC(r.title))));
        if (matches.length) {
          // A duplicate in-app banner sometimes has the photo missing from
          // the browser notification. Never match a person by substring.
          const same = matches.filter(r => normC(r.title) === normC(title) && body && r.body === body);
          if (same.length === 1 && chrome.runtime.id === "teams-app")
            inAppAvatar(g).then(icon => updateAvatar(same[0].id, icon));
          log("schon als Karte");
          return;
        }
        const id = "ia" + now.toString(36) + "-" + iaSeq++;
        inApp[id] = g;
        sendCard({ type: "notif-notify", id, title, body }, inAppAvatar(g), (r) => {
          void chrome.runtime.lastError;
          if (r && r.ok) { log("als Karte gespiegelt"); return; }
          log("Karte fehlgeschlagen, Teams-Einblendung bleibt sichtbar");
          reveal();
          setTimeout(() => { area.style.removeProperty("opacity"); area.style.removeProperty("pointer-events"); }, 15000);
        });
      }, 1500);
    });
  }
  function setInput(input, text) {        // React-Eingabefeld befüllen
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
  function inAppAction(g, action, text) {
    if (!g || !g.isConnected) return false;
    const btn = (re) => Array.from(g.querySelectorAll('button,[role="button"]')).find((b) =>
      re.test([b.getAttribute("aria-label"), b.title, b.textContent].join(" ")));
    if (action === "reply") {
      const input = g.querySelector("input, textarea, [contenteditable=true]");
      if (!input) return false;
      input.focus();
      if (input.isContentEditable) { const dt = new DataTransfer(); dt.setData("text/plain", text);
        input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); }
      else setInput(input, text);
      const send = btn(/send|senden/i);
      if (send) send.click();
      else for (const t of ["keydown", "keypress", "keyup"])
        input.dispatchEvent(new KeyboardEvent(t, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
      return true;
    }
    const map = { accept: /accept|annehmen/i, video: /(accept|annehmen).*video|video.*(accept|annehmen)/i, decline: /decline|ablehnen/i,
                  join: /join|beitreten|teilnehmen/i };
    const b = map[action] && btn(map[action]);
    if (b) { b.click(); return true; }
    if (["click", "accept", "video", "join"].includes(action)) {
      (g.querySelector('[role="alert"]')?.nextElementSibling || g).click();
      return true;
    }
    return false;
  }

  // --- Anruf-Fenster: Titel-Präfix, daran erkennt das KWin-Skript das Fenster
  const MARK = "Anruf – ";
  let callMode = false;
  function markTitle() {
    if (window !== top) return;
    const t = document.title;
    if (callMode && !t.startsWith(MARK)) document.title = MARK + t;
    else if (!callMode && t.startsWith(MARK)) document.title = t.slice(MARK.length);
  }
  chrome.runtime.onMessage.addListener((m) => { if (m.type === "call-mode") { callMode = !!m.on; markTitle(); } });

  // Auch erfolglose, abgebrochene und stummgeschaltete Anrufe haben eine Auflegen-Schaltfläche.
  // Auf Teams' bestätigten UI-Wechsel warten, damit der Bestätigungsdialog offen bleiben kann.
  const hangup = '[data-tid="hangup-main-btn"],#hangup-main-btn,[data-tid="hangup-button"],#hangup-button,[data-tid="calling-hangup-main-button"]';
  const preview = selector(["calling-prejoin-screen", "calling-pre-join-screen", "calling-prejoin-render-content-container",
    "calling-prejoin-join-button", "calling-prejoin/v2-join-button", "prejoin-join-button"]);
  let wasPreview = false, previewTimer = 0, canceled = false;
  function checkPreview(active) {
    if (chrome.runtime.id !== "teams-app") return;
    if (!active && document.querySelector(preview)?.checkVisibility()) {
      clearTimeout(previewTimer); previewTimer = 0;
      if (!wasPreview) chrome.runtime.sendMessage({ type: "call-preview", active: true });
      wasPreview = true;
    } else if (wasPreview && (active || !previewTimer)) {
      // Teams baut die Vorschau beim Wechsel von Geräten und beim Beitritt neu auf.
      clearTimeout(previewTimer);
      const end = () => {
        previewTimer = 0; wasPreview = false;
        chrome.runtime.sendMessage({ type: "call-preview", active: false, canceled: canceled && !active });
        canceled = false;
      };
      if (active) end(); else previewTimer = setTimeout(end, 1800);
    }
  }
  let wasCalling = false, leaveTimer = 0, clickedAt = 0;
  const micSelector = testId("microphone-button") + ",#microphone-button";
  // Only a confirmed mute by this arm in this call can be undone. Teams may
  // redraw a toolbar, delay its answer, or forbid unmuting the participant.
  let arm = null, pressingMic = false;
  function forgetArm() {
    if (!arm) return;
    clearTimeout(arm.timeout);
    arm.observer?.disconnect();
    arm = null;
  }
  function callMic() {
    const buttons = [...document.querySelectorAll(micSelector)].filter(b =>
      b.matches('button,[role="button"],[role="switch"]') && b.getClientRects().length &&
      visible(b) && !b.closest('[aria-hidden="true"]'));
    if (buttons.length !== 1 || disabled(buttons[0])) return null;
    const [button] = buttons;
    // The accessible name describes the next action. Never send a blind
    // shortcut when Teams does not tell us which way the control will go.
    const label = (button.getAttribute("aria-label") || button.title || "").trim();
    const state = button.dataset.state;
    const muted = /^(unmute\b|(?:die )?stummschaltung(?: des mikrofons)? aufheben|mikrofon (?:aktivieren|einschalten))/i.test(label)
      || /^(muted|off)$/i.test(state);
    const live = /^(mute\b|(?:mikrofon )?stumm\s*schalten|mikrofon (?:deaktivieren|ausschalten))/i.test(label)
      || /^(unmuted|on)$/i.test(state);
    return muted !== live ? { button, muted } : null;
  }
  function pressMic(button) {
    pressingMic = true;
    try { button.click(); } finally { pressingMic = false; }
  }
  function applyArm() {
    if (!arm) return;
    if (!wasCalling || !document.querySelector(hangup) || document.querySelector(preview)?.checkVisibility()) return forgetArm();
    const mic = callMic();
    if (!mic) {
      // Teams can disable the control while the requested change is in
      // flight. Wait for its confirmation within the original time limit.
      if (arm.confirmed || (arm.button && !arm.button.isConnected)) forgetArm();
      return;
    }
    if (!arm.button) {
      if (mic.muted) return forgetArm(); // joined muted or already muted by hand
      arm.button = mic.button;
      arm.observer = new MutationObserver(applyArm);
      arm.observer.observe(mic.button, { attributes: true,
        attributeFilter: ["data-state", "aria-label", "title", "aria-disabled", "disabled"] });
      pressMic(mic.button);
    } else if (mic.button !== arm.button || (arm.confirmed && !mic.muted)) {
      forgetArm();
    } else if (mic.muted) {
      arm.confirmed = true;
      clearTimeout(arm.timeout);
      if (arm.down) { forgetArm(); pressMic(mic.button); }
    }
  }
  chrome.runtime.onMessage.addListener(m => {
    if (m.type !== "mic-arm" || window !== top || chrome.runtime.id !== "teams-app") return;
    if (m.muted === true) {
      if (arm) { arm.down = false; return; }
      arm = { timeout: setTimeout(forgetArm, 2000) };
    } else if (m.muted === false && arm?.button) arm.down = true;
    else return forgetArm();
    applyArm();
  });
  window.addEventListener("keydown", e => {
    if (arm && (e.ctrlKey || e.metaKey) && e.shiftKey && e.code === "KeyM") forgetArm();
  }, true);
  document.addEventListener("click", e => {
    if (!pressingMic && e.target.closest?.(micSelector)) forgetArm();
    if (e.target.closest?.(hangup)) { clickedAt = Date.now(); forgetArm(); }
    if (wasPreview && e.target.closest?.('[data-tid="prejoin-cancel-button"]')) canceled = true;
  }, true);
  function checkCallingUi() {
    if (window !== top) return;
    if (document.querySelector(hangup)) {
      clearTimeout(leaveTimer); leaveTimer = 0;
      if (!wasCalling) {
        wasCalling = true;
        chrome.runtime.sendMessage({ type: "call-ui", active: true });
      }
    } else if (wasCalling && !leaveTimer) {
      leaveTimer = setTimeout(() => {
        leaveTimer = 0;
        if (document.querySelector(hangup)) return;
        if (document.querySelector(micSelector + ',[data-tid="video-button"],#video-button')) {
          checkCallingUi(); return;
        }
        wasCalling = false;
        chrome.runtime.sendMessage({ type: "call-ui", active: false });
      }, Date.now() - clickedAt < 2000 ? 300 : 1800);
    }
    if (arm && (!arm.button?.isConnected || leaveTimer)) applyArm();
    checkPreview(wasCalling);
  }

  let readySent = false, mainChat = "", mainChatTimer = 0;
  function checkReady() {
    if (isPopout && !readySent && window === top && [...document.querySelectorAll(chatRow)].some(chatIdOf)) {
      readySent = true;
      chrome.runtime.sendMessage({ type: "spare-ready" });
    }
  }
  new MutationObserver(() => {
    if (!isPopout && window === top) {     // Hauptfenster: offenen Chat melden, damit das Reservefenster mitläuft
      const c = openThread() || selectedRow();
      if (c && c !== mainChat) {
        mainChat = c;
        clearTimeout(mainChatTimer);
        mainChatTimer = setTimeout(() => chrome.runtime.sendMessage({ type: "main-chat", chat: c }), 180);
      }
    }
    checkReady();
    checkCallingUi();
    markTitle();
    document.querySelectorAll('[role="menu"]').forEach(addMenuItem);
    checkInApp();
    addHeaderButton();
  }).observe(document, { childList: true, subtree: true, attributes: true,
    attributeFilter: ["data-track-thread-id", "aria-selected", "data-fui-tree-item-value", "data-item-type", "data-tid", "data-testid"] });
})();
