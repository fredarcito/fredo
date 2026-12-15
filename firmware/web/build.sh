#!/bin/sh
# Builds the shared fredo_ui to WebAssembly. Needs Emscripten (brew install emscripten).
# Reuses the LVGL sources that firmware/native/run.sh downloads and checks.
set -eu
cd "$(dirname "$0")"
if [ ! -f ../native/build/deps/lvgl-9.5.0/CMakeLists.txt ]; then
  echo "LVGL is missing: run 'npm run native -- --test' once first." >&2
  exit 1
fi
emcmake cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build --target fredo -j 8
ls -lh build/fredo.js build/fredo.wasm
