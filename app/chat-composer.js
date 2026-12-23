// Executed in the top-level Teams document. There is deliberately no API on
// window, event listener or postMessage channel that a page can use to send.
module.exports = function chatComposer(dom, request) {
  const fail = code => ({ error: code });
  if (Date.now() > request.deadline) return fail("unavailable");
  if (window !== top || !["https://teams.cloud.microsoft", "https://teams.microsoft.com"].includes(location.origin))
    return fail("not_teams");
  const { chatRow, chatId, chatIdOf } = dom;
  const shown = el => el.checkVisibility({ visibilityProperty: true }) &&
    !el.closest('[hidden],[aria-hidden="true"],[inert]');
  const visible = (base, selector) => [...base.querySelectorAll(selector)].filter(shown);
  const footerSelector = '[data-tid="chat-pane-compose-message-footer"]';
  const footers = visible(document, footerSelector).filter(el => !el.closest('[role="dialog"],[data-mid]'));
  const footer = footers.length === 1 ? footers[0] : null;
  const rows = visible(document, chatRow);
  const selected = rows.filter(row => row.getAttribute("aria-selected") === "true").map(chatIdOf).filter(Boolean);
  // The send action itself carries Teams' thread ID. During a chat switch
  // the selected row can change before the old editor disappears.
  const tracked = footer ? visible(footer, "[data-track-thread-id]") : [];
  const parent = footer?.closest("[data-track-thread-id]");
  if (parent) tracked.push(parent);
  if (!tracked.length) tracked.push(...visible(document, "[data-track-thread-id]").filter(el =>
    !el.closest(chatRow + ',[data-mid],[role="dialog"]')));
  const ids = new Set(tracked.map(el => chatId(el.dataset.trackThreadId)).filter(Boolean));
  const current = ids.size === 1 ? [...ids][0] : null;
  const consistent = current && selected.every(id => id === current) &&
    !tracked.some(el => el.dataset.trackChildThreadId || /channel/i.test(el.dataset.trackThreadType || ""));
  const active = consistent && footer ? current : null;
  if (request.op === "inspect") {
    const chats = [];
    for (const row of rows) {
      const id = chatIdOf(row);
      if (!id) continue;
      // The whole row also contains the last message. Only report its title.
      const title = row.querySelector('[id^="title-chat-list-item"],[data-tid="chat-title"],[data-testid="chat-title"]');
      const name = title?.closest(chatRow) === row ? title.textContent.trim().slice(0, 180) : "";
      chats.push({ chat_id: id, title: name });
    }
    return { active, chats };
  }
  if (!active || active !== request.chat_id) return fail("chat_changed");
  if (visible(document, '[role="dialog"][aria-modal="true"]').length) return fail("busy_editor");
  const fields = visible(footer, '[data-tid="ckeditor"][contenteditable="true"],.ck-editor__editable[contenteditable="true"]');
  if (fields.length !== 1) return fail("no_editor");
  const [field] = fields;
  const editor = field.ckeditorInstance, model = editor?.model;
  const doc = model?.document, root = doc?.getRoot();
  if (!root || editor.isReadOnly || editor.state !== "ready" || !Number.isInteger(doc.version) ||
      editor.ui?.getEditableElement?.() && editor.ui.getEditableElement() !== field) return fail("no_editor");
  if (request.op === "ready") return { ready: true };

  // Some attachments and reply cards live outside CKEditor's model.
  const extras = [
    '[data-tid*="attachment-card"]', '[data-tid*="attachment-list"]', '[data-tid^="attachments-"]',
    '[data-tid*="file-card"]', '[data-tid*="file-upload"]', '[data-tid*="attached-file"]',
    '[data-tid="quoted-reply"]', '[data-tid*="quoted-reply-card"]', '[data-tid*="reply-preview"]',
    '[data-tid*="edit-message"]', '[data-tid*="scheduled-message"]', '[data-tid*="link-preview"]',
    '[data-tid="compose-copilot-pending-send-row"]', '[role="progressbar"]',
    '[data-testid="attachment-card"]', '[data-testid="quoted-reply"]'
  ].join(",");
  const hasExtras = () => visible(footer, extras).length ||
    [...footer.querySelectorAll('input[type="file"]')].some(input => input.files?.length);
  // Only plain paragraphs can belong to this integration. A formatted run,
  // mention, emoji object, quote, image or other rich content is never empty.
  function plainText() {
    const lines = [];
    for (const p of root.getChildren()) {
      if (!p.is("element", "paragraph") || !p.getAttributeKeys().next().done) return null;
      let line = "";
      for (const child of p.getChildren()) {
        if (!child.is("$text") || !child.getAttributeKeys().next().done) return null;
        line += child.data;
      }
      lines.push(line);
    }
    return lines.join("\n");
  }
  if (request.op === "cleared") return { cleared: plainText() === "" };
  if (hasExtras()) return fail("existing_content");
  const key = Symbol.for("teams-companion.draft");
  const owner = editor[key];
  if (request.draft_id) {
    if (!owner || owner.id !== request.draft_id || owner.chat !== active ||
        owner.version !== doc.version || owner.text !== plainText()) return fail("draft_changed");
  } else if (plainText() !== "") return fail("existing_content");
  if (request.op === "write") {
    if (!model.schema.checkChild(root, "paragraph") || !model.schema.checkChild("paragraph", "$text"))
      return fail("no_editor");
    // One undoable model change, with no clipboard, HTML parsing, synthetic
    // keyboard shortcuts or implicit Enter. Keep every line, including blanks.
    model.change(writer => {
      writer.remove(writer.createRangeIn(root));
      for (const line of request.text.split("\n")) {
        const paragraph = writer.createElement("paragraph");
        writer.append(paragraph, root);
        if (line) writer.appendText(line, paragraph);
      }
      writer.setSelection(root.getChild(root.childCount - 1), "end");
    });
    if (plainText() !== request.text) return fail("write_unconfirmed");
    const ticket = { id: request.new_id, chat: active, version: doc.version, text: request.text };
    editor[key] = ticket;
    doc.once("change:data", () => { if (editor[key] === ticket) delete editor[key]; });
    editor.editing.view.focus();
    return { written: true };
  }
  if (!request.draft_id) return fail("draft_changed");
  if (request.op === "verify") return { verified: true };
  if (request.op !== "submit") return fail("invalid_request");
  const actions = visible(footer, '[data-tid="sendMessageCommands-send"],[data-testid="sendMessageCommands-send"],' +
    '[data-tid="newMessageCommands-send"],#compose-send-split-button button:not([aria-haspopup])');
  const buttons = new Set(actions.map(el => el.closest('button,[role="button"]')).filter(b =>
    b && footer.contains(b) && !b.hasAttribute("aria-haspopup")));
  if (buttons.size !== 1) return fail("no_send_button");
  const [button] = buttons;
  if (button.disabled || button.getAttribute("aria-disabled") === "true") return fail("send_disabled");
  // Consume the ticket before the only side effect. A lost response must
  // never turn a retry into a second click.
  delete editor[key];
  button.click();
  return { clicked: true };
};
