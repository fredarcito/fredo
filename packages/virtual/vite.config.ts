import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/robot/' : '/',
  server: { port: 5174, open: true },
  // main.ts waits for the WebAssembly UI with top-level await.
  build: { target: 'esnext' },
}));
