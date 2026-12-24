# Chat interface for Codex and Claude Code

The local interface can put a plain-text draft directly into the Teams editor for you to review, edit and send. It works with existing chats, including the self chat. It does not expose message history, previews or the desktop clipboard.

Run the installer from this repository. It installs `teams-chat` and the Python MCP SDK in a per-user virtual environment. Register the server in either or both clients.

```bash
./install-chat.sh
codex mcp add teams-companion -- "$HOME/.local/bin/teams-chat" mcp
claude mcp add --scope user --transport stdio teams-companion -- "$HOME/.local/bin/teams-chat" mcp
```

Quit and reopen Teams Companion, sign in and open a chat. Start a fresh agent session if needed. Try “Draft a reply in the current Teams chat saying I can join at 3. Leave it for review.”

The interface starts disabled on a normal Teams installation. On first setup, `./install-chat.sh` selects draft-only access. Use `./install-chat.sh --allow-send` to enable sending as well. The tray menu **Lokale Chatschnittstelle** lets you change access at any time.

- **Aus** closes the local socket.
- **Nur Entwürfe** allows status, chat lookup and drafts. Teams Companion rejects send requests.
- **Entwürfe und expliziter Versand** also accepts a separate send command. There is no additional confirmation in Teams. Choose draft-only mode for mandatory review.

Any program running as your desktop user can use the enabled operations over the private Unix socket. The bridge opens no network port. Your agent receives the results of its tool calls, including any chat titles and IDs it requests. Teams handles and may sync drafts as usual.

| MCP tool | Purpose |
| --- | --- |
| `teams_chat_status` | Check the connection, access mode and number of open chats. |
| `teams_list_chats` | Filter loaded chat titles with `query`. Resolve ambiguous names before using a `chat_id`. Open a missing chat in Teams first. |
| `teams_draft_message` | Insert `text` into an empty editor. Supply `chat_id` or use the unambiguous current chat. To revise an unchanged agent draft, provide its `chat_id` and `replace_draft_id`. |
| `teams_send_message` | On explicit request, supply the exact `chat_id` and either fresh `text` or an unchanged `draft_id`. The latter works only in the original editor. |

The command line supports the same workflow. Use standard input to keep message text out of process arguments.

```bash
teams-chat status
teams-chat list 'Project'
printf '%s' 'I can join at 3.' | teams-chat draft --chat "$CHAT_ID"
printf '%s' 'I can join at 3:15.' | teams-chat draft --chat "$CHAT_ID" --replace "$DRAFT_ID"
```

Use the ID returned by `list` for `CHAT_ID`. Each revision returns a fresh `draft_id`. Review the text and send it in Teams, or explicitly run `teams-chat send --chat "$CHAT_ID" --draft "$DRAFT_ID"` with the latest ID. Editing the draft manually invalidates the ID. A new message can also be piped directly to `teams-chat send --chat "$CHAT_ID"`. A result of `submitted` means the local editor cleared after one click. Check Teams for delivery, especially after an uncertain result. Never resend automatically.

The interface supports plain text up to 16,000 UTF-16 code units. It skips channels, attachments and quoted replies. During calls or sharing, open the target chat yourself before drafting. To unregister the integration, run `codex mcp remove teams-companion` and `claude mcp remove --scope user teams-companion` as applicable.
