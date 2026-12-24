// Shared by the isolated content script and the local chat integration.
// Keep this function self-contained so the main process can use it in the
// current Teams document without exposing IPC or Node to the web app.
function teamsChatDOM() {
  const CHAT_RE = /19:[^|~\s"<>/?#@]+@(?:thread\.v2|thread\.tacv2|thread\.skype|unq\.gbl\.spaces)|48:notes/;
  const chatRow = '[role="treeitem"],[data-item-type="chat"]';
  function chatId(value) {
    if (!value) return null;
    if (value.includes("%")) { try { value = decodeURIComponent(value); } catch {} }
    return CHAT_RE.exec(value)?.[0] || null;
  }
  function chatIdOf(el) {
    const item = el?.closest?.('[role="treeitem"]') || el?.closest?.('[data-item-type="chat"]');
    if (!item || /^(team|channel|folder)$/i.test(item.dataset.itemType)) return null;
    const data = item.dataset;
    const id = chatId(data.fuiTreeItemValue) || chatId(item.getAttribute("aria-labelledby")) ||
      chatId(data.threadId) || chatId(data.chatId) || chatId(data.conversationId) || chatId(data.trackThreadId) || chatId(item.id);
    if (id) return id;
    const title = item.querySelector('[id^="title-chat-list-item"]');
    return title?.closest(chatRow) === item ? chatId(title.id) : null;
  }
  function selectedRow() {
    return chatIdOf(document.querySelector(':is(' + chatRow + ')[aria-selected="true"]'));
  }
  function openThread() {
    for (const pane of document.querySelectorAll("[data-track-thread-id]")) {
      if (pane.closest(chatRow) || !pane.checkVisibility()) continue;
      const id = chatId(pane.dataset.trackThreadId);
      if (id) return id;
    }
    return null;
  }
  return { chatRow, chatId, chatIdOf, selectedRow, openThread };
}
if (typeof window === "undefined") module.exports = teamsChatDOM;
