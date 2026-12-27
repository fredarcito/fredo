import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { assistant, type Phone } from '../src/assistant.ts';
import { Inbox } from '../src/inbox.ts';
import { clock, day, Notes, notesApp, REMINDER } from '../src/notes.ts';
import { startHub } from '../src/server.ts';
import { validateView } from '@fredo/ui';
import { connectFakeRobot, waitFor } from '../src/testing.ts';
import { Watch } from '../src/watch.ts';

let dir: string, file: string, now: number, inbox: Inbox;
const open: { close(): void }[] = [];
const at = (when: string) => new Date(when).getTime();
const start = () => { const notes = new Notes(inbox, { file, now: () => now }); open.push(notes); return notes; };
const settled = () => new Promise(r => setTimeout(r, 0));
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fredo-notes-'));
  file = join(dir, 'notes.json');
  now = at('2026-12-24T14:00:00');
  inbox = new Inbox(() => {});
});
afterEach(async () => {
  open.splice(0).forEach(o => o.close());
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

it('keeps notes and reminders after a restart, only for the person', async () => {
  const notes = start();
  notes.apply({ do: 'note', text: 'La clave del portón es verde' }, 'es');
  notes.apply({ do: 'remind', text: 'Llamar a Ana', when: '2026-12-25T15:00' }, 'es');
  expect(start().list().map(n => n.text)).toEqual(['Llamar a Ana', 'La clave del portón es verde']);
  expect((await stat(file)).mode & 0o777).toBe(0o600);
});

it('reminds at its time, once, until it is read', async () => {
  const notes = start();
  notes.apply({ do: 'remind', text: 'Llamar a Ana', when: '2026-12-25T15:00:00' }, 'es');
  now = at('2026-12-25T14:59:59');
  notes.tick();
  expect(inbox.size).toBe(0);
  now += 1000;
  notes.tick();
  notes.tick();
  expect(inbox.list()).toMatchObject([{ kind: 'ask', source: 'Recordatorio', title: 'Llamar a Ana', options: ['Posponer', 'Leído'] }]);
  inbox.answer(inbox.list()[0]!.id, true, 0);
  await settled();
  now += 9 * 60_000;
  notes.tick();
  expect(inbox.size).toBe(0);
  now += 60_000;
  notes.tick();
  inbox.answer(inbox.list()[0]!.id, true, 1);
  await settled();
  expect(notes.list()).toEqual([]);
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual([]);
});

it('comes back if the hub closed before the answer, also late', async () => {
  const notes = start();
  notes.apply({ do: 'remind', text: 'Regar', when: '2026-12-24T14:01' }, 'es');
  now += 60_000;
  notes.tick();
  inbox.close();
  await settled();
  now += 24 * 3600_000;
  inbox = new Inbox(() => {});
  start().tick();
  expect(inbox.list()[0]?.title).toBe('Regar');
});

it('refuses a time that is over or does not exist', () => {
  const notes = start();
  for (const when of ['2026-12-24T13:00', '2027-02-30T10:00', '2027-01-01T25:00'])
    expect(notes.apply({ do: 'remind', text: 'x', when }, 'es'), when).toEqual({ did: 'past' });
  // The agent took a while to answer "in one minute".
  expect(notes.apply({ do: 'remind', text: 'x', when: '2026-12-24T13:59:30' }, 'es').did).toBe('saved');
  expect(notes.list()).toHaveLength(1);
});

it('deletes only the one they mean, and takes its question away', () => {
  const notes = start();
  notes.apply({ do: 'note', text: 'Cumpleaños de Ana' }, 'es');
  notes.apply({ do: 'remind', text: 'Llamar a Ana', when: '2026-12-24T14:00' }, 'es');
  notes.tick();
  expect(notes.apply({ do: 'forget', text: 'ana' }, 'es').did).toBe('which');
  expect(notes.apply({ do: 'forget', text: '¿?' }, 'es').did).toBe('none');
  expect(notes.list()).toHaveLength(2);
  expect(notes.apply({ do: 'forget', text: 'llamar ANA' }, 'es').did).toBe('forgot');
  expect(inbox.size).toBe(0);
  expect(notes.apply({ do: 'forget', text: 'cumpleanos' }, 'es').did).toBe('forgot');
});

it('never writes over a damaged file', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await writeFile(file, '{oops');
  start().apply({ do: 'note', text: 'nueva' }, 'es');
  const aside = (await readdir(dir)).find(name => name.endsWith('.damaged'))!;
  expect(await readFile(join(dir, aside), 'utf8')).toBe('{oops');
});

it('tells the agent the local time', () => {
  expect(clock(new Date(2026, 11, 24, 9, 5, 7))).toBe('[Local time: Thursday 2026-12-24T09:05:07]');
});

const told = async (notes: Notes, memo: unknown, text = 'Listo, anotado.') => {
  const app = assistant(dir, async a => (a === 'claude' ? 'ready' : 'missing'),
    async () => ({ text: JSON.stringify({ lang: 'es', text, memo }) }), undefined, async () => ({ models: [] }), notes);
  const card = await app.answer('lo que sea', true);
  return { shown: JSON.stringify(card.view), say: card.say?.text };
};

it('shows what was really saved, with its day and hour', async () => {
  const notes = start();
  const { shown, say } = await told(notes, [{ do: 'remind', text: 'Llamar a Ana', when: '2026-12-25T15:00:00' }]);
  expect(shown).toMatch(/vie.*25.*"clock".*15:00/);
  expect(shown).toContain('Llamar a Ana');
  expect(say).toBe('Listo, anotado.');
  expect((await told(notes, [{ do: 'list' }])).shown).toMatch(/Tus notas.*Llamar a Ana/);
});

it('does not say it is saved when it is not', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const notes = start();
  for (const memo of [[{ do: 'remind', text: 'x', when: 'mañana' }], [{ do: 'remind', text: 'x', when: '2020-01-01T10:00' }], 'note']) {
    const { shown, say } = await told(notes, memo);
    expect(shown + say, JSON.stringify(memo)).not.toContain('Listo');
  }
  vi.spyOn(notes, 'apply').mockImplementation(() => { throw new Error('disk full'); });
  const { shown, say } = await told(notes, [{ do: 'note', text: 'leche' }]);
  expect(shown).toContain('No pude guardarlo');
  expect(say).not.toContain('Listo');
  expect(notes.list()).toEqual([]);
});

