# Teams Companion

Ein inoffizieller Linux-Client für Microsoft Teams auf Fedora mit KDE Plasma 6 und Wayland. Electron lädt die Teams-Webanwendung. Die App ergänzt eigene Fenster, eine Taskleistenintegration und eine Freigabeleiste für KDE.

## Funktionen

- Chats und Anrufe öffnen sich in separaten Fenstern. Nach dem Auflegen schließt sich das Anruffenster.
- Die Freigabe bietet Bildschirm- und Fensterauswahl, rote Rahmen und eine verschiebbare Leiste. Der Computerton lässt sich auch nach dem Start der Freigabe ein- und ausschalten.
- Benachrichtigungskarten bieten Direktantworten und Anrufaktionen. Zusätzliche Fenster unterdrücken doppelte Hinweistöne.
- Beim Einfügen einer einzelnen URL kann die App den Seitentitel als Linktext verwenden. Sie prüft dazu die Zwischenablage und bei Bedarf den exakten URL-Eintrag im lokalen Standardprofil von Edge, Chrome oder Chromium. Dabei ruft sie die Seite nicht ab.
- Die App verarbeitet `msteams:`-Links. Für die Anmeldung kann sie einen vorhandenen Microsoft Identity Broker nutzen.

## Installation

Vorausgesetzt werden KDE Plasma 6, KWin, PipeWire, das KDE-Desktop-Portal, Python 3 mit PyGObject, GStreamer mit PipeWire-Unterstützung, die KDE-Konfigurationswerkzeuge und `qdbus-qt6`. Getestet mit Electron 45.6.1 auf Linux x86-64.

1. Das passende [Electron-Archiv](https://github.com/electron/electron/releases/tag/v45.6.1) herunterladen und vollständig nach `~/.local/share/teams-app/electron/` entpacken. Dort muss die ausführbare Datei `electron` liegen.
2. Im Projektverzeichnis ausführen.

   ```bash
   ./install.sh
   ~/.local/bin/teams-app
   ```

3. Nach der ersten Installation einmal ab- und wieder anmelden, damit die Portal-Auswahl und die KWin-Regeln geladen werden.

Das Skript verlinkt den Starter in `~/.local/bin`. Das Projektverzeichnis muss daher bestehen bleiben. Es registriert die App für den Autostart und für Teams-Links, installiert KWin-Regeln und ersetzt die benutzerspezifische Datei `~/.config/xdg-desktop-portal/kde-portals.conf`. Eigene Anpassungen an dieser Datei vorher sichern. Die ältere Teams-Toast-Integration wird entfernt.

## Bedienung

| Aktion | Tastenkürzel |
| --- | --- |
| Teams anzeigen oder ausblenden | Meta + Umschalt + T |
| Mikrofon im Anruffenster umschalten | Meta + Umschalt + M |
| Unformatierten Text einfügen | Strg + Umschalt + V |
| App vollständig beenden | Strg + Q |

Beim Schließen des Hauptfensters läuft Teams im Hintergrund weiter.

### Freigabe und Datenschutz

Der Schalter „Sound“ teilt die Systemausgabe. Auch bei einer Fensterfreigabe können andere Programme und Benachrichtigungen zu hören sein. Ohne aktivierten Ton bleibt die Audiospur stumm. Bei einer Bildschirmfreigabe über KRdp spart der Client bei aktivierter Leiste oben 80 und an den übrigen Rändern je 8 logische Pixel aus. Fenster werden vollständig übertragen. Die eigene Auswahl setzt das KDE-Portal voraus. Bei fehlender Unterstützung bleibt die Systemauswahl verfügbar.

## Lokale Tests

Die Tests verwenden Beispieldaten und lokale HTML-Seiten. Für die Fenstertests wird eine grafische Sitzung benötigt.

```bash
E="$HOME/.local/share/teams-app/electron/electron"
ELECTRON_RUN_AS_NODE=1 "$E" tests/link-title.js
ELECTRON_RUN_AS_NODE=1 "$E" tests/presenter-placement.js
"$E" tests/call-windows.js
"$E" tests/share-sound.js
```

## Aufbau

- `app/` enthält den Electron-Hauptprozess, Preloads, Freigabedialog und Benachrichtigungen.
- `extension/` enthält die Teams-Integration. Die App bindet `hook.js` und `content.js` beim Start ein.
- `bin/teams-share-portal` ergänzt die KDE-Quellenauswahl für Bildschirmfreigaben.
- `kwin/` steuert die Platzierung der Fenster.

Die ältere Edge-Erweiterung samt Systemd-Diensten ist weiterhin als Quelltext enthalten. Für die Electron-App ist keine separate Browser-Erweiterung erforderlich. In der alten Native-Messaging-Vorlage steht `@HOME@` für den absoluten Pfad zum Benutzerverzeichnis.
