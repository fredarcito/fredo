Fredo's virtual robot: the board's own UI (`firmware/components/fredo_ui`),
compiled to WebAssembly and drawn in a browser canvas, driven by the hub over
WebSocket. There is one implementation of the face and its screens: the C++ one
that runs on the board.

- `src/main.ts`: the host. It gives the UI a clock, pointer and keyboard input,
  and the hub socket, like the board does.
- `src/wasm/`: the compiled UI (`fredo.js`, `fredo.wasm`), committed so
  `npm run virtual` works without Emscripten. Rebuild it with
  `sh firmware/web/build.sh` after changing the firmware UI (needs
  `brew install emscripten`).

Keys: `i` opens the mailbox, arrows move, Enter selects, Escape goes back,
Space cycles expressions. `?hub=ws://…/ws` uses another hub.

The TypeScript face and shell under `src/robot.ts` and `src/ui/` are no longer
loaded by the page; they are retired in the next step of the plan.
