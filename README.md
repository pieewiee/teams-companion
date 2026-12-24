<p align="center"><img src="app/icon.png" width="96" alt=""></p>
<h1 align="center">Teams Companion</h1>
<p align="center">An unofficial Microsoft Teams desktop client for Fedora and KDE Plasma 6 on Wayland.</p>
<p align="center">
  <a href="#installation">Installation</a> ·
  <a href="#screen-sharing">Screen sharing</a> ·
  <a href="#notifications">Notifications</a> ·
  <a href="#calls-and-audio">Calls and audio</a> ·
  <a href="#chat-and-links">Chat and links</a> ·
  <a href="#office-desktop-integration">Office</a> ·
  <a href="#optional-chat-interface-for-codex-and-claude-code">Chat interface</a>
</p>

![A shared window with a red border and the presenter toolbar at the top of the screen](docs/images/overview.png)

Teams Companion runs the Teams web app in Electron and integrates calls, notifications, and screen sharing with the KDE desktop.

| Feature | What it does |
| --- | --- |
| **One-click sharing** | Pick a screen or window right in the Teams share menu. No second dialog. |
| **Presenter toolbar** | Drag it, switch the source, and turn computer sound on or off during a share. |
| **Desktop notifications** | Reply to messages and answer calls from a card. New cards leave the keyboard in your current app. |
| **Separate windows** | Chats and calls open in their own windows. |
| **Headset support** | Raise the headset boom to mute. Teams returns to your chosen devices when they reconnect. |
| **Office apps** | Open Word, Excel and PowerPoint files from Teams in the desktop apps. |

<sub>All pictures use invented sample data. The first one is composed from a real toolbar and a sample window.</sub>

## Installation

The client requires KDE Plasma 6, KWin, PipeWire with the PulseAudio interface, `pactl`, `parec`, the KDE desktop portal, Python 3 with PyGObject and GdkPixbuf, KDE configuration tools, and `qdbus-qt6`. It has been tested with Electron 45.6.1 on Linux x86-64.

**Before installing**, back up any custom settings in `~/.config/xdg-desktop-portal/kde-portals.conf`. The installer replaces this file, installs KWin rules and a PipeWire rule for the KRdp microphone, registers Teams links, enables autostart, and removes the legacy Teams Toast integration.

