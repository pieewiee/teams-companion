# Teams Companion

An unofficial Microsoft Teams desktop client for Fedora and KDE Plasma 6 on Wayland. It runs the Teams web app in Electron and integrates calls, notifications, and screen sharing with the KDE desktop.

## Features

- Move from a chat message to its reactions and actions with a short grace period for small slips near the toolbar.
- Start or join calls in a separate window from a chat, a popped-out chat, the calendar or a Teams link. The pre-join screen stays open for you to confirm your settings. Dedicated call windows close after you hang up.
- Share a screen or window with a red border and a draggable presenter toolbar. Turn computer audio on or off at any point without restarting the share.
- Reply to messages and handle incoming calls from desktop notifications. A new card leaves the keyboard in your current app. Click the reply field to type, or the message to open Teams. Cards show initials until the profile picture from Teams is ready. Extra windows suppress duplicate notification sounds.
- Copy a selected URL with Ctrl + C or use **Link kopieren** to copy a clickable page title. **Linkadresse kopieren** copies just the address.
- Paste a URL with Ctrl + V. The editor inserts the URL immediately and adds a title while the link and caret remain in place. Titles come from the clipboard or the default local Edge, Chrome, or Chromium history. An in-page anchor can match the underlying page. The full link target is preserved. If those sources have no title, the client can request it from a public HTTPS page. The address stays visible if no title is available.
- Open `msteams:` links and use an existing Microsoft Identity Broker for sign-in.

## Installation

The client requires KDE Plasma 6, KWin, PipeWire with the PulseAudio interface, `pactl`, `parec`, the KDE desktop portal, Python 3 with PyGObject, GStreamer with PipeWire support, KDE configuration tools, and `qdbus-qt6`. It has been tested with Electron 45.6.1 on Linux x86-64.

**Before installing**, back up any custom settings in `~/.config/xdg-desktop-portal/kde-portals.conf`. The installer replaces this file, installs KWin rules, registers Teams links, enables autostart, and removes the legacy Teams Toast integration.

