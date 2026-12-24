import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { connectOpenclaw, disconnectOpenclaw, isDisabled, openclawState, repairOpenclaw } from '../src/openclaw.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fredo-openclaw-cli-'));
  await mkdir(join(dir, 'bin'));
  await mkdir(join(dir, 'extensions'));
  // OpenClaw's command, as far as Fredo uses it.
  await writeFile(join(dir, 'bin/openclaw'), `#!/bin/sh\necho "$2" >> "${dir}/calls"\nrm -rf "${dir}/extensions/fredo"\n[ "$2" = install ] && cp -R "$3" "${dir}/extensions/fredo" || true\n`);
  await chmod(join(dir, 'bin/openclaw'), 0o755);
  vi.stubEnv('OPENCLAW_STATE_DIR', dir);
  vi.stubEnv('PATH', `${join(dir, 'bin')}:/usr/bin:/bin`);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

it('connects and disconnects with nothing left to the person', async () => {
  expect(await openclawState()).toEqual({ installed: true, connected: false, review: false });
  await connectOpenclaw(root);
  expect(await openclawState()).toEqual({ installed: true, connected: true, review: false });
  await writeFile(join(dir, 'openclaw.json'), '{ plugins: { entries: { "fredo": { "enabled": false } } } }');
  expect((await openclawState()).connected).toBe(false);
  await disconnectOpenclaw();
  expect(await readFile(join(dir, 'calls'), 'utf8')).toBe('install\nuninstall\n');
});

it('updates an old copy, and only if it is connected', async () => {
  await repairOpenclaw(root);
  await connectOpenclaw(root);
  await repairOpenclaw(root);
  await writeFile(join(dir, 'extensions/fredo/index.js'), 'old');
  await repairOpenclaw(root);
  expect(await readFile(join(dir, 'calls'), 'utf8')).toBe('install\ninstall\n');
});

it('knows when it is turned off', () => {
  expect(isDisabled('{"plugins":{"entries":{"fredo":{"enabled":true},"x":{"enabled":false}}}}')).toBe(false);
  expect(isDisabled("{plugins:{entries:{fredo:{enabled:false}}}}")).toBe(true);
  expect(isDisabled('')).toBe(false);
});
