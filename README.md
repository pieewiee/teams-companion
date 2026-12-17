# Teams Companion

An unofficial Microsoft Teams desktop client for Fedora and KDE Plasma 6 on Wayland. It runs the Teams web app in Electron and integrates calls, notifications, and screen sharing with the KDE desktop.

## Features

- Open chats and calls in separate windows. Call windows close when you hang up.
- Share a screen or window with a red border and a draggable presenter toolbar. Turn computer audio on or off at any point without restarting the share.
- Reply to messages and handle incoming calls from desktop notifications. Extra windows suppress duplicate notification sounds.
- Paste a URL as a clickable page title. The app checks the clipboard first, then looks for an exact URL match in the default local Edge, Chrome, or Chromium history. It does not fetch the page. If no title is available, the URL stays visible.
- Open `msteams:` links and use an existing Microsoft Identity Broker for sign-in.

## Installation

The client requires KDE Plasma 6, KWin, PipeWire, the KDE desktop portal, Python 3 with PyGObject, GStreamer with PipeWire support, KDE configuration tools, and `qdbus-qt6`. It has been tested with Electron 45.6.1 on Linux x86-64.

**Before installing**, back up any custom settings in `~/.config/xdg-desktop-portal/kde-portals.conf`. The installer replaces this file, installs KWin rules, registers Teams links, enables autostart, and removes the legacy Teams Toast integration.

1. Download the [Electron release archive](https://github.com/electron/electron/releases/tag/v45.6.1) for Linux x86-64. Extract the entire archive into `~/.local/share/teams-app/electron/`. The executable should be at `~/.local/share/teams-app/electron/electron`.
2. Run these commands from the repository root.

   ```bash
   ./install.sh
   ~/.local/bin/teams-app
   ```

3. After the first installation, sign out of KDE and back in to load the portal configuration and KWin rules.

Keep the repository in place. The launcher in `~/.local/bin` is a symbolic link to the project.

## Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| Show or hide Teams | Meta + Shift + T |
| Toggle the microphone in the call window | Meta + Shift + M |
| Paste as plain text | Ctrl + Shift + V |
| Quit the app | Ctrl + Q |

Closing the main window leaves Teams running in the background.

## Screen sharing and privacy

**Sound shares the entire system output**, even when you share a single window. Other applications and notifications may be audible. With Sound off, the share carries a silent audio track.

When you share a full screen over KRdp with the toolbar enabled, the client crops 80 logical pixels from the top and 8 from each remaining edge to keep the controls and borders out of the shared image. Window shares retain the full window.

The built-in picker uses the KDE desktop portal. If the integration is unavailable, the system picker handles source selection.

## Local tests

The tests use sample data and local HTML pages. The window tests require a graphical session.

```bash
E="$HOME/.local/share/teams-app/electron/electron"
ELECTRON_RUN_AS_NODE=1 "$E" tests/link-title.js
ELECTRON_RUN_AS_NODE=1 "$E" tests/presenter-placement.js
"$E" tests/call-windows.js
"$E" tests/share-sound.js
```

## Project layout

- `app/` contains the Electron main process, preload scripts, sharing controls, and notifications.
- `extension/` contains the Teams integration. The app loads `hook.js` and `content.js` at startup.
- `bin/teams-share-portal` integrates screen and window selection with KDE.
- `kwin/` manages window placement.

The repository also contains the legacy Edge extension and its systemd services. The Electron client runs without a separate browser extension. In the legacy native messaging template, `@HOME@` stands for the absolute path to the user's home directory.
