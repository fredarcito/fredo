// Fredo's face as data: the spec (spec/face.json, moves.json, palettes.json)
// and its types. The face itself is drawn by the firmware UI in C++
// (firmware/components/fredo_ui), on the board and, compiled to WebAssembly,
// in the virtual robot.
export { defaultSpec } from './spec.ts';
export { headPath } from './head.ts';
export * from './types.ts';
