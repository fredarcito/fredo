#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Starts the hub. FREDO_PORT and FREDO_HOST override the defaults; saved
// modules go to $FREDO_HOME/modules (default ~/.fredo/modules), the mailbox's
// cards to $FREDO_HOME/inbox.json.

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { FileModuleStore, fredoHome } from './modules.ts';
import { DEFAULT_HOST, DEFAULT_PORT, startHub } from './server.ts';

const port = Number(process.env.FREDO_PORT ?? DEFAULT_PORT);
const host = process.env.FREDO_HOST ?? DEFAULT_HOST;

const modules = new FileModuleStore();
const inboxFile = join(fredoHome(), 'inbox.json');
const robotDir = fileURLToPath(new URL('../../virtual/dist/', import.meta.url));
const hub = await startHub({ port, host, modules, inboxFile, live: true, lan: { file: join(fredoHome(), 'robots.json') }, ...(existsSync(robotDir) && { robotDir }) });
console.log(`Fredo hub listening on ${hub.url} (robots: ws://${host}:${hub.port}/ws, modules: ${modules.dir}, mailbox: ${inboxFile})`);

const stop = () => void hub.close().then(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
// The desktop app holds our stdin: when it goes, however it goes, so do we.
if (process.env.FREDO_STOP_WITH_STDIN) process.stdin.on('end', stop).on('error', stop).resume();
