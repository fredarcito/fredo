import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Module } from '@fredo/protocol';
import { LiveModules } from '../src/live.ts';
import { MemoryModuleStore } from '../src/modules.ts';
import { askClaude, askCodex, Usage, usageView, type Plan } from '../src/usage.ts';

const HOUR = 60 * 60_000;
const now = new Date(2026, 11, 23, 21, 30).getTime();
const tonight = new Date(2026, 11, 23, 23, 40).getTime(), monday = new Date(2026, 11, 28, 9, 0).getTime();
const props = (view: ReturnType<typeof usageView>, type: string) =>
  Object.values(view.elements).filter(e => e.type === type).map(e => e.props);

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'fredo-usage-')); });
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  await rm(dir, { recursive: true, force: true });
});

/** A program with that name, before everything else in the PATH. */
async function program(name: string, code: string) {
  await writeFile(join(dir, name), `#!/usr/bin/env node\n${code}`);
  await chmod(join(dir, name), 0o755);
  vi.stubEnv('PATH', [dir, dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter));
}
const claudeSays = (...lines: unknown[]) =>
  program('claude', `process.stdin.resume().on('end', () => { console.log('not JSON'); ${lines.map(l => `console.log(${JSON.stringify(JSON.stringify(l))});`).join('')} });`);

describe('asking the programs', () => {
  it('reads what Claude Code reports, by kind', async () => {
    const limit = (kind: string, percent: number, at: number | null) => ({ kind, group: 'x', percent, resets_at: at && new Date(at).toISOString() });
    await claudeSays({ type: 'system' }, { type: 'assistant', usage_report: { rate_limits: { limits: [
      limit('weekly_scoped', 99, monday), limit('session', 18, tonight), limit('weekly_all', 81.4, monday)] } } }, { type: 'result' });
    expect(await askClaude()).toEqual({ hours: { left: 82, until: tonight }, week: { left: 19, until: monday } });
  });

  it('tells a sign-in without a plan from a plan it could not read', async () => {
    await claudeSays({ type: 'assistant', message: {} }, { type: 'result' });
    expect(await askClaude()).toBeNull();
    await claudeSays({ type: 'assistant', usage_report: { rate_limits: null } }, { type: 'result' });
    await expect(askClaude()).rejects.toThrow('could not read');
    await program('claude', 'process.exit(1)');
    await expect(askClaude()).rejects.toThrow('did not answer');
  });

  it('asks Codex as its app-server wants, and reads the windows by length', async () => {
    await program('codex', `
      const lines = require('node:readline').createInterface({ input: process.stdin });
      let ready = false;
      const say = m => console.log(JSON.stringify(m));
      lines.on('line', l => {
        const m = JSON.parse(l);
        if (m.method === 'initialize') say({ id: m.id, result: {} });
        if (m.method === 'initialized') ready = true;
        if (m.method === 'account/rateLimits/read' && ready) say({ id: m.id, result: { rateLimits: {
          primary: { usedPercent: 4, windowDurationMins: 10080, resetsAt: ${monday / 1000} }, secondary: null } } });
      });`);
    expect(await askCodex()).toEqual({ week: { left: 96, until: monday } });
    await program('codex', `console.log(JSON.stringify({ id: 2, error: { message: 'sign in' } }))`);
    expect(await askCodex()).toBeNull();
  });

  it('does without a program that is not installed', async () => {
    vi.stubEnv('PATH', dir);
    vi.stubEnv('FREDO_APPS_DIR', dir);
    expect(await Promise.all([askClaude(), askCodex()])).toEqual([null, null]);
  });
});

describe('the view', () => {
  it('has a line per agent, with what is left and when it comes back', () => {
    const view = usageView([
      { name: 'Claude', plan: { hours: { left: 82, until: tonight }, week: { left: 19, until: monday } } },
      { name: 'Codex', plan: { hours: { left: 100, until: tonight }, week: { left: 40, until: now - 1 } } },
    ], now);
    expect(Module.shape.view.safeParse(view).success).toBe(true);
    expect(props(view, 'progressRing')).toEqual([
      { value: 82, label: '5 h · 23:40', tone: 'good' },
      { value: 100, label: '5 h', tone: 'good' },
      { value: 19, label: '7 d · lun 28', tone: 'bad' },
      { value: 100, label: '7 d', tone: 'good' }, // that week is over: a new one began
    ]);
  });

  it('is valid without data, with one window and with no agent', () => {
    for (const plan of [undefined, { week: { left: 5, until: undefined } }])
      expect(Module.shape.view.safeParse(usageView([{ name: 'Codex', plan }], now)).success).toBe(true);
    const none = usageView([], now);
    expect(Module.shape.view.safeParse(none).success).toBe(true);
    expect(props(none, 'text')[0]!.text).toContain('Inicia sesión');
  });
});

it('keeps the last answer for an hour while a program fails', async () => {
  vi.useFakeTimers({ now });
  const plan: Plan = { hours: { left: 50, until: now + 5 * HOUR } };
  const claude = vi.fn<() => Promise<Plan | null>>().mockResolvedValueOnce(plan).mockRejectedValue(Error('offline'));
  const usage = new Usage({ Claude: claude, Codex: async () => null });
  const rings = async () => props(await usage.view(), 'progressRing').map(p => p.value);
  expect(await rings()).toEqual([50]);
  vi.setSystemTime(now + HOUR / 2);
  expect(await rings()).toEqual([50]);
  vi.setSystemTime(now + HOUR);
  expect(await rings()).toEqual([]);
  expect(props(await usage.view(), 'label').map(p => p.text)).toEqual(expect.arrayContaining(['Claude', 'Sin datos']));
});

it('asks again when an agent finishes, not more than every five minutes, and only for the usage', async () => {
  vi.useFakeTimers({ now });
  const store = new MemoryModuleStore();
  const view = usageView([], now) as never;
  await store.save({ name: 'Cuota', source: { usage: {} }, view });
  await store.save({ name: 'Clima', source: { weather: {} }, view });
  const build = vi.fn(async () => usageView([], now)), changed = vi.fn();
  const live = new LiveModules(store, changed, build);
  const asked = async () => { live.worked(); await live.refresh(() => false); return build.mock.calls.length; };
  expect(await asked()).toBe(1);
  expect(await asked()).toBe(1);
  vi.setSystemTime(now + 5 * 60_000);
  expect(await asked()).toBe(2);
  expect(build).toHaveBeenCalledWith({ usage: {} });
  expect(changed).not.toHaveBeenCalled(); // the same view: nothing to send
});
