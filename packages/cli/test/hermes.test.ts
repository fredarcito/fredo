import { chmod, mkdir, mkdtemp, readFile, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { connectHermes, disconnectHermes, hermesState, isEnabled, repairHermes } from '../src/hermes.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const config = (on: boolean) => `_config_version: 59\nplugins:\n  enabled:\n${on ? '    - fredo\n' : ''}    - google\n  disabled: []\n_default_plugins_installed:\n  - google\n`;
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fredo-hermes-cli-'));
  await mkdir(join(dir, 'bin'));
  // Hermes' command, as far as Fredo uses it.
  await writeFile(join(dir, 'on.yaml'), config(true));
  await writeFile(join(dir, 'off.yaml'), config(false));
  await writeFile(join(dir, 'config.yaml'), config(false));
  await writeFile(join(dir, 'bin/hermes'), `#!/bin/sh\necho "$@" >> "${dir}/calls"\n[ "$2" = enable ] && cp "${dir}/on.yaml" "${dir}/config.yaml" || cp "${dir}/off.yaml" "${dir}/config.yaml"\n`);
  await chmod(join(dir, 'bin/hermes'), 0o755);
  vi.stubEnv('HERMES_HOME', dir);
  vi.stubEnv('PATH', `${join(dir, 'bin')}:/usr/bin:/bin`);
});
afterEach(() => vi.unstubAllEnvs());

it('connects, says that a running Hermes must restart, and disconnects', async () => {
  expect(await hermesState()).toEqual({ installed: true, connected: false, review: false });
  await writeFile(join(dir, 'gateway.pid'), '1');
  await utimes(join(dir, 'gateway.pid'), 1, 1);
  await connectHermes(root);
  expect(await hermesState()).toEqual({ installed: true, connected: true, review: true });
  await utimes(join(dir, 'gateway.pid'), new Date(), new Date(Date.now() + 5000));
  expect((await hermesState()).review).toBe(false);
  await disconnectHermes();
  expect(await hermesState()).toEqual({ installed: true, connected: false, review: false });
  expect(await readFile(join(dir, 'calls'), 'utf8')).toBe('plugins enable fredo --no-allow-tool-override\nplugins remove fredo\n');
});

it('updates an old copy, and only if it is connected', async () => {
  await repairHermes(root);
  await expect(readFile(join(dir, 'plugins/fredo/__init__.py'))).rejects.toThrow();
  await connectHermes(root);
  await writeFile(join(dir, 'plugins/fredo/__init__.py'), 'old');
  await repairHermes(root);
  expect(await readFile(join(dir, 'plugins/fredo/__init__.py'), 'utf8')).toContain('def register(ctx)');
});

it('reads only the list of enabled plugins', () => {
  expect(isEnabled(config(true))).toBe(true);
  expect(isEnabled('plugins:\n  enabled:\n    - google\n  disabled:\n    - fredo\n')).toBe(false);
  expect(isEnabled('other:\n  enabled:\n    - fredo\n')).toBe(false);
  expect(isEnabled('')).toBe(false);
});
