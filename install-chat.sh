#!/bin/bash
# Optional per-user interface. Does not reinstall Teams or touch KDE services.
set -euo pipefail
umask 077
root="$(cd "$(dirname "$0")" && pwd)"
venv="$HOME/.local/share/teams-app/chat-venv"
settings="${XDG_CONFIG_HOME:-$HOME/.config}/teams-app/chat-access"
command="$HOME/.local/bin/teams-chat"
case "${1:-}" in
  "") mode=draft ;;
  --allow-send) mode=send ;;
  *) echo "Usage: ./install-chat.sh [--allow-send]" >&2; exit 2 ;;
esac
if [[ -e "$command" || -L "$command" ]] && [[ ! "$command" -ef "$root/bin/teams-chat" ]]; then
  echo "Another executable already exists at $command" >&2
  exit 1
fi
/usr/bin/python3 -m venv "$venv"
"$venv/bin/python" -I -m pip install --disable-pip-version-check --only-binary=:all: --quiet 'mcp==2.4.0'
"$venv/bin/python" -I -c 'from mcp.server import MCPServer'
mkdir -p "$(dirname "$command")" "$(dirname "$settings")"
if [[ ! -e "$command" ]]; then ln -s "$root/bin/teams-chat" "$command"; fi
if [[ ! -e "$settings" || "$mode" == send ]]; then printf '%s\n' "$mode" > "$settings"; fi
echo "Installed $command. Restart Teams Companion to load the chat interface."
