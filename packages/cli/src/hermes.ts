// Fredo's plugin for Hermes Agent (packages/hooks/hermes): a copy of it goes
// into Hermes' home, and Hermes' own command turns it on or off.

import { execFile } from 'node:child_process';
import { access, constants, cp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const home = () => process.env.HERMES_HOME || join(homedir(), '.hermes');
const plugin = () => join(home(), 'plugins', 'fredo');
const source = (root: string) => join(root, 'packages/hooks/hermes');
const time = async (path: string) => (await stat(path).catch(() => null))?.mtimeMs ?? 0;
/** Slow the first time ever: Hermes sets itself up. */
const hermes = (...args: string[]) => run('hermes', ['plugins', ...args], { timeout: 120_000 });

export interface HermesState { installed: boolean; connected: boolean; review: boolean }

/** `review`: Hermes was already running when it was connected, and reads its plugins when it starts. */
export async function hermesState(): Promise<HermesState> {
  const places = (process.env.PATH ?? '').split(delimiter).filter(Boolean).map(dir => join(dir, 'hermes'));
  const installed = (await Promise.all(places.map(p => access(p, constants.X_OK).then(() => true, () => false)))).includes(true);
  const [added, started, config] = await Promise.all([
    time(join(plugin(), 'plugin.yaml')), time(join(home(), 'gateway.pid')),
    readFile(join(home(), 'config.yaml'), 'utf8').catch(() => ''),
  ]);
  const connected = added > 0 && isEnabled(config);
  return { installed, connected, review: installed && connected && started > 0 && started < added };
}

/** Whether `plugins.enabled` of Hermes' config.yaml, as Hermes writes it, lists Fredo. */
export function isEnabled(config: string): boolean {
  const plugins = /^plugins:\n((?:[ \t].*\n|\n)*)/m.exec(`${config}\n`)?.[1] ?? '';
  const enabled = /^([ \t]+)enabled:[ \t]*\n((?:\1[ \t]*- .*\n)*)/m.exec(plugins)?.[2] ?? '';
  return /^[ \t]*- ['"]?fredo['"]?[ \t]*$/m.test(enabled);
}

async function copy(root: string): Promise<void> {
  await rm(plugin(), { recursive: true, force: true });
  await cp(source(root), plugin(), { recursive: true, filter: path => !path.includes('__pycache__') });
}

export async function connectHermes(root: string): Promise<void> {
  await copy(root);
  try {
    await hermes('enable', 'fredo', '--no-allow-tool-override');
  } catch (err) {
    await rm(plugin(), { recursive: true, force: true });
    throw err;
  }
}

export async function disconnectHermes(): Promise<void> {
  // The plugin does nothing once its file is gone, also in a Hermes that is running.
  await hermes('remove', 'fredo');
  await rm(plugin(), { recursive: true, force: true });
}

/** Brings the copy up to date with this Fredo. */
export async function repairHermes(root: string): Promise<void> {
  if (!(await hermesState()).connected) return;
  for (const name of (await readdir(source(root))).filter(n => n !== '__pycache__')) {
    const [ours, theirs] = await Promise.all([source(root), plugin()].map(dir => readFile(join(dir, name), 'utf8').catch(() => '')));
    if (ours !== theirs) return copy(root);
  }
}
