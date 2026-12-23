#!/bin/sh
# Builds Fredo.app and opens it like Finder does. Run from a terminal, the hub
# would use the terminal's local network permission instead of Fredo's.
set -eu
cd "$(dirname "$0")"
npm run build
app="$PWD/src-tauri/target/release/bundle/macos/Fredo.app"
osascript -e 'if application id "com.usefredo.desktop" is running then tell application id "com.usefredo.desktop" to quit' || true
# It closes its hub first. Opened before it is gone, the new one would not start.
for _ in $(seq 50); do
  pgrep -f "$app/Contents/MacOS/" >/dev/null || break
  sleep 0.2
done
# For example, `npm run desktop -- --welcome` shows the first run again.
if [ $# -gt 0 ]; then open "$app" --args "$@"; else open "$app"; fi
echo "Fredo está en la barra de menú. Registro del hub: ~/Library/Logs/com.usefredo.desktop/hub.log"
