# @fredo/face

Fredo's face as data. The face itself is drawn by the firmware UI in C++
(`firmware/components/fredo_ui`), on the board and, compiled to WebAssembly, in
the virtual robot (`packages/virtual`). Its generator (`generate.mjs`) turns
these files into C++ tables at build time.

| File | What |
| --- | --- |
| `spec/face.json` | Plain data (px on a 404×404 canvas, degrees, ms, hex, shape kinds): emotions, layers, motion (including the mailbox's `motion.attention`). |
| `spec/moves.json` | The motion clips of each expression, as millisecond poses. |
| `spec/palettes.json` | Head colors per expression. |
| `src/types.ts` | `FaceSpec` and the emotion list (`EMOTIONS`, used by `@fredo/protocol`). |
| `src/head.ts` | `headPath`: the head's outline, sampled by the firmware generator. |

```sh
npm test -w @fredo/face   # vitest: spec shape, moves, head outline
```

The visual reference is `design/fredo-cara-prototipo.html`.
