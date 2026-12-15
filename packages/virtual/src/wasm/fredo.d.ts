// Types for the Emscripten output of firmware/web (fredo.js + fredo.wasm).
export interface FredoModule {
  HEAPU8: Uint8Array;
  stringToNewUTF8(text: string): number;
  _free(ptr: number): void;
  _fredo_init(): number;
  _fredo_frame(ms: number): number;
  _fredo_receive(ptr: number): void;
  _fredo_pointer(kind: 0 | 1 | 2, x: number, y: number): void;
  _fredo_scroll(pixels: number): void;
  _fredo_action(action: number): void;
  _fredo_mailbox(): void;
  _fredo_unread(): number;
}
export default function createFredo(hooks: { onSend(json: string): void; onConnect(): void }): Promise<FredoModule>;
