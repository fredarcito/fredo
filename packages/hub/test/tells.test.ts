import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { StatusBoard } from '../src/status.ts';
import { Tells } from '../src/tells.ts';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

it('keeps what they say until the agent asks for it, once, and tells if it never did', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fredo-tells-')), file = join(dir, 'told');
  const lost: string[][] = [];
  const tells = new Tells({ file, lost: (...what) => lost.push(what), graceMs: 30, lateMs: 150 });
  tells.add('a', 'Claude Code', 'uno');
  tells.add('a', 'Claude Code', 'dos');
  expect(existsSync(file)).toBe(true);
  expect(tells.goesOn('a')).toBe(true);
  tells.over('a');
  expect(tells.take('a')).toEqual(['uno', 'dos']);
  expect(existsSync(file)).toBe(false);
  expect([tells.take('a'), tells.goesOn('a')]).toEqual([[], true]);
  await wait(50);
  expect([tells.goesOn('a'), lost]).toEqual([false, []]);
  tells.add('b', 'Codex', 'tarde');
  tells.over('b');
  await wait(60);
  expect(lost).toEqual([['Codex', 'tarde']]);
  tells.add('c', 'Codex', 'colgado');
  await wait(200);
  expect(lost).toHaveLength(2);
  expect(existsSync(file)).toBe(false);
  tells.close();
  await rm(dir, { recursive: true });
});

it('knows who works', () => {
  const status = new StatusBoard(() => {});
  status.set('claude-code:1', 'thinking', { where: 'fredo' });
  status.step('claude-code:1', 'Compilando');
  status.set('codex:2', 'alert');
  expect(status.working()).toMatchObject([{ source: 'claude-code:1', who: 'Claude Code', where: 'fredo', doing: 'Compilando' }]);
  status.close();
});
