import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { agents } from '../src/agents.ts';
import { addHooks, fredoHooks, codexHooks, mcpArgs, updateSettings } from '../src/claude.ts';

const APP = '/Applications/Fredo.app/Contents/MacOS/fredo-hub';
let files: { claude: string; codex: string };
let actions: NonNullable<Parameters<typeof agents>[2]>;
beforeEach(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fredo-agents-'));
  files = { claude: join(dir, 'settings.json'), codex: join(dir, 'hooks.json') };
  await writeFile(files.claude, '{"model":"opus"}');
  const put = (agent: 'claude' | 'codex') => async (root: string) => {
    await updateSettings(files[agent], s => addHooks(s, root, agent === 'codex' ? codexHooks : fredoHooks));
  };
  actions = {
    files, detect: vi.fn(async (a: string) => a === 'claude' ? 'ready' as const : 'missing' as const),
    codexReady: vi.fn(async () => false),
    hermesState: vi.fn(async () => ({ installed: true, connected: false, review: false })),
    repairHermes: vi.fn(async () => {}),
    openclawState: vi.fn(async () => ({ installed: false, connected: false, review: false })),
    repairOpenclaw: vi.fn(async () => {}),
    connect: { claude: vi.fn(put('claude')), codex: vi.fn(put('codex')), hermes: vi.fn(async () => {}), openclaw: vi.fn(async () => {}) },
    disconnect: { claude: vi.fn(async () => {}), codex: vi.fn(async () => {}), hermes: vi.fn(async () => {}), openclaw: vi.fn(async () => {}) },
  };
});
afterEach(() => vi.unstubAllEnvs());

it('tells how each agent is without changing anything', async () => {
  expect(await agents('/r', [], actions)).toEqual({
    claude: { installed: true, connected: false, review: false },
    codex: { installed: false, connected: false, review: false },
    hermes: { installed: true, connected: false, review: false },
    openclaw: { installed: false, connected: false, review: false },
  });
  expect(await readFile(files.claude, 'utf8')).toBe('{"model":"opus"}');
  expect(actions.codexReady).not.toHaveBeenCalled();
});

it('connects one agent, and says when Codex still needs the person', async () => {
  vi.mocked(actions.detect).mockResolvedValue('login');
  expect(await agents('/r', ['connect', 'codex'], actions)).toMatchObject({
    claude: { connected: false }, codex: { installed: true, connected: true, review: true },
  });
  expect(actions.connect.claude).not.toHaveBeenCalled();
  await expect(agents('/r', ['connect', 'other'], actions)).rejects.toThrow(/other/);
});

it('runs the hooks and the MCP server with the app\'s own Node', async () => {
  vi.stubEnv('FREDO_APP', '1');
  const hooks = JSON.stringify(fredoHooks('/r'));
  expect(hooks).toContain(JSON.stringify(`"${process.execPath}" `).slice(1, -1));
  expect(mcpArgs('/r')).toContain(process.execPath);
  vi.stubEnv('FREDO_APP', '');
  expect(JSON.stringify(fredoHooks('/r'))).toContain('"node --experimental');
});

it('repairs the hooks of an app that moved, and leaves a terminal\'s alone', async () => {
  await agents('/r', ['connect', 'claude'], actions);
  vi.mocked(actions.connect.claude).mockClear();
  await agents('/r', ['repair'], actions, APP);
  expect(actions.connect.claude).not.toHaveBeenCalled(); // `node`, from a terminal

  const moved = (await readFile(files.claude, 'utf8')).replaceAll(/("|\|\| )node /g, '$1\\"/Downloads/Fredo.app/Contents/MacOS/fredo-hub\\" ');
  await writeFile(files.claude, moved);
  await agents('/r', ['repair'], actions, APP);
  expect(actions.connect.claude).toHaveBeenCalledOnce();
  await writeFile(files.claude, moved.replaceAll('/Downloads/', '/Applications/'));
  await agents('/r', ['repair'], actions, APP);
  expect(actions.connect.claude).toHaveBeenCalledOnce();
  // Connected by a version that had no told.ts.
  await writeFile(files.claude, moved.replaceAll('/Downloads/', '/Applications/').replaceAll('told.', 'busy.'));
  await agents('/r', ['repair'], actions, APP);
  expect(actions.connect.claude).toHaveBeenCalledTimes(2);
});
