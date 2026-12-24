#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p build/deps
fetch() {
  dir="build/deps/$1"
  archive="build/deps/$2.tar.gz"
  if [ ! -f "$archive" ]; then
    curl -fLsS --retry 2 "$3" -o "$archive.tmp"
    mv "$archive.tmp" "$archive"
  fi
  echo "$4  $archive" | shasum -a 256 -c -
  if [ ! -f "$dir/CMakeLists.txt" ]; then tar -xzf "$archive" -C build/deps; fi
}
fetch lvgl-9.5.0 lvgl https://codeload.github.com/lvgl/lvgl/tar.gz/refs/tags/v9.5.0 34a955cdf3a2d005507b704e87357af669a114523b6d3f77b5344fdc68717bc6
fetch SDL-release-2.32.10 sdl https://codeload.github.com/libsdl-org/SDL/tar.gz/refs/tags/release-2.32.10 03f9d7c191a837525c9cda6406af2f2e48be02b5e7eb03d949cc9f1e9ca41c8b
if [ "${1:-}" = "--pack-pet" ]; then
  # The pet for npm (@usefredo/pet-darwin): one binary for Apple silicon and Intel.
  # It links only macOS frameworks and reads no files, so it runs as it is.
  cmake -S . -B build/universal -G Ninja -DCMAKE_BUILD_TYPE=Release \
    "-DCMAKE_OSX_ARCHITECTURES=arm64;x86_64" -DCMAKE_OSX_DEPLOYMENT_TARGET=13.0
  cmake --build build/universal --target fredo_pet -j 8
  out=../../packages/pet-darwin/bin
  mkdir -p "$out"
  cp build/universal/fredo_pet "$out/fredo_pet"
  strip -x "$out/fredo_pet"
  codesign --force --sign - "$out/fredo_pet"
  exit 0
fi
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
case "${1:-}" in
  --pet|--question|--test-pet|--test-pet-placement|--capture-pet) target=fredo_pet ;;
  *) target=fredo ;;
esac
cmake --build build --target "$target" -j 8
if [ "${1:-}" = "--test" ] && nm build/fredo_ui/libfredo_ui.a 2>/dev/null | grep _ZGV; then
  echo "These statics need code to start: on the board every use of one takes a lock" >&2
  exit 1
fi
if [ "$target" = fredo_pet ]; then
  export FREDO_NODE="$(command -v node)"
  export FREDO_CLI="$PWD/../../packages/cli/src/main.ts"
fi
exec "build/$target" "$@"
