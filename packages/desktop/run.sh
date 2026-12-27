#!/bin/sh
# Builds Fredo.app and opens it like Finder does. Run from a terminal, the hub
# would use the terminal's local network permission instead of Fredo's.
set -eu
cd "$(dirname "$0")"
# macOS remembers what the person allowed by who signed the app; signed by nobody, every
# build is another app and it asks again. This certificate is only of this Mac, never for a release.
if [ -z "${APPLE_SIGNING_IDENTITY:-}" ] && security find-identity -p codesigning | grep -q '"Fredo Local Signing"'; then
  export APPLE_SIGNING_IDENTITY="Fredo Local Signing"
fi
npm run build
built="$PWD/src-tauri/target/release/bundle/macos/Fredo.app"
# Run from Applications: inside Documents, macOS asks for that folder after every build.
app=/Applications/Fredo.app
osascript -e 'if application id "com.usefredo.desktop" is running then tell application id "com.usefredo.desktop" to quit' || true
# It closes its hub first. Opened before it is gone, the new one would not start.
for _ in $(seq 50); do
  pgrep -f "/Fredo.app/Contents/MacOS/" >/dev/null || break
  sleep 0.2
done
if [ -e "$app" ] && [ "$(defaults read "$app/Contents/Info" CFBundleIdentifier 2>/dev/null)" != com.usefredo.desktop ]; then
  echo "$app is another app: move it away first" >&2
  exit 1
fi
rm -rf "$app"
mv "$built" "$app"
# For example, `npm run desktop -- --welcome` shows the first run again.
# As Finder opens it: npm's PATH has folders inside Documents, and macOS would
# stop everything to ask whether Fredo may read them.
opened() { env -i HOME="$HOME" USER="$USER" SHELL="$SHELL" PATH=/usr/bin:/bin:/usr/sbin:/sbin open "$app" "$@"; }
if [ $# -gt 0 ]; then opened --args "$@"; else opened; fi
echo "Fredo está en la barra de menú. Registro del hub: ~/Library/Logs/com.usefredo.desktop/hub.log"
