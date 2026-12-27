#!/bin/sh
# Makes the app that people download, in packages/desktop/release: the installer, what the
# installed ones update themselves with, and latest.json, which tells them. See docs/publicar.md.
#   --check    only says what is missing
#   --dry      without the Apple account, to try everything else (macOS warns when opening it)
#   --publish  also puts it on GitHub, where every installed Fredo finds it
set -eu
cd "$(dirname "$0")"
mode="${1:-}"
case "$mode" in ''|--check|--dry|--publish) ;; *) echo "Unknown option: $mode" >&2; exit 2 ;; esac
keys="${FREDO_KEYS:-$HOME/.fredo-keys}"
version="$(node -p 'require("./package.json").version')"
repo=fredarcito/fredo
missing=0
need() { echo "Falta: $1" >&2; missing=1; }

[ -f "$keys/firmware.pem" ] || need "$keys/firmware.pem, la clave que firma el programa del robot"
[ -f "$keys/app.key" ] || need "$keys/app.key, la clave que firma las actualizaciones de la app"
[ -f "${IDF_PATH:-$HOME/esp/esp-idf-v6.0.3}/export.sh" ] || need "ESP-IDF 6.0.3 (firmware/README.md)"
if [ "$mode" = --dry ]; then
  APPLE_SIGNING_IDENTITY=-
else
  if [ -z "${APPLE_SIGNING_IDENTITY:-}" ]; then
    APPLE_SIGNING_IDENTITY="$(security find-identity -v -p codesigning | sed -n 's/.*"\(Developer ID Application: .*\)"/\1/p' | head -1)"
  fi
  [ -n "$APPLE_SIGNING_IDENTITY" ] || need "el certificado \"Developer ID Application\" de Apple en el Llavero"
  if [ -z "${APPLE_API_ISSUER:-}" ] || [ -z "${APPLE_API_KEY:-}" ] || [ -z "${APPLE_API_KEY_PATH:-}" ]; then
    if [ -z "${APPLE_ID:-}" ] || [ -z "${APPLE_PASSWORD:-}" ] || [ -z "${APPLE_TEAM_ID:-}" ]; then
      need "con qué notarizar: APPLE_ID, APPLE_PASSWORD y APPLE_TEAM_ID"
    fi
  fi
  [ -z "$(git status --porcelain --untracked-files=no)" ] || need "hacer commit de los cambios: lo publicado tiene que estar en el repo"
  ! git rev-parse -q --verify "refs/tags/v$version" >/dev/null || need "subir la versión en packages/desktop/package.json: la $version ya se publicó"
fi
if [ "$missing" = 1 ]; then exit 1; fi
if [ "$mode" = --check ]; then echo "Está todo para publicar la $version."; exit 0; fi

export APPLE_SIGNING_IDENTITY FREDO_RELEASE=1 FREDO_FIRMWARE_KEY="$keys/firmware.pem"
export TAURI_SIGNING_PRIVATE_KEY="$keys/app.key" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}"
out="$PWD/release"
made="$PWD/src-tauri/target/release/bundle"
rm -rf "$out" "$made"
mkdir -p "$out"
npx tauri build --bundles app,dmg --config src-tauri/tauri.release.conf.json
if [ "$mode" != --dry ]; then
  # What someone else's Mac will say.
  spctl --assess --type execute --verbose "$made/macos/Fredo.app"
  xcrun stapler validate "$made/macos/Fredo.app"
fi
case "$(uname -m)" in arm64) arch=aarch64 ;; *) arch=x86_64 ;; esac
cp "$made"/dmg/*.dmg "$out/Fredo-$arch.dmg"
cp "$made/macos/Fredo.app.tar.gz" "$out/Fredo-$arch.app.tar.gz"
node - "$version" "$arch" "$made/macos/Fredo.app.tar.gz.sig" "${FREDO_RELEASE_URL:-https://github.com/$repo/releases/download/v$version}" > "$out/latest.json" <<'JS'
const [version, arch, sig, base] = process.argv.slice(2);
const signature = require('node:fs').readFileSync(sig, 'utf8');
console.log(JSON.stringify({ version, pub_date: new Date().toISOString(), platforms: { [`darwin-${arch}`]: { signature, url: `${base}/Fredo-${arch}.app.tar.gz` } } }, null, 2));
JS
ls -lh "$out"
if [ "$mode" = --publish ]; then
  gh release create "v$version" --repo "$repo" --target "$(git rev-parse HEAD)" --title "Fredo $version" --generate-notes "$out"/*
else
  echo "Está en $out. Nada se publicó."
fi
