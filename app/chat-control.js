const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const teamsChatDOM = require("../extension/chat-dom");
const composer = require("./chat-composer");

const isChat = id => typeof id === "string" && id.length <= 512 &&
  /^(?:48:notes|19:[\w.:+=-]+@(?:thread\.v2|thread\.skype|unq\.gbl\.spaces))$/.test(id);
const isTicket = value => typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
const invalid = { error: "invalid_request" };
const allowed = {
  status: [], list: ["query", "limit"], draft: ["chat_id", "text", "draft_id"],
  send: ["chat_id", "text", "draft_id"]
};
function validate(r) {
  if (!r || typeof r.op !== "string" || !Object.hasOwn(allowed, r.op) ||
      Object.keys(r).some(k => k !== "op" && !allowed[r.op].includes(k))) return false;
  if (r.op === "status") return true;
  if (r.op === "list") return (r.query === undefined || typeof r.query === "string" && r.query.length <= 180) &&
    (r.limit === undefined || Number.isInteger(r.limit) && r.limit > 0 && r.limit <= 100);
  if ((r.chat_id !== undefined || r.op === "send" || r.draft_id !== undefined) && !isChat(r.chat_id)) return false;
  if (r.draft_id !== undefined && !isTicket(r.draft_id)) return false;
  if (r.op === "send" && r.draft_id !== undefined) return r.text === undefined;
  return typeof r.text === "string" && r.text.trim().length > 0 && r.text.length <= 16000 &&
    r.text.isWellFormed() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(r.text);
}

// Each operation inspects the live editor and its recipient again in one JS
// turn. The socket exposes no renderer code, selectors, URLs or keystrokes.
function chatControl({ windows, openChat, showChat, trusted }) {
  async function run(w, action, signal) {
    if (signal.aborted || w.isDestroyed() || !windows().includes(w)) return { error: "unavailable" };
    const wc = w.webContents;
    if (wc.isDestroyed() || wc.isLoadingMainFrame() || !trusted(wc.mainFrame.origin)) return { error: "not_teams" };
    const args = JSON.stringify({ ...action, deadline: Date.now() + 2000 });
    const script = "(" + composer + ")((" + teamsChatDOM + ")()," + args + ")";
    try {
      return await wc.mainFrame.executeJavaScript(script);
    } catch { return { error: "editor_unavailable" }; }
  }
  let writing = false;
  return async function handle(request, signal, mode) {
    if (!validate(request)) return invalid;
    const { op, chat_id, draft_id } = request;
    if (op === "send" && mode !== "send") return { error: "draft_only" };
    const write = op === "draft" || op === "send";
    if (write && writing) return { error: "busy" };
    if (write) writing = true;
    try {
      const views = await Promise.all(windows().map(async w => ({ w, ...await run(w, { op: "inspect" }, signal) })));
      const opened = views.filter(v => isChat(v.active));
      const current = opened.find(v => v.w.isFocused()) || (opened.length === 1 ? opened[0] : null);
      if (op === "status") return { mode, teams_ready: views.some(v => !v.error), open_chats: opened.length };
      if (op === "list") {
        const byId = new Map();
        for (const { chats } of views) for (const chat of chats || []) {
          if (isChat(chat.chat_id) && !byId.has(chat.chat_id)) byId.set(chat.chat_id, chat.title);
        }
        const ordered = new Set([...opened.map(v => v.active), ...byId.keys()]);
        const query = request.query?.trim().toLowerCase() || "";
        const matches = [...ordered].map(id => ({
          chat_id: id, title: byId.get(id) || "", open: opened.some(v => v.active === id)
        })).filter(c => !query || c.title.toLowerCase().includes(query) || c.chat_id === request.query);
        const chats = matches.slice(0, request.limit ?? 30);
        return { mode, current_chat_id: current?.active || null, chats, more: matches.length > chats.length };
      }
      const target = chat_id || current?.active;
      if (!target) return { error: "choose_chat" };
      const same = opened.filter(v => v.active === target);
      if (same.length > 1 && !draft_id) return { error: "multiple_windows" };
      let w = same[0]?.w;
      if (draft_id) {
        // Never reopen a conversation to send a stale draft. Its ownership
        // belongs only to the editor instance in which it was prepared.
        w = null;
        for (const view of same) {
          const result = await run(view.w, { op: "verify", chat_id: target, draft_id }, signal);
          if (result.verified) { w = view.w; break; }
        }
        if (!w) return { error: "draft_changed" };
      } else if (!w) {
        if (signal.aborted || !views.some(v => !v.error)) return { error: "not_teams" };
        // Use the normal pop-out path so the user's previous conversation
        // and any work in progress there stay untouched.
        w = openChat(target);
        if (!w) return { error: "cannot_open" };
        const until = Date.now() + 12000;
        while (!signal.aborted && !w.isDestroyed()) {
          const check = await run(w, { op: "ready", chat_id: target }, signal);
          if (check.ready) break;
          if (Date.now() > until) return { error: "chat_not_ready" };
          await delay(120);
        }
        await delay(250);
      }
      if (signal.aborted || w.isDestroyed()) return { error: "unavailable" };
      const id = request.text === undefined ? draft_id : randomUUID();
      const ticket = { chat_id: target, draft_id: id };
      if (request.text !== undefined) {
        const result = await run(w, { op: "write", chat_id: target, draft_id, new_id: id,
          text: request.text.replace(/\r\n?/g, "\n") }, signal);
        if (!result.written) return result;
        await delay(200);
      }
      const check = await run(w, { op: "verify", ...ticket }, signal);
      if (!check.verified) return check;
      if (op === "draft") {
        showChat(w);
        return { status: "drafted", ...ticket };
      }
      const result = await run(w, { op: "submit", ...ticket }, signal);
      if (!result.clicked) {
        if (result.error === "editor_unavailable") return { error: "submission_unknown" };
        if (!signal.aborted && !w.isDestroyed()) showChat(w);
        return { ...result, ...ticket };
      }
      // One click at most. Clearing the composer confirms local submission,
      // never server delivery. Do not retry an uncertain outcome.
      for (let i = 0; i < 30 && !signal.aborted; i++) {
        await delay(100);
        const state = await run(w, { op: "cleared", chat_id: target }, signal);
        if (state.cleared) return { status: "submitted", chat_id: target, delivery_confirmed: false };
        if (state.error) break;
      }
      return { error: "submission_unknown", chat_id: target };
    } finally { if (write) writing = false; }
  };
}
module.exports = { chatControl, validate };
