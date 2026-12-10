#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Starts the hub. FREDO_PORT and FREDO_HOST override the defaults.

import { DEFAULT_HOST, DEFAULT_PORT, startHub } from './server.ts';

const port = Number(process.env.FREDO_PORT ?? DEFAULT_PORT);
const host = process.env.FREDO_HOST ?? DEFAULT_HOST;

const hub = await startHub({ port, host });
console.log(`Fredo hub listening on ${hub.url} (robots: ws://${host}:${hub.port}/ws)`);

const stop = () => void hub.close().then(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
