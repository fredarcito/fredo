#!/bin/sh
# Builds the shared fredo_ui to WebAssembly for the virtual robot. Needs
# Emscripten (brew install emscripten); only whoever changes the firmware UI
# runs this. The output is committed in packages/virtual/src/wasm, so
# `npm run virtual` works without Emscripten.
# Reuses the LVGL sources that firmware/native/run.sh downloads and checks.
set -eu
cd "$(dirname "$0")"
if [ ! -f ../native/build/deps/lvgl-9.5.0/CMakeLists.txt ]; then
  echo "LVGL is missing: run 'npm run test:native' once first." >&2
  exit 1
fi
emcmake cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build --target fredo -j 8
out=../../packages/virtual/src/wasm
mkdir -p "$out"
cp build/fredo.js build/fredo.wasm "$out/"
ls -lh "$out"
