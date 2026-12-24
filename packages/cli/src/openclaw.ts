// Fredo's plugin for OpenClaw (packages/hooks/openclaw): OpenClaw's own command
// installs and removes it, and a Gateway that is running takes it at once.

import { execFile } from 'node:child_process';
import { access, constants, readFile, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const home = () => process.env.OPENCLAW_STATE_DIR || join(homedir(), '.openclaw');
const plugin = () => join(home(), 'extensions', 'fredo');
const source = (root: string) => join(root, 'packages/hooks/openclaw');
const text = (path: string) => readFile(path, 'utf8').catch(() => '');
const openclaw = (...args: string[]) => run('openclaw', ['plugins', ...args], { timeout: 120_000 });

export async function openclawState(): Promise<{ installed: boolean; connected: boolean; review: boolean }> {
  const places = (process.env.PATH ?? '').split(delimiter).filter(Boolean).map(dir => join(dir, 'openclaw'));
  const installed = (await Promise.all(places.map(p => access(p, constants.X_OK).then(() => true, () => false)))).includes(true);
  const [code, config] = await Promise.all([text(join(plugin(), 'index.js')), text(join(home(), 'openclaw.json'))]);
  return { installed, connected: code !== '' && !isDisabled(config), review: false };
}

/** Whether openclaw.json (JSON5: it may have comments) turns Fredo off. */
export const isDisabled = (config: string): boolean => /["']?\bfredo["']?\s*:\s*\{[^{}]*["']?\benabled["']?\s*:\s*false/.test(config);

/** Its capability: reading the conversation, for the card that says how a turn ended. */
export async function connectOpenclaw(root: string): Promise<void> {
  await openclaw('install', source(root), '--accept-capabilities', '--force');
}

export async function disconnectOpenclaw(): Promise<void> {
  await openclaw('uninstall', 'fredo', '--force');
}

/** Brings the copy up to date with this Fredo. */
export async function repairOpenclaw(root: string): Promise<void> {
  const { installed, connected } = await openclawState();
  if (!installed || !connected) return;
  for (const name of await readdir(source(root))) {
    if ((await text(join(source(root), name))) !== (await text(join(plugin(), name)))) return connectOpenclaw(root);
  }
}
