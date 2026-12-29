#!/bin/bash
# Keep test clipboard writes and audio routing on private Wayland and PipeWire servers.
set -eu
cd "$(dirname "$0")"
export E="${E:-$HOME/.local/share/teams-app/electron/electron}"
if [[ -x "$HOME/.local/share/teams-app/chat-venv/bin/python" ]]; then
  export TEAMS_CHAT_VENV="${TEAMS_CHAT_VENV:-$HOME/.local/share/teams-app/chat-venv}"
fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export HOME=$tmp XDG_RUNTIME_DIR="$tmp/run" XDG_CONFIG_HOME="$tmp/config" XDG_DATA_HOME="$tmp/data"
export XDG_CACHE_HOME="$tmp/cache" XDG_STATE_HOME="$tmp/state"
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS PIPEWIRE_REMOTE PIPEWIRE_RUNTIME_DIR PULSE_SERVER
mkdir -m700 "$XDG_RUNTIME_DIR" "$XDG_DATA_HOME"
mkdir -p "$XDG_CONFIG_HOME/pipewire/pipewire.conf.d"
../bin/teams-kwin-rules
echo 'context.properties = { module.raop = false }' > "$XDG_CONFIG_HOME/pipewire/pipewire.conf.d/99-local.conf"
cat > "$tmp/bus.conf" <<'BUS'
<busconfig>
  <type>session</type><listen>unix:tmpdir=/tmp</listen>
  <policy context="default"><allow send_destination="*"/><allow receive_sender="*"/><allow own="*"/></policy>
</busconfig>
BUS
dbus-run-session --config-file="$tmp/bus.conf" -- bash -se <<'SESSION'
cleanup() { kill $(jobs -pr) 2>/dev/null || true; wait || true; }
trap cleanup EXIT
pipewire >"$HOME/pw.log" 2>&1 &
sleep .4
wireplumber -p policy >"$HOME/wp.log" 2>&1 &
QT_FORCE_STDERR_LOGGING=1 KWIN_WAYLAND_NO_PERMISSION_CHECKS=1 kwin_wayland --virtual --width 1366 --height 768 --no-lockscreen --no-global-shortcuts --no-kactivities --socket teams-paste-test >"$HOME/kw.log" 2>&1 &
export WAYLAND_DISPLAY=teams-paste-test
for i in {1..60}; do test -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" && break; sleep .1; done
test -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY"
# KWin uses its own JS engine. A successful Node syntax check is insufficient.
for i in {1..60}; do qdbus-qt6 org.kde.KWin /Scripting >/dev/null 2>&1 && break; sleep .1; done
qdbus-qt6 org.kde.KWin /Scripting org.kde.kwin.Scripting.loadScript "$PWD/../kwin/contents/code/main.js" teams-test
qdbus-qt6 org.kde.KWin /Scripting org.kde.kwin.Scripting.start
sleep .3
if [ "$(qdbus-qt6 org.kde.KWin /Scripting org.kde.kwin.Scripting.isScriptLoaded teams-test)" != true ]; then
  tail -20 "$HOME/kw.log" >&2
  exit 1
fi
echo "OK – KWin loaded the placement script"
ELECTRON_RUN_AS_NODE=1 timeout 15s "$E" chat-service.js
timeout 20s python3 -B share-service.py
if [[ -n "${CKEDITOR_BUILD:-}" ]]; then
  timeout -k 3s 60s "$E" --ozone-platform=wayland --disable-gpu "$PWD/chat-api.js"
fi
timeout 25s "$E" --ozone-platform=wayland --disable-gpu "$PWD/chat-popout.js"
timeout 20s "$E" --ozone-platform=wayland --disable-gpu "$PWD/message-actions.js"
timeout 20s "$E" --ozone-platform=wayland --disable-gpu "$PWD/notification-avatars.js"
timeout 25s "$E" --ozone-platform=wayland --disable-gpu "$PWD/notification-focus.js"
timeout 50s "$E" --ozone-platform=wayland --disable-gpu "$PWD/call-windows.js" --visible
timeout 20s "$E" --ozone-platform=wayland --disable-gpu "$PWD/paste.js"
timeout 25s "$E" --ozone-platform=wayland --disable-gpu "$PWD/idle.js"

export PULSE_SERVER="unix:$XDG_RUNTIME_DIR/pulse/native"
pipewire-pulse >"$HOME/pulse.log" 2>&1 &
for i in {1..60}; do pactl info >/dev/null 2>&1 && break; sleep .1; done
pactl load-module module-null-sink sink_name=Base sink_properties=device.description=Base
pactl set-default-sink Base
# The KRdp microphone must not suspend itself between two recordings, although its stream asks for that.
install -D ../pipewire/teams-companion.conf "$XDG_CONFIG_HOME/pipewire/client.conf.d/teams-companion.conf"
pw-cat --playback --raw --rate 44100 --channels 2 --format s16 \
  -P '{ media.class=Audio/Source node.name=krdp_microphone node.suspend-on-idle=true }' - </dev/zero 2>"$HOME/krdp.log" & mic=$!
mic_state() { pactl list short sources | awk '$2 == "krdp_microphone" { print $NF }'; }
for i in {1..60}; do test -n "$(mic_state)" && break; sleep .1; done
timeout 1s parec --device=krdp_microphone >/dev/null || true
sleep .3
test "$(mic_state)" = IDLE || { echo "KRdp microphone: $(mic_state)" >&2; exit 1; }
kill $mic
echo "OK – KRdp microphone stays awake between recordings"
timeout -k 3s 30s "$E" --ozone-platform=wayland --disable-gpu "$PWD/mic-arm.js"
timeout -k 3s 60s "$E" --ozone-platform=wayland --disable-gpu "$PWD/sharing.js"

# The real portal chain, on purpose without the KDE portal and its dialog.
mkdir -p "$XDG_DATA_HOME/xdg-desktop-portal/portals" "$XDG_CONFIG_HOME/xdg-desktop-portal"
printf '[portal]\nDBusName=org.freedesktop.impl.portal.desktop.teamsapp\nInterfaces=org.freedesktop.impl.portal.ScreenCast\nUseIn=KDE\n' \
  > "$XDG_DATA_HOME/xdg-desktop-portal/portals/teamsapp.portal"
printf '[preferred]\ndefault=none\norg.freedesktop.impl.portal.ScreenCast=teamsapp\n' > "$XDG_CONFIG_HOME/xdg-desktop-portal/portals.conf"
python3 -B ../bin/teams-share-portal >"$HOME/share.log" 2>&1 &
XDG_CURRENT_DESKTOP=KDE /usr/libexec/xdg-desktop-portal >"$HOME/portal.log" 2>&1 &
for i in {1..60}; do busctl --user status org.freedesktop.portal.Desktop >/dev/null 2>&1 && break; sleep .1; done
timeout -k 3s 45s "$E" --ozone-platform=wayland --disable-gpu "$PWD/share-portal.js" || { cat "$HOME/share.log" "$HOME/portal.log" >&2; exit 1; }
pactl load-module module-remap-source master=Base.monitor source_name=MicA source_properties=device.description=MicA
pactl set-default-source MicA
pacat --client-name=teams-app --device=Base --playback --latency-msec=70 </dev/zero &
pacat --client-name=Another --device=Base --playback --latency-msec=70 </dev/zero &
parec --client-name=teams-app --device=MicA >/dev/null &
parec --client-name=teams-app --device=Base.monitor >/dev/null &
ELECTRON_RUN_AS_NODE=1 timeout 20s "$E" audio-devices.js
SESSION