1. Download the [Electron release archive](https://github.com/electron/electron/releases/tag/v45.6.1) for Linux x86-64. Extract the entire archive into `~/.local/share/teams-app/electron/`. The executable should be at `~/.local/share/teams-app/electron/electron`.
2. Run these commands from the repository root.

   ```bash
   ./install.sh
   ~/.local/bin/teams-app
   ```

3. After the first installation, sign out of KDE and back in to load the portal configuration and KWin rules.

Keep the repository in place. The launcher in `~/.local/bin` is a symbolic link to the project.

## Excel desktop integration

With the Microsoft 365 launcher installed at `~/.local/bin/ms365`, choose **Open in desktop app** for a SharePoint Online workbook. Teams Companion sends `ms-excel:` view and edit requests for direct HTTPS `.xlsx` paths on `<tenant>.sharepoint.com` to Excel. View requests use read-only mode. Excel handles sign-in and file access.

For a direct workbook link, you can also right-click and select **In Microsoft Excel öffnen**. Normal browser links and system file associations stay unchanged. If the launcher is missing, the workbook URL opens in the browser.

## Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| Show or hide Teams | Meta + Shift + T |
| Toggle the microphone in the call window | Meta + Shift + M |
| Paste as plain text | Ctrl + Shift + V |
| Quit the app | Ctrl + Q |

Closing the main window leaves Teams running in the background.

## Link titles and privacy

Edge and remote desktop sessions sometimes copy only the URL. If Edge is still saving a new page to its history, Teams Companion checks locally again for a few seconds while the caret remains at the pasted link. A shortened link is updated only if its full target still matches. By default, when you paste a single URL into the chat editor and no local title is available, the client requests the page directly. The website can see the request, including the path, query and your IP address. This happens before you send the message. There is no third-party preview service, authentication, browser cookie, JavaScript execution or cross-host redirect. The lookup skips private network addresses, nonstandard ports and common account or action links. Some signed or private pages may have no usable title.

Use **Ctrl + Shift + V** to paste plain text without a lookup. To disable online lookups entirely, uncheck **Seitentitel beim Einfügen online abrufen** in the Teams tray menu.

## Screen sharing and privacy

When you share a window, the red border follows its inside edge. Other windows cover the border wherever they cover the shared window. Sharing an entire display keeps the border at the display edges. Window borders need KWin's stacking constraints (Plasma 6.5 or later) and capture exclusion. If KWin cannot safely position the border, the toolbar remains available.

The expanded toolbar has these controls.

- **Sound aus / Sound an** toggles the selected sound source without restarting the presentation.
- **Wechseln** switches between a screen and a window while keeping the outgoing video track and audio selection. The last frame stays visible during selection. Cancel to continue with the original source.
- **Vorschau** shows a small local preview of the outgoing image before video encoding. Click again to hide it.
- **Tonquelle** shares one active playback stream or the whole system output. Start playback first to make an application appear. Choosing a source turns its sound on immediately. Muting and unmuting retains the selected stream for the current share. If it disappears, choose another stream.

**Sound starts muted** unless you explicitly include it in the picker. The client prepares a local loopback stream at the start, so the desktop may show an audio capture indicator. While muted the input is disabled and disconnected, and Teams receives silence. Turning on sound shares the entire system output, including other apps during a window share, unless you select an individual application. A new presentation starts with a fresh selection.

During a presentation, the client hides its notification cards and requests Do Not Disturb from Plasma. It releases its own request when sharing ends. Plasma exceptions can still apply.

When you share a full screen over KRdp with the toolbar enabled, the client crops 80 logical pixels from the top and 8 from each remaining edge to keep the controls and borders out of the shared image. Window shares retain the full window.

The built-in picker uses the KDE desktop portal. If the integration is unavailable, the system picker handles source selection.

## Call windows and audio

For incoming calls and meeting cards that Teams handles directly, the client leaves the connection in place and shows a preloaded chat window alongside it when available. The chat stays open if you used it during the call. Otherwise it returns to the background. The client avoids loading a fresh Teams session during a call because that can interfere with the microphone.

Right-click the Teams tray icon to choose **Lautsprecher** (speaker) and **Mikrofon** (microphone). The client remembers the PipeWire device names and moves Teams streams back when those devices reconnect. Choose **Systemstandard** to follow the desktop default again. These choices leave the system defaults and screen-share audio capture alone.

## Local tests

The tests use sample data and local HTML pages. The window tests require a graphical session. The last test starts a temporary KWin desktop and PipeWire server for message hover, notifications, call window visibility and focus, clipboard and device tests. It also checks overlapping windows, mouse input through the red border, and sound on a cloned track using a synthetic tone. It needs `kwin_wayland`, `kdialog`, `dbus-run-session`, WirePlumber and `pacat`.

```bash
E="$HOME/.local/share/teams-app/electron/electron"
ELECTRON_RUN_AS_NODE=1 "$E" tests/link-title.js
python3 -B tests/web-title.py
ELECTRON_RUN_AS_NODE=1 "$E" tests/presenter-placement.js
"$E" tests/call-windows.js
"$E" tests/excel.js
"$E" tests/share-sound.js
./tests/isolated.sh
```

To test the serialized CKEditor message as well as native clipboard behavior, set `CKEDITOR_BUILD` to the absolute path of a local CKEditor 5 Classic browser build before running `./tests/isolated.sh`. The test has been verified with `@ckeditor/ckeditor5-build-classic` 41.4.2.

## Project layout

- `app/` contains the Electron main process, preload scripts, sharing controls, and notifications.
- `extension/` contains the Teams integration. The app loads `hook.js` and `content.js` at startup.
- `bin/teams-share-portal` integrates screen and window selection with KDE.
- `kwin/` manages window placement.

The repository also contains the legacy Edge extension and its systemd services. The Electron client runs without a separate browser extension. In the legacy native messaging template, `@HOME@` stands for the absolute path to the user's home directory.
