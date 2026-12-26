import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addHooks, fredoHooks, hasHooks, mcpArgs, removeHooks, type Run } from '../src/claude.ts';
import { configureCodex, setup, status, uninstall } from '../src/commands.ts';

const ROOT = '/opt/fredo';
const theirs = {
  env: { FOO: '1' },
  hooks: {
    PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'rtk hook claude' }] }],
    Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }],
  },
};

function fakeClaude() {
  const calls: string[][] = [];
  let registered = false;
  const run: Run = async args => {
    calls.push(args);
    if (args[1] === 'add') registered = true;
    if (args[1] === 'remove') { const was = registered; registered = false; return { code: was ? 0 : 1, out: '' }; }
    if (args[1] === 'get') return { code: registered ? 0 : 1, out: '' };
    return { code: 0, out: '' };
  };
  return { run, calls };
}

describe('hooks in settings', () => {
  it('adds every Fredo hook with absolute paths and keeps what was there', () => {
    const s = addHooks(theirs, ROOT) as typeof theirs & { hooks: Record<string, unknown[]> };
    expect(s.env).toEqual({ FOO: '1' });
    expect(s.hooks.PreToolUse?.[0]).toEqual(theirs.hooks.PreToolUse[0]);
    expect(JSON.stringify(s.hooks.PreToolUse?.[1])).toContain('"matcher":"AskUserQuestion"');
    expect(s.hooks.PreToolUse?.[2]).toMatchObject({ matcher: expect.stringMatching(/^Bash\|/), hooks: [{ async: true }] });
    expect(new RegExp(`^(${s.hooks.PreToolUse?.[2] && (s.hooks.PreToolUse[2] as { matcher: string }).matcher})$`).test('AskUserQuestion')).toBe(false);
    expect(s.hooks.Stop).toHaveLength(2);
    expect(Object.keys(s.hooks).sort()).toEqual(
      ['Notification', 'PermissionRequest', 'PostToolUse', 'PostToolUseFailure', 'PreToolUse', 'Stop', 'UserPromptSubmit'],
    );
    expect(JSON.stringify(s)).toContain('"/opt/fredo/packages/hooks/src/permission-request.ts\\"');
    expect(hasHooks(s)).toBe(true);
  });

  it('does not duplicate when run twice, and follows a moved checkout', () => {
    const twice = addHooks(addHooks(theirs, ROOT), '/new/place');
    expect(twice).toEqual(addHooks(theirs, '/new/place'));
    expect(JSON.stringify(twice)).not.toContain('/opt/fredo');
  });

  it('removing restores the settings exactly', () => {
    expect(removeHooks(addHooks(theirs, ROOT))).toEqual(theirs);
    expect(removeHooks(addHooks({}, ROOT))).toEqual({});
    expect(hasHooks(theirs)).toBe(false);
  });

  it('recognizes the repo hooks written with $CLAUDE_PROJECT_DIR', () => {
    const repo = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node --experimental-strip-types --no-warnings "$CLAUDE_PROJECT_DIR/packages/hooks/src/notify.ts"' }] }] } };
    expect(removeHooks(repo)).toEqual({});
  });

  it('hooks match the events the hooks package handles', () => {
    expect(fredoHooks(ROOT).PermissionRequest?.[0]?.hooks[0]?.timeout).toBe(86400);
  });
});

