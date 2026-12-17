import { expect, it, vi } from 'vitest';
import { onboard, trusted } from '../src/onboard.ts';

function fake() {
  return {
    detect: vi.fn(async (agent: string) => agent === 'claude' ? 'ready' as const : 'missing' as const),
    claude: vi.fn(async () => {}),
    codex: vi.fn(async () => {}),
    codexReady: vi.fn(async () => false),
  };
}

it('detects without changing settings, then only installs chosen integrations', async () => {
  const actions = fake();
  expect(await onboard('/test', [], actions)).toEqual({ claude: 'ready', codex: 'missing' });
  expect(actions.claude).not.toHaveBeenCalled();
  expect(await onboard('/test', ['--claude'], actions)).toEqual({ claude: 'configured', codex: 'skipped' });
  expect(actions.claude).toHaveBeenCalledWith('/test');
  expect(actions.codex).not.toHaveBeenCalled();
});

it('isolates installation errors and checks Codex again without writing', async () => {
  const actions = fake();
  actions.claude.mockRejectedValue(new Error('MCP'));
  expect(await onboard('/test', ['--claude', '--codex'], actions)).toEqual({ claude: 'failed', codex: 'review' });
  actions.codexReady.mockResolvedValue(true);
  expect(await onboard('/test', ['--codex', '--check'], actions)).toEqual({ claude: 'skipped', codex: 'configured' });
  expect(actions.codex).toHaveBeenCalledOnce();
});

it('requires all three Fredo hooks to be enabled and trusted', () => {
  const hooks = ['permissionRequest', 'userPromptSubmit', 'stop'].map(eventName => ({
    command: 'node "/packages/hooks/src/notify.js" --codex', eventName, enabled: true, trustStatus: 'trusted',
  }));
  expect(trusted(hooks)).toBe(true);
  expect(trusted(hooks.slice(1))).toBe(false);
  for (const change of [{ enabled: false }, { trustStatus: 'untrusted' }, { command: 'another-hook' }])
    expect(trusted([{ ...hooks[0]!, ...change }, ...hooks.slice(1)])).toBe(false);
});
