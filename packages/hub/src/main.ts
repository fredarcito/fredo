#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Starts the hub. FREDO_PORT and FREDO_HOST override the defaults; saved
// modules go to $FREDO_HOME/modules (default ~/.fredo/modules), the mailbox's
// cards to $FREDO_HOME/inbox.json.

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { FileModuleStore, fredoHome } from './modules.ts';
import { LINGORA } from './scribe.ts';
import { DEFAULT_HOST, DEFAULT_PORT, startHub } from './server.ts';

const port = Number(process.env.FREDO_PORT ?? DEFAULT_PORT);
const host = process.env.FREDO_HOST ?? DEFAULT_HOST;

// The desktop app writes a key on our stdin (`ps` would show an environment
// variable) and holds it open: when the app goes, however it goes, so do we.
let stop: () => void = () => process.exit(0);
let appKey: string | undefined;
if (process.env.FREDO_APP) {
  const input = createInterface({ input: process.stdin }).on('close', () => stop());
  process.stdin.on('error', () => stop());
  appKey = await new Promise<string>(resolve => input.once('line', resolve));
}

const modules = new FileModuleStore();
const inboxFile = join(fredoHome(), 'inbox.json');
const robotDir = fileURLToPath(new URL('../../virtual/dist/', import.meta.url));
const hub = await startHub({ port, host, modules, inboxFile, notesFile: join(fredoHome(), 'notes.json'), routinesFile: join(fredoHome(), 'routines.json'), toldFile: join(fredoHome(), 'told'), leaveFile: join(fredoHome(), 'mac.json'), hands: { file: join(fredoHome(), 'hands.json'), program: process.env.FREDO_HANDS ?? join(fredoHome(), 'hands', 'buadive') }, memory: { file: join(fredoHome(), 'memory.json') }, backupFile: join(fredoHome(), 'backup.json'), batteryFile: join(fredoHome(), 'battery.jsonl'), meetings: { dir: join(fredoHome(), 'meetings') }, scribe: { dir: join(fredoHome(), 'scribe'), shared: LINGORA }, updates: { file: join(fredoHome(), 'updates.json'), ...(process.env.FREDO_FIRMWARE && { image: process.env.FREDO_FIRMWARE }) }, live: true, assistant: true, lan: { file: join(fredoHome(), 'robots.json') }, watch: { file: join(fredoHome(), 'call.json') }, relay: { file: join(fredoHome(), 'relay.json'), ...(process.env.FREDO_RELAY && { url: process.env.FREDO_RELAY }) }, voice: { file: join(fredoHome(), 'voice.json'), dir: join(fredoHome(), 'voice') }, ...(existsSync(robotDir) && { robotDir }), ...(appKey && { appKey }) });
console.log(`Fredo hub listening on ${hub.url} (robots: ws://${host}:${hub.port}/ws, modules: ${modules.dir}, mailbox: ${inboxFile})`);

stop = () => void hub.close().then(() => process.exit(0));
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