describe('setup, status and uninstall', () => {
  it('setup then uninstall leaves the files as they were', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fredo-cli-'));
    const settings = join(dir, 'settings.json');
    const original = `${JSON.stringify(theirs, null, 2)}\n`;
    await writeFile(settings, original);
    await mkdir(join(dir, '.claude'));
    const local = join(dir, '.claude', 'settings.local.json');
    await writeFile(local, JSON.stringify(addHooks({ permissions: { allow: ['Bash(ls)'] } }, '$CLAUDE_PROJECT_DIR')));
    const { run, calls } = fakeClaude();
    const log = () => {};
    const env = { root: dir, settings, run, log };

    await setup(env);
    expect(calls).toContainEqual(mcpArgs(dir));
    expect(hasHooks(JSON.parse(await readFile(settings, 'utf8')))).toBe(true);
    expect(JSON.parse(await readFile(local, 'utf8'))).toEqual({ permissions: { allow: ['Bash(ls)'] } });

    const report = await status({ ...env, url: 'http://127.0.0.1:9' });
    expect(report).toMatchObject({ hub: false, hooks: true, mcp: true });

    await uninstall(env);
    expect(await readFile(settings, 'utf8')).toBe(original);
    expect(await status({ ...env, url: 'http://127.0.0.1:9' })).toMatchObject({ hooks: false, mcp: false });
  });

  it('setup creates the settings file when there is none', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fredo-cli-'));
    const settings = join(dir, 'claude', 'settings.json');
    await setup({ root: dir, settings, run: fakeClaude().run, log: () => {} });
    expect(hasHooks(JSON.parse(await readFile(settings, 'utf8')))).toBe(true);
  });

  it('setup stops if Claude cannot register the MCP server', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fredo-cli-'));
    const run: Run = async args => ({ code: args[1] === 'add' ? 1 : 0, out: 'nope' });
    await expect(setup({ root: dir, settings: join(dir, 's.json'), run, log: () => {} })).rejects.toThrow(/nope/);
  });
});

it('migrates linked hooks to installed JavaScript and removes either form', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'usefredo build-'));
  for (const file of ['mcp/src/main', 'hooks/src/permission-request', 'hooks/src/ask-user-question', 'hooks/src/notify', 'hooks/src/busy', 'hooks/src/withdraw']) {
    await mkdir(join(dir, 'packages', file, '..'), { recursive: true });
    await writeFile(join(dir, 'packages', file + '.js'), '');
  }
  const installed = addHooks(addHooks(theirs, ROOT), dir);
  expect(hasHooks(installed)).toBe(true);
  expect(JSON.stringify(installed)).not.toContain('strip-types');
  expect(JSON.stringify(installed)).toContain('permission-request.js');
  expect(mcpArgs(dir).slice(-2)).toEqual(['node', join(dir, 'packages/mcp/src/main.js')]);
  expect(removeHooks(installed)).toEqual(theirs);
  expect(addHooks(installed, ROOT)).toEqual(addHooks(theirs, ROOT));
});

describe('findPet', () => {
  it('prefers the npm package, then the checkout builds, and only on macOS', async () => {
    const { findPet } = await import('../src/commands.ts');
    const root = await mkdtemp(join(tmpdir(), 'fredo-pet-'));
    const none = () => { throw new Error('not installed'); };
    expect(findPet(root, 'darwin', none)).toBeUndefined();
    await mkdir(join(root, 'firmware/native/build'), { recursive: true });
    await writeFile(join(root, 'firmware/native/build/fredo_pet'), '');
    expect(findPet(root, 'darwin', none)).toBe(join(root, 'firmware/native/build/fredo_pet'));
    await mkdir(join(root, 'node_modules/@usefredo/pet-darwin/bin'), { recursive: true });
    await writeFile(join(root, 'node_modules/@usefredo/pet-darwin/bin/fredo_pet'), '');
    const installed = () => 'file://' + join(root, 'node_modules/@usefredo/pet-darwin/package.json');
    expect(findPet(root, 'darwin', installed)).toBe(join(root, 'node_modules/@usefredo/pet-darwin/bin/fredo_pet'));
    expect(findPet(root, 'linux', installed)).toBeUndefined();
  });
});

it('registers Codex once and removes only Fredo hooks', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'fredo-codex-')), 'hooks.json');
  await writeFile(file, JSON.stringify(theirs));
  await configureCodex(ROOT, true, file);
  await configureCodex(ROOT, true, file);
  const { hooks } = JSON.parse(await readFile(file, 'utf8'));
  expect(hooks.Stop).toHaveLength(2);
  expect(hooks.PermissionRequest).toHaveLength(1);
  expect(hooks.PermissionRequest[0].hooks[0].command).toContain('permission-request.ts" --codex');
  expect(hooks.UserPromptSubmit[0].hooks[0].command).toContain('notify.ts" --codex');
  expect(hooks.PreToolUse.at(-1).hooks[0].command).toContain('busy.ts" --codex');
  expect(hooks.Notification).toBeUndefined();
  await configureCodex(ROOT, false, file);
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(theirs);
});