it('shows a long list whole or says how much of it', async () => {
  const notes = start();
  for (let i = 0; i < 30; i++) notes.apply({ do: 'note', text: `Nota número ${i} ${'larga '.repeat(60)}` }, 'es');
  const { shown } = await told(notes, [{ do: 'list' }]);
  expect(shown).toContain('Tus notas');
  expect(shown).toContain('Nota número');
});

it('says it is a reminder when it calls the phone', async () => {
  const call = vi.fn(async (_to: string, _text: string) => 'answered' as const);
  await writeFile(join(dir, 'call.json'), JSON.stringify({ on: true, to: 'ana', minutes: 1 }));
  const watch = new Watch(inbox, { file: join(dir, 'call.json'), call });
  open.push(watch);
  void inbox.ask({ id: `${REMINDER}1`, source: 'Recordatorio', title: 'Secreto' } as never);
  watch.tick(0);
  watch.tick(60_000);
  expect(call.mock.calls[0]?.[1]).toBe('Hola, soy Fredo. Tienes un recordatorio.');
});

it('gives a board the next ones, as many as it can keep', () => {
  const notes = start();
  notes.apply({ do: 'note', text: 'solo una nota' }, 'es');
  for (let i = 40; i > 0; i--) notes.apply({ do: 'remind', text: `${i} ${'ñ'.repeat(400)}`, when: `2027-01-01T10:${String(i).padStart(2, '0')}` }, 'es');
  const next = notes.next();
  expect(next.length).toBeGreaterThan(5);
  expect(Buffer.byteLength(JSON.stringify(next))).toBeLessThan(4100);
  expect(next[0]).toMatchObject({ source: 'Recordatorio', options: ['Posponer', 'Leído'], due: at('2027-01-01T10:01:00') / 1000 });
  expect(next[0]!.title).toMatch(/^1 ñ+…$/);
});

it('takes what was answered on a board, also what it no longer has', () => {
  const notes = start();
  notes.apply({ do: 'remind', text: 'Llamar a Ana', when: '2026-12-24T14:00' }, 'es');
  notes.tick();
  const { id } = notes.next()[0]!;
  expect(inbox.size).toBe(1);
  const later = at('2026-12-24T14:10:00') / 1000;
  notes.settle(id, later);
  expect(inbox.size).toBe(0);
  expect(notes.next()[0]!.due).toBe(later);
  notes.settle(id, null);
  notes.settle(id, null);
  notes.settle(id, later);
  expect(notes.list()).toEqual([]);
});

