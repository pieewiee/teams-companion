# Development

## Local tests

The tests use sample data and local HTML pages. The window tests require a graphical session. The last test starts a temporary KWin desktop and PipeWire server for pop-out chats, message hover, notifications, call window visibility and focus, clipboard and device tests. It simulates headset mute and gain events, manual overrides and simultaneous calls. It also checks overlapping windows, mouse input through the red border, and sound on a cloned track using a synthetic tone. Screen sharing runs through the real desktop portal. It needs `kwin_wayland`, `xdg-desktop-portal`, `kdialog`, `dbus-run-session`, WirePlumber and `pacat`.

Run these commands from the repository root.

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

## Project layout

- `app/` contains the Electron main process, preload scripts, sharing controls, and notifications.
- `extension/` contains the Teams integration. The app loads `hook.js`, `call-links.js`, `chat-dom.js` and `content.js` at startup.
- `bin/teams-share-portal` lists screens and windows with previews and records the chosen one through KWin.
- `kwin/` manages window placement.

The repository also contains the legacy Edge extension and its systemd services. The Electron client runs without a separate browser extension. In the legacy native messaging template, `@HOME@` stands for the absolute path to the user's home directory.
