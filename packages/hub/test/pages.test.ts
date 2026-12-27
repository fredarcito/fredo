import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assistant } from '../src/assistant.ts';
import { type OpenPage, webAddress } from '../src/pages.ts';
import { Hermes } from '../src/programs.ts';

let home: string;
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'fredo-pages-')); });
afterEach(() => rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 }));

it('takes an address of the web and nothing else', () => {
  expect(webAddress(' https://www.youtube.com/watch?v=a&b=1 ')).toBe('https://www.youtube.com/watch?v=a&b=1');
  for (const wrong of ['file:///etc/passwd', 'x-apple.systempreferences:', 'javascript:alert(1)', '-a Calculator', 'https://me:key@example.com', 'youtube', '', 7, undefined])
    expect(webAddress(wrong), String(wrong)).toBeUndefined();
});

it('opens what they asked for, and shows what really happened', async () => {
  const asked = async (opens: OpenPage, open: unknown, own = true) => {
    const app = assistant(home, async a => (a === 'claude' ? 'ready' : 'missing'), async () => ({ text: JSON.stringify({ lang: 'es', text: 'Ya suena.', open }) }),
      undefined, async () => ({ models: [] }), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, opens);
    return JSON.stringify(await app.answer('pon la canción', own));
  };
  const opens = vi.fn<OpenPage>(async () => 'opened');
  const song = { url: 'https://www.youtube.com/watch?v=a', name: 'Una canción' };
  const shown = await asked(opens, song);
  expect(opens).toHaveBeenCalledExactlyOnceWith(song.url);
  expect(shown).toContain('Abierto en tu computadora');
  expect(shown).toContain('Una canción');
  for (const why of ['failed', 'missing'] as const) {
    const lost = await asked(async () => why, song);
    expect(lost).toContain('No pude abrirlo');
    expect(lost).not.toContain('Ya suena');
  }
  // Not an address, another program that asks, and nothing to open.
  expect(await asked(opens, { url: 'file:///etc/passwd' })).toContain('No pude abrirlo');
  expect(await asked(opens, song, false)).toContain('Solo abro páginas si me lo pides tú');
  for (const none of [undefined, null, {}, { url: '' }]) expect(await asked(opens, none)).toContain('Ya suena');
  expect(opens).toHaveBeenCalledOnce();
});

it('starts another Hermes conversation when its rules changed', async () => {
  const calls: string[][] = [];
  const run = async (_: unknown, args: string[]) => { calls.push(args); return JSON.stringify({ type: 'result', exit_code: 0, text: 'x', session_id: 'h1' }); };
  await new Hermes(run, Date.now, home).ask('uno');
  const file = join(home, 'hermes-sessions.json');
  await new Hermes(run, Date.now, home).ask('dos');
  expect(calls[1]).toContain('--resume');
  await writeFile(file, (await readFile(file, 'utf8')).replace(/"rules":"\w+"/, '"rules":"others"'));
  await new Hermes(run, Date.now, home).ask('tres');
  expect(calls[2]).not.toContain('--resume');
});