1. Download the [Electron release archive](https://github.com/electron/electron/releases/tag/v45.6.1) for Linux x86-64. Extract the entire archive into `~/.local/share/teams-app/electron/`. The executable should be at `~/.local/share/teams-app/electron/electron`.
2. Run these commands from the repository root.

   ```bash
   ./install.sh
   ~/.local/bin/teams-app
   ```

3. After the first installation, sign out of KDE and back in to load the portal configuration and KWin rules.

Keep the repository in place. The launcher in `~/.local/bin` is a symbolic link to the project.

## Screen sharing

<img src="docs/images/share-menu.png" width="345" align="right" alt="The Teams share menu with a sound switch and previews of one screen and four windows">

The Teams share menu lists your screens and windows with previews. One click starts sharing. If the tiles are missing, the original Teams entry opens a separate picker, which is also used to switch the source during a share.

When you share a window, the red border follows its inside edge. Other windows cover the border wherever they cover the shared window. Sharing an entire display keeps the border at the display edges. Window borders need KWin's stacking constraints (Plasma 6.5 or later) and capture exclusion. If KWin cannot safely position the border, the toolbar remains available.

**Sound starts muted** unless you turn on **Include sound** above the tiles in the share menu.

During a presentation, the client hides its notification cards and requests Do Not Disturb from Plasma. It releases its own request when sharing ends. Plasma exceptions can still apply.

<br clear="both">

### Presenter toolbar

<p align="center"><img src="docs/images/toolbar.png" width="465" alt="The toolbar expanded with microphone, stop, sound and pin controls, and collapsed with a stop button"></p>

The expanded toolbar adds a sound switch and a small menu to the Teams controls. Their labels follow the Teams language.

- **Sound** toggles the selected sound source without restarting the presentation. A slash means it is off.

The arrow next to it opens the menu.

- **Share a different window or screen** switches between a screen and a window while keeping the outgoing video track and audio selection. The last frame stays visible during selection. Cancel to continue with the original source.
- **Show the outgoing picture** adds a small local preview of the outgoing image, before video encoding, to the toolbar.
- **Share sound from** shares one active playback stream or the whole system output. Start playback first to make an application appear. Choosing a source turns its sound on immediately. Muting and unmuting retains the selected stream for the current share. If it disappears, choose another stream.

<details>
<summary><b>Sound, Remote Desktop and system requirements</b></summary>

The client prepares a local loopback stream at the start, so the desktop may show an audio capture indicator. While muted the input is disabled and disconnected, and Teams receives silence. Turning on sound shares the entire system output, including other apps during a window share, unless you select an individual application. A new presentation starts with a fresh selection.

When you share a full screen over KRdp with the toolbar enabled, the client crops 80 logical pixels from the top and 8 from each remaining edge to keep the controls and borders out of the shared image. Window shares retain the full window.

Sharing records exactly the window or display you choose, including minimized windows and windows with identical titles. This needs Plasma 6.8 or later. On older versions, or if the integration is unavailable or fails, the system picker handles source selection.

</details>

## Notifications

![Three notification cards: a message with a reply field, a meeting that has started, and an incoming call](docs/images/notifications.png)

- Reply to messages and handle incoming calls from desktop notifications. A new card leaves the keyboard in your current app. Click the reply field to type, or the message to open Teams. Cards show initials until the profile picture from Teams is ready. Extra windows suppress duplicate notification sounds.

## Calls and audio

- Start or join calls in a separate window from a chat, a popped-out chat, the calendar or a Teams link. The pre-join screen stays open for you to confirm your settings. Dedicated call windows close after you hang up.

Right-click the Teams tray icon to choose **Lautsprecher** (speaker) and **Mikrofon** (microphone). The client remembers the PipeWire device names and moves Teams streams back when those devices reconnect. Choose **Systemstandard** to follow the desktop default again. These choices leave the system defaults and screen-share audio capture alone.

### Rotate to Mute

Raise the headset boom to mute Teams. Lowering it restores the mic only if the app muted it during this call. Joining muted or using the Teams mic controls takes precedence. You can turn this feature off in the tray menu under **Rotate to Mute (Mikrofonarm)**. It is on by default.

<details>
<summary><b>How Rotate to Mute detects the headset</b></summary>

The app follows the headset Teams is using during a single active call. PipeWire must report a source mute or zero input volume on every channel, as observed on a Logitech Zone Vibe 100 over Bluetooth. Moving that same input slider to zero also triggers the feature. The detector reads device settings without opening an audio stream. It never changes system volume or microphone settings.

The client leaves the pre-join screen alone. After a device change, a disconnected headset or overlapping calls, it leaves a muted Teams mic muted. Use the Teams button to unmute in those cases. A headset that only cuts its audio internally cannot update the Teams icon through this feature.

</details>

<details>
<summary><b>Chats beside a call, and the microphone over Remote Desktop</b></summary>

For incoming calls and meeting cards that Teams handles directly, the client leaves the connection in place and shows a preloaded chat window alongside it when available. The chat stays open if you used it during the call. Otherwise it returns to the background. The client avoids loading a fresh Teams session during a call because that can interfere with the microphone. A link from another program never replaces a window with a call, preview, or active share. If no other chat window is ready, a notification asks you to open the link after the call.

Over KRdp the virtual microphone could wake up silent: others heard nothing and Teams showed no error. The installer adds `~/.config/pipewire/client.conf.d/teams-companion.conf` to prevent this. It takes effect with the next remote desktop connection.

</details>

## Chat and links

- Double-click a chat in the list or select **Pop out chat** (**Chat in neuem Fenster öffnen**) in the chat header or its three-dot menu. These controls also work in the full-size chat window beside an incoming call.
- Move from a chat message to its reactions and actions with a short grace period for small slips near the toolbar.
- Open `msteams:` and `https:` Teams links with `teams-app <link>` and use an existing Microsoft Identity Broker for sign-in.
- Copy a selected URL with Ctrl + C or use **Link kopieren** to copy a clickable page title. **Linkadresse kopieren** copies just the address.
- Paste a URL with Ctrl + V. The editor inserts the URL immediately and adds a title while the link and caret remain in place. Titles come from the clipboard or the default local Edge, Chrome, or Chromium history. An in-page anchor can match the underlying page. The full link target is preserved. If those sources have no title, the client can request it from a public HTTPS page. The address stays visible if no title is available.

<details>
<summary><b>Link titles and privacy</b></summary>

Edge and remote desktop sessions sometimes copy only the URL. If Edge is still saving a new page to its history, Teams Companion checks locally again for a few seconds while the caret remains at the pasted link. A shortened link is updated only if its full target still matches. By default, when you paste a single URL into the chat editor and no local title is available, the client requests the page directly. The website can see the request, including the path, query and your IP address. This happens before you send the message. There is no third-party preview service, authentication, browser cookie, JavaScript execution or cross-host redirect. The lookup skips private network addresses, nonstandard ports and common account or action links. Some signed or private pages may have no usable title.

Use **Ctrl + Shift + V** to paste plain text without a lookup. To disable online lookups entirely, uncheck **Seitentitel beim Einfügen online abrufen** in the Teams tray menu.

</details>

## Office desktop integration

With the Microsoft 365 launcher installed at `~/.local/bin/ms365`, choose **Open in desktop app** for a Word, Excel or PowerPoint file. Teams Companion hands `ms-word:`, `ms-excel:` and `ms-powerpoint:` links to `ms365 open-uri` when they point to an Office file on `https://<tenant>.sharepoint.com`. View requests open read-only in Excel. The launcher declines them for Word and PowerPoint and tells you to use the browser. The Office app handles sign-in and file access. If a page from outside Microsoft is embedded in Teams, Teams Companion asks before it opens the file.

For a direct file link, you can also right-click and select **In Microsoft Word öffnen**, **Excel** or **PowerPoint**. Normal browser links and system file associations stay unchanged. If the launcher is missing, the file URL opens in the browser.

## Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| Show or hide Teams | Meta + Shift + T |
| Toggle the microphone in the call window | Meta + Shift + M |
| Paste as plain text | Ctrl + Shift + V |
| Quit the app | Ctrl + Q |

Closing the main window leaves Teams running in the background.

## Optional chat interface for Codex and Claude Code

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

## Development

<details>
<summary><b>Local tests</b></summary>

The tests use sample data and local HTML pages. The window tests require a graphical session. The last test starts a temporary KWin desktop and PipeWire server for pop-out chats, message hover, notifications, call window visibility and focus, clipboard and device tests. It simulates headset mute and gain events, manual overrides and simultaneous calls. It also checks overlapping windows, mouse input through the red border, and sound on a cloned track using a synthetic tone. Screen sharing runs through the real desktop portal. It needs `kwin_wayland`, `xdg-desktop-portal`, `kdialog`, `dbus-run-session`, WirePlumber and `pacat`.

```bash
E="$HOME/.local/share/teams-app/electron/electron"
ELECTRON_RUN_AS_NODE=1 "$E" tests/link-title.js
python3 -B tests/web-title.py
ELECTRON_RUN_AS_NODE=1 "$E" tests/presenter-placement.js
"$E" tests/call-windows.js
"$E" tests/office.js
"$E" tests/share-sound.js
./tests/isolated.sh
```

Set `CKEDITOR_BUILD` to the absolute path of a local CKEditor 5 Classic browser build before running `./tests/isolated.sh` to test serialized messages, the clipboard and the chat interface. The tests use local pages with a simulated send button and a private socket. They also exercise MCP when the chat virtual environment is installed or `TEAMS_CHAT_VENV` points to one. The editor tests have been verified with `@ckeditor/ckeditor5-build-classic` 41.4.2.

</details>

<details>
<summary><b>Project layout</b></summary>

- `app/` contains the Electron main process, preload scripts, sharing controls, and notifications.
- `extension/` contains the Teams integration. The app loads `hook.js`, `call-links.js`, `chat-dom.js` and `content.js` at startup.
- `bin/teams-share-portal` lists screens and windows with previews and records the chosen one through KWin.
- `kwin/` manages window placement.

The repository also contains the legacy Edge extension and its systemd services. The Electron client runs without a separate browser extension. In the legacy native messaging template, `@HOME@` stands for the absolute path to the user's home directory.

</details>
