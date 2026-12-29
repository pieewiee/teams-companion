<p align="center">
  <img src="app/icon.png" width="112" alt="">
</p>

<h1 align="center">Teams Companion</h1>

<p align="center"><strong>Microsoft Teams that feels at home on KDE Plasma.</strong><br>
One-click screen sharing, desktop notifications and separate call windows on Wayland.</p>

<p align="center">
  <img src="https://img.shields.io/badge/Fedora-KDE-51A2DA?style=flat-square&logo=fedora&logoColor=white" alt="Fedora KDE">
  <img src="https://img.shields.io/badge/Plasma-6-1D99F3?style=flat-square&logo=kdeplasma&logoColor=white" alt="Plasma 6">
  <img src="https://img.shields.io/badge/Wayland-native-FFBC00?style=flat-square&logo=wayland&logoColor=white" alt="Wayland native">
  <img src="https://img.shields.io/badge/Electron-45.6.1-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron 45.6.1">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-6A55E0?style=flat-square" alt="License MIT"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> •
  <a href="#features">Features</a> •
  <a href="#documentation">Documentation</a> •
  <a href="docs/development.md">Development</a>
</p>

<p align="center">
  <img src="docs/images/overview.png" alt="A shared window with a red border and the presenter toolbar at the top of the screen">
</p>

---

Teams Companion is an unofficial desktop client for Fedora and KDE Plasma 6. It runs the Teams web app in Electron and connects calls, notifications and screen sharing to your desktop.

## Quick start

> [!IMPORTANT]
> The installer replaces `~/.config/xdg-desktop-portal/kde-portals.conf`. Back up any custom settings first. It also installs KWin rules and a PipeWire rule for the KRdp microphone, registers Teams links, enables autostart, and removes the legacy Teams Toast integration.

**1. Get Electron** (Linux x86-64)

```bash
mkdir -p ~/.local/share/teams-app/electron
curl -fLO https://github.com/electron/electron/releases/download/v45.6.1/electron-v45.6.1-linux-x64.zip
unzip electron-v45.6.1-linux-x64.zip -d ~/.local/share/teams-app/electron
```

**2. Install and start**

```bash
git clone https://github.com/pieewiee/teams-companion.git
cd teams-companion
./install.sh
~/.local/bin/teams-app
```

**3. Sign out of KDE and back in** once, so the portal configuration and KWin rules load.

Keep the repository in place. The launcher in `~/.local/bin` is a symbolic link to it.

<details>
<summary>Requirements</summary>

KDE Plasma 6, KWin, PipeWire with the PulseAudio interface, `pactl`, `parec`, the KDE desktop portal, Python 3 with PyGObject and GdkPixbuf, KDE configuration tools, and `qdbus-qt6`. Direct source selection for sharing needs Plasma 6.8 or later. Older versions use the system picker.

</details>

## Features

<table>
<tr>
<td width="50%">

### 🖥️ Share with one click

Pick a screen or window right in the Teams share menu, with previews and a sound switch. A red border shows what others see.

[Screen sharing →](docs/screen-sharing.md)

</td>
<td width="50%"><img src="docs/images/share-menu.png" alt="The Teams share menu with a sound switch and previews of one screen and four windows"></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/toolbar.png" alt="The toolbar expanded with microphone, stop, sound and pin controls, and collapsed with a stop button"></td>
<td width="50%">

### 🎛️ Stay in control

Drag the toolbar where you want it. Switch the source, check the outgoing picture, or share the sound of a single app without restarting.

[Presenter toolbar →](docs/screen-sharing.md#presenter-toolbar)

</td>
</tr>
</table>

### 🔔 Answer from the desktop

Reply to messages, join meetings and take calls from a card. New cards leave the keyboard in your current app.

![Three notification cards: a message with a reply field, a meeting that has started, and an incoming call](docs/images/notifications.png)

### And more

- **🪟 Separate windows.** Pop out chats and calls. A link from another program never replaces a running call.
- **🎧 Rotate to Mute.** Raise the headset boom to mute Teams. Your chosen speaker and microphone come back when they reconnect.
- **📄 Office apps.** Open Word, Excel and PowerPoint files from Teams in the desktop apps. [Needs a local Office setup](docs/office.md).
- **🔗 Readable links.** Paste a URL and get its page title. Online lookups can be turned off.
- **🤖 Agent drafts.** Let Codex or Claude Code put a draft into the chat editor for you to review. Off by default.

## Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| Show or hide Teams | Meta + Shift + T |
| Toggle the microphone in the call window | Meta + Shift + M |
| Paste as plain text | Ctrl + Shift + V |
| Quit the app | Ctrl + Q |

Closing the main window leaves Teams running in the background.

## Documentation

| Guide | What you'll find |
| --- | --- |
| [Screen sharing](docs/screen-sharing.md) | Source selection, toolbar, computer sound, Remote Desktop |
| [Calls and audio](docs/calls-and-audio.md) | Notifications, call windows, presence, devices, Rotate to Mute |
| [Chat and links](docs/chat-and-links.md) | Pop-out chats, link titles and privacy |
| [Office](docs/office.md) | Opening files in Word, Excel and PowerPoint |
| [Chat interface](docs/chat-interface.md) | Drafts through MCP or the command line |
| [Development](docs/development.md) | Local tests and project layout |

## License

[MIT](LICENSE)

---

<p align="center"><sub>
Independent project, not affiliated with or endorsed by Microsoft. Microsoft Teams, Word, Excel and PowerPoint are trademarks of the Microsoft group of companies.<br>
All pictures use invented sample data. The title picture combines a real toolbar with a sample window.
</sub></p>
