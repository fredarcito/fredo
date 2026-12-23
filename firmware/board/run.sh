#!/bin/sh
# Builds Fredo for the board, flashes it over USB and shows its log (Ctrl+] quits).
#   --build  only compiles
#   --bench  the UI walks by itself and the log shows frames per second
set -eu
cd "$(dirname "$0")"
idf="${IDF_PATH:-$HOME/esp/esp-idf-v6.0.3}"
if [ ! -f "$idf/export.sh" ]; then
  echo "Install ESP-IDF 6.0.3 first: see firmware/README.md" >&2
  exit 1
fi
export IDF_PATH="$idf"
. "$idf/export.sh" >/dev/null
build="$PWD/build"
set -- "${1:-}"
[ "$1" = "--bench" ] && build="$PWD/build/bench"
if [ "$1" = "--bench" ]; then
  idf.py -B "$build" -D SDKCONFIG="$build/sdkconfig" -D FREDO_BENCH=1 build
else
  idf.py -B "$build" -D SDKCONFIG="$build/sdkconfig" build
fi
[ "$1" = "--build" ] && exit 0
port="${FREDO_PORT:-$(ls /dev/cu.usbmodem* 2>/dev/null | head -1)}"
if [ -z "$port" ]; then
  echo "No board found: connect it with a USB data cable" >&2
  exit 1
fi
if [ -t 0 ]; then
  exec idf.py -B "$build" -p "$port" flash monitor
fi
exec idf.py -B "$build" -p "$port" flash