it('only tells the boards that may answer, and keeps them up to date', async () => {
  const saved = [{ id: 'a', text: 'Llamar a Ana', at: '2026-01-01T00:00:00.000Z', due: '2099-01-01T10:00:00.000Z', lang: 'es' }];
  await writeFile(file, JSON.stringify(saved));
  const hub = await startHub({ port: 0, appKey: 'the-key', notesFile: file });
  const connect = async (kind: string, key?: string) => {
    const ws = new WebSocket(`${hub.url.replace('http', 'ws')}/ws`, (key && { headers: { authorization: `Bearer ${key}` } }) as never);
    const got: { type: string; items: { id: string }[] }[] = [];
    ws.addEventListener('message', e => { got.push(JSON.parse(String(e.data))); });
    await new Promise(r => ws.addEventListener('open', r, { once: true }));
    ws.send(JSON.stringify({ type: 'hello', protocol: 1, robot: { kind } }));
    await waitFor(() => got.some(m => m.type === 'inbox'));
    return { ws, lists: () => got.filter(m => m.type === 'reminders').map(m => m.items.map(i => i.id)) };
  };
  try {
    const board = await connect('device', 'the-key');
    const stranger = await connect('device');
    const pet = await connect('virtual', 'the-key');
    expect(board.lists()).toEqual([['reminder-a']]);
    const read = JSON.stringify({ type: 'reminder', id: 'reminder-a', due: null });
    stranger.ws.send(read);
    await new Promise(r => setTimeout(r, 50));
    expect(JSON.parse(await readFile(file, 'utf8'))).toHaveLength(1);
    board.ws.send(read);
    await waitFor(() => board.lists().length === 2);
    expect(board.lists()[1]).toEqual([]);
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual([]);
    expect([...stranger.lists(), ...pet.lists()]).toEqual([]);
  } finally {
    await hub.close();
  }
});

it('shows them as an app, whole or less of each, always a valid view', () => {
  const notes = start();
  expect(validateView(notesApp(notes.list()).view).ok).toBe(true);
  notes.apply({ do: 'note', text: 'Leche' }, 'es');
  notes.apply({ do: 'remind', text: 'Llamar a Ana', when: '2026-12-25T15:00' }, 'es');
  const { list, root, ...rows } = notesApp(notes.list()).view.elements;
  expect(Object.values(rows).map(r => r.props)).toMatchObject([{ title: 'Llamar a Ana', time: '15:00' }, { title: 'Leche', icon: 'pencil-line' }]);
  for (let i = 0; i < 40; i++) notes.apply({ do: 'note', text: `${i} ${'ñ'.repeat(490)}` }, 'es');
  const { view } = notesApp(notes.list());
  expect(validateView(view)).toMatchObject({ ok: true });
  expect(Buffer.byteLength(JSON.stringify(view))).toBeLessThan(8192);
  expect(view.elements.more?.props?.title).toMatch(/^\+\d+$/);
});

it('calls today and tomorrow by their name', () => {
  const now = new Date(2026, 11, 24, 23, 0);
  expect(day(new Date(2026, 11, 24, 23, 30).toISOString(), 'es', now)).toBe('Hoy, jue, 24 dic');
  expect(day(new Date(2026, 11, 25, 0, 30).toISOString(), 'es', now)).toBe('Mañana, vie, 25 dic');
  expect(day(new Date(2026, 11, 26, 0, 30).toISOString(), 'es', now)).toBe('sáb, 26 dic');
});

it('gives the app, and lets delete, only to the robots of the person', async () => {
  await writeFile(file, JSON.stringify([{ id: 'a', text: 'Secreto', at: '2026-01-01T00:00:00.000Z', lang: 'es' }]));
  const hub = await startHub({ port: 0, appKey: 'k', notesFile: file, assistant: changed => assistant(dir, async () => 'missing', undefined, changed, async () => ({ models: [] })) });
  try {
    const mine = await connectFakeRobot(hub, 'mine', 'k'), stranger = await connectFakeRobot(hub, 'stranger');
    expect(mine.modules[0]?.map(m => m.id)).toEqual(['fredo-notas', 'fredo-rutinas']);
    stranger.forget('a');
    await new Promise(r => setTimeout(r, 50));
    expect(JSON.parse(await readFile(file, 'utf8'))).toHaveLength(1);
    mine.forget('a');
    await waitFor(() => mine.modules.length === 2);
    expect(JSON.stringify(mine.modules[1])).toContain('Sin notas');
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual([]);
    expect(JSON.stringify(stranger.modules)).not.toMatch(/Secreto|fredo-(notas|rutinas)/);
    expect(await (await fetch(`${hub.url}/modules`)).text()).not.toContain('fredo-notas');
  } finally {
    await hub.close();
  }
});

