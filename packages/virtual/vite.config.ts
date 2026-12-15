import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5174, open: true },
  // main.ts waits for the WebAssembly UI with top-level await.
  build: { target: 'esnext' },
});
