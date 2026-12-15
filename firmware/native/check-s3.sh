#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="$PWD/build/deps/xtensa-esp-elf/bin:$PATH"
command -v xtensa-esp32s3-elf-g++ >/dev/null || { echo "Add the ESP32-S3 toolchain to PATH" >&2; exit 1; }
cmake -S . -B build/s3 -G Ninja -DCMAKE_TOOLCHAIN_FILE="$PWD/xtensa.cmake" -DCMAKE_BUILD_TYPE=MinSizeRel
cmake --build build/s3 --target fredo_ui -j 8
xtensa-esp32s3-elf-size build/s3/fredo_ui/libfredo_ui.a