it('keeps waiting for the person while a reminder nobody came for is put off by itself', async () => {
  const call = vi.fn(async (_to: string, _text: string) => 'answered' as const);
  await writeFile(join(dir, 'call.json'), JSON.stringify({ on: true, to: 'ana', minutes: 10 }));
  const notes = start();
  const watch = new Watch(inbox, { file: join(dir, 'call.json'), call, missed: () => notes.missed() });
  open.push(watch);
  notes.apply({ do: 'remind', text: 'Regar', when: '2026-12-24T14:00' }, 'es');
  notes.tick();
  const { id } = notes.next()[0]!;
  watch.tick(0);
  watch.tick(60_000);
  notes.settle(id, at('2026-12-24T14:11:00') / 1000, true);
  expect(inbox.size).toBe(0);
  watch.tick(8 * 60_000);
  expect(call).not.toHaveBeenCalled();
  watch.tick(60_000);
  expect(call.mock.calls.map(c => c[1])).toEqual(['Hola, soy Fredo. Tienes un recordatorio.']);
  // Put off by the person, it starts again.
  await settled();
  notes.settle(id, at('2026-12-24T14:30:00') / 1000);
  expect(notes.missed()).toEqual([]);
  watch.tick(60 * 60_000);
  expect(call).toHaveBeenCalledOnce();
});

it('calls their phone when they ask, and shows what really happened', async () => {
  const asked = async (phone: Phone, extra: object) => {
    const app = assistant(dir, async a => (a === 'claude' ? 'ready' : 'missing'),
      async () => ({ text: JSON.stringify({ lang: 'es', text: 'No tengo cómo llamar.', ...extra }) }), undefined, async () => ({ models: [] }), start(), phone);
    return JSON.stringify(await app.answer('llamame, no encuentro el teléfono', true));
  };
  const phone = vi.fn<Phone>(() => 'calling');
  const shown = await asked(phone, { call: true });
  expect(shown).toContain('Te estoy llamando');
  expect(shown).not.toContain('No tengo');
  expect(phone.mock.calls[0]![0]).toBe('Hola, soy Fredo. Aquí está tu teléfono.');
  for (const why of ['busy', 'unset', 'unable'] as const) expect(await asked(() => why, { call: true })).not.toContain('Te estoy llamando');
  await asked(phone, {});
  await asked(phone, { call: 'sip:eve@example.org' });
  expect(phone).toHaveBeenCalledOnce();
});

it('lets the desktop app add, delete and bring back, and nobody without its key', async () => {
  const hub = await startHub({ port: 0, notesFile: file, appKey: 'secret' });
  const call = async (path: string, body?: object, key = 'secret') => {
    const res = await fetch(`${hub.url}/notes${path}`, {
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
    return { status: res.status, body: await res.json() as { notes: { id: string; text: string; due?: string }[] } };
  };
  try {
    expect((await call('', undefined, 'other')).status).toBe(403);
    expect((await call('/add', { text: 'no' }, 'other')).status).toBe(403);
    expect((await call('/add', { text: 'Una nota' })).status).toBe(200);
    expect((await call('/add', { text: 'Llamar', when: '2099-01-05T15:00' })).status).toBe(200);
    expect((await call('/add', { text: 'Tarde', when: '2020-01-05T15:00' })).status).toBe(409);
    expect((await call('/add', { text: ' ' })).status).toBe(400);
    const { notes } = (await call('')).body;
    expect(notes.map(n => [n.text, n.due])).toEqual([['Llamar', new Date('2099-01-05T15:00').toISOString()], ['Una nota', undefined]]);
    const id = notes[0]!.id;
    await call('/forget', { id });
    expect((await call('')).body.notes).toHaveLength(1);
    expect((await call('/restore', { id })).status).toBe(200);
    expect((await call('/restore', { id })).status).toBe(409);
    expect((await call('')).body.notes).toEqual(notes);
  } finally {
    await hub.close();
  }
});
