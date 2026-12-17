#!/bin/bash
# Installiert die Teams-App (Electron). Electron selbst wird unter
# ~/.local/share/teams-app/electron erwartet (ausgepacktes electron-v<Version>-linux-x64.zip).
set -e
P="$(cd "$(dirname "$0")" && pwd)"
[ -x ~/.local/share/teams-app/electron/electron ] || { echo "Electron fehlt unter ~/.local/share/teams-app/electron" >&2; exit 1; }
mkdir -p ~/.local/bin ~/.local/share/applications ~/.local/share/icons/hicolor/256x256/apps
ln -sf "$P/bin/teams-app" ~/.local/bin/teams-app
install -m 644 "$P/app/icon.png" ~/.local/share/icons/hicolor/256x256/apps/teams-app.png
# Plasma kann beim Autostart einen anderen PATH haben als die Shell.
desktop=~/.local/share/applications/teams-app.desktop
while IFS= read -r line; do
  case "$line" in
    "Exec=teams-app "*) printf 'Exec="%s" %s\n' "$HOME/.local/bin/teams-app" "${line#Exec=teams-app }" ;;
    *) printf '%s\n' "$line" ;;
  esac
done < "$P/applications/teams-app.desktop" > "$desktop"
xdg-mime default teams-app.desktop x-scheme-handler/msteams
mkdir -p ~/.config/autostart
sed 's/ %u$/ --hidden/' "$desktop" > ~/.config/autostart/teams-app.desktop

# Bildschirmfreigabe mit eigener Auswahl: bin/teams-share-portal als ScreenCast-Teil vor dem KDE-Portal.
# Wirksam nach "systemctl --user restart xdg-desktop-portal" oder der nächsten Anmeldung.
# Rückbau: die drei Dateien löschen und das Portal neu starten.
mkdir -p ~/.local/share/dbus-1/services ~/.local/share/xdg-desktop-portal/portals ~/.config/xdg-desktop-portal
printf '[D-BUS Service]\nName=org.freedesktop.impl.portal.desktop.teamsapp\nExec=%s\n' "$P/bin/teams-share-portal" \
  > ~/.local/share/dbus-1/services/org.freedesktop.impl.portal.desktop.teamsapp.service
printf '[portal]\nDBusName=org.freedesktop.impl.portal.desktop.teamsapp\nInterfaces=org.freedesktop.impl.portal.ScreenCast\nUseIn=KDE\n' \
  > ~/.local/share/xdg-desktop-portal/portals/teamsapp.portal
{ cat /usr/share/xdg-desktop-portal/kde-portals.conf; echo "org.freedesktop.impl.portal.ScreenCast=teamsapp;kde"; } \
  > ~/.config/xdg-desktop-portal/kde-portals.conf
busctl --user call org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus ReloadConfig >/dev/null || true

# Benachrichtigungskarten zeigt die App selbst (app/toast.html); das KWin-Skript hält sie unten rechts,
# die Fensterregel verhindert, dass sie beim Erscheinen den Fokus nehmen. Der frühere GTK-Dienst entfällt.
systemctl --user disable --now teams-toast.service 2>/dev/null || true
rm -f ~/.local/bin/teams-toast ~/.config/systemd/user/teams-toast.service ~/.local/share/dbus-1/services/net.local.TeamsToast.service
systemctl --user daemon-reload
mkdir -p ~/.local/share/kwin/scripts
rm -rf ~/.local/share/kwin/scripts/teams-companion
cp -r "$P/kwin" ~/.local/share/kwin/scripts/teams-companion
kwriteconfig6 --file kwinrc --group Plugins --key teams-companionEnabled true
kw() { kwriteconfig6 --file kwinrulesrc --group "$R" --key "$1" "$2"; }
rule() {      # rule <Gruppe> <Beschreibung> <Titel-Regex>: Hilfsfenster der App, weitere Schlüssel danach mit kw
  R=$1
  kw Description "$2"
  kw wmclass teams-app; kw wmclassmatch 1; kw wmclasscomplete false
  kw title "$3"; kw titlematch 3
  kw above true; kw aboverule 2
  kw noborder true; kw noborderrule 2
  kw skiptaskbar true; kw skiptaskbarrule 2
  kw skippager true; kw skippagerrule 2
  kw skipswitcher true; kw skipswitcherrule 2
  kw desktops ""; kw desktopsrule 2
  order=$(kreadconfig6 --file kwinrulesrc --group General --key Order)
  case ",$order," in *",$R,"*) ;; *) order="${order:+$order,}$R";; esac
  kwriteconfig6 --file kwinrulesrc --group General --key Order "$order"
  kwriteconfig6 --file kwinrulesrc --group General --key count "$(echo "$order" | tr ',' '\n' | grep -c .)"
}
rule teams-toast "Teams-Benachrichtigungen" "^Teams-Benachrichtigung"
kw fsplevel 4; kw fsplevelrule 2          # beim Erscheinen nie Fokus nehmen, per Klick aber schon (Antworten)
rule teams-share "Teams-Freigabeleiste und -rahmen" "^Teams-Freigabe"
kw acceptfocus false; kw acceptfocusrule 2    # nie Fokus; Klicks auf "Präsentation beenden" kommen trotzdem an
qdbus-qt6 org.kde.KWin /Scripting org.kde.kwin.Scripting.unloadScript teams-companion >/dev/null 2>&1 || true   # neu laden
qdbus-qt6 org.kde.KWin /KWin reconfigure >/dev/null 2>&1 || true
