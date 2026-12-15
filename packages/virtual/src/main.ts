// Fredo's virtual robot: the board's own UI (firmware/components/fredo_ui),
// compiled to WebAssembly by firmware/web/build.sh and drawn in a canvas.
// This file only gives it a clock, input and the hub socket, like the board.

import createFredo from './wasm/fredo.js';

const SIZE = 466;
const params = new URLSearchParams(location.search);
// Standalone Vite uses the default hub. A packaged robot follows its origin,
// including a non-default FREDO_PORT.
const socketUrl = new URL('/ws', location.href);
socketUrl.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
if (import.meta.env.DEV) socketUrl.port = '7777';
const hubUrl = params.get('hub') ?? socketUrl.href;

const canvas = document.querySelector<HTMLCanvasElement>('#screen')!;
const ctx = canvas.getContext('2d')!;

let socket: WebSocket | null = null;
const fredo = await createFredo({
  onSend(json) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(json);
  },
  onConnect() {
    connect();
  },
});

function receive(text: string): void {
  const ptr = fredo.stringToNewUTF8(text);
  fredo._fredo_receive(ptr);
  fredo._free(ptr);
}

// Same handshake and reconnect rule as the board (firmware/native/hub.mm).
function connect(): void {
  socket = new WebSocket(hubUrl);
  socket.onopen = () => socket?.send(JSON.stringify(
    { type: 'hello', protocol: 1, robot: { kind: 'virtual', name: 'Fredo virtual' } }));
  socket.onmessage = (e) => { if (typeof e.data === 'string') receive(e.data); };
  socket.onclose = () => {
    receive('{"type":"offline"}');
    setTimeout(connect, 2000);
  };
}

const t0 = performance.now();
const pixels = fredo._fredo_init();
const view = () => new ImageData(new Uint8ClampedArray(fredo.HEAPU8.buffer as ArrayBuffer, pixels, SIZE * SIZE * 4), SIZE, SIZE);
let image = view();
ctx.putImageData(image, 0, 0);

// Input in panel coordinates, like the touch controller.
const at = (e: PointerEvent): [number, number] => {
  const r = canvas.getBoundingClientRect();
  return [Math.round((e.clientX - r.left) * SIZE / r.width), Math.round((e.clientY - r.top) * SIZE / r.height)];
};
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  fredo._fredo_pointer(0, ...at(e));
});
canvas.addEventListener('pointermove', (e) => { if (e.buttons) fredo._fredo_pointer(1, ...at(e)); });
canvas.addEventListener('pointerup', (e) => fredo._fredo_pointer(2, ...at(e)));
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  fredo._fredo_scroll(-e.deltaY);
}, { passive: false });

// Ui::Action order: Menu, Back, Next, Previous, Up, Down, Select, NextExpression.
const keys: Record<string, number> = { Escape: 1, ArrowRight: 2, ArrowLeft: 3, ArrowUp: 4, ArrowDown: 5, Enter: 6, ' ': 7 };
addEventListener('keydown', (e) => {
  if (e.key === 'i') fredo._fredo_mailbox();
  else if (e.key in keys) {
    e.preventDefault();
    fredo._fredo_action(keys[e.key]!);
  }
});

function frame(now: number): void {
  if (fredo._fredo_frame(Math.round(now - t0))) {
    // Memory can grow; rebuild the view if the heap moved.
    if (image.data.buffer !== fredo.HEAPU8.buffer) image = view();
    ctx.putImageData(image, 0, 0);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
