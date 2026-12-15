# @usefredo/pet-darwin

Fredo's floating pet for macOS 13 or later, on Apple silicon and Intel. It is
the device's C++/LVGL interface in a native window, and it connects to the
local hub at `http://127.0.0.1:7777` (`FREDO_PORT` changes the port).

You don't install this package yourself. `usefredo` brings it on a Mac as an
optional dependency, and `npx usefredo` opens the pet when no robot is connected.

Build it from the repository with `npm run pack:pet`. That compiles
`bin/fredo_pet` as a universal binary and packs it.

MIT. Third-party code in the binary (LVGL, Lucide, Space Grotesk) keeps its
notices in `THIRD_PARTY_NOTICES.md`.
