#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Starts the hub. FREDO_PORT and FREDO_HOST override the defaults; saved
// modules go to $FREDO_HOME/modules (default ~/.fredo/modules).

import { FileModuleStore } from './modules.ts';
import { DEFAULT_HOST, DEFAULT_PORT, startHub } from './server.ts';

const port = Number(process.env.FREDO_PORT ?? DEFAULT_PORT);
const host = process.env.FREDO_HOST ?? DEFAULT_HOST;

const modules = new FileModuleStore();
const hub = await startHub({ port, host, modules });
console.log(`Fredo hub listening on ${hub.url} (robots: ws://${host}:${hub.port}/ws, modules: ${modules.dir})`);

const stop = () => void hub.close().then(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
