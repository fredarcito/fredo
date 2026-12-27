import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { validateView } from '@fredo/ui';
import { assistant, type Card } from '../src/assistant.ts';
import { decode } from '../src/answers.ts';
import { Inbox } from '../src/inbox.ts';
import { Notes } from '../src/notes.ts';
import { startHub } from '../src/server.ts';
import { connectFakeRobot, waitFor } from '../src/testing.ts';
import { daysOf, nextTime, Order, Routines, turnOf, type Work } from '../src/routines.ts';

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
let dir: string, file: string, now: number, inbox: Inbox, notes: Notes;
const open: { close(): void }[] = [];
const at = (when: string) => new Date(when).getTime();
const start = (work?: Work, settleMs = 0) => {
  const all = new Routines(inbox, { file, notes, now: () => now, settleMs });
  all.work = work;
  open.push(all);
  return all;
};
const settled = () => new Promise(r => setTimeout(r, 5));
const follow = { do: 'follow' as const, name: 'Cancelar la línea GO', text: 'Cancelar la línea de GO del usuario, hasta que quede cancelada', did: 'Escribí a soporte@go.example, caso 4417' };
const cards = () => inbox.list().map(({ source, title, subtitle }) => [source, title, subtitle]);
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fredo-routines-'));
  file = join(dir, 'routines.json');
  now = at('2026-12-28T07:00:00'); // a Monday
  inbox = new Inbox(() => {});
  notes = new Notes(inbox, { now: () => now });
  open.push(notes);
});
afterEach(async () => {
  open.splice(0).forEach(o => o.close());
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

it('finds the next time, and says the days in words', () => {
  expect(nextTime('08:00', undefined, now).getTime()).toBe(at('2026-12-28T08:00'));
  expect(nextTime('07:00', undefined, now).getTime()).toBe(at('2026-12-29T07:00'));
  expect(nextTime('06:00', [1], now).getTime()).toBe(at('2027-01-04T06:00'));
  expect(nextTime('08:00', [7], now).getTime()).toBe(at('2027-01-03T08:00'));
  expect([daysOf([], 'es'), daysOf([5, 1, 2, 3, 4], 'es'), daysOf([1, 3], 'en')]).toEqual(['Todos los días', 'De lunes a viernes', 'Mon, Wed']);
});

it('does a routine at its hour, once a day, and tells with a card', async () => {
  const work = vi.fn<Work>(async () => ({ text: 'Tienes dos reuniones.' }));
  const all = start(work);
  expect(all.apply({ do: 'repeat', name: 'Reuniones', text: 'Decir las reuniones del día', at: '08:00', days: [1, 2] }, 'es', undefined, 'codex')).toMatchObject({ did: 'repeat', routine: { who: 'codex' } });
  now = at('2026-12-28T07:59:59');
  all.tick();
  expect(work).not.toHaveBeenCalled();
  now += 1000;
  all.tick();
  all.tick(); // it is at it
  await settled();
  all.tick();
  expect(work).toHaveBeenCalledTimes(1);
  expect(cards()).toEqual([['Rutina', 'Reuniones', 'Tienes dos reuniones.']]);
  now = at('2026-12-29T08:00');
  all.tick();
  await settled();
  expect(work.mock.calls[1]![1]).toContain('Tienes dos reuniones.'); // what it told the last time
  expect(inbox.size).toBe(1); // today's instead of yesterday's
  now = at('2026-12-30T08:00');
  all.tick();
  expect(work).toHaveBeenCalledTimes(2); // not on Wednesdays
});

it('sees a matter through: goes on with its diary, asks for what it needs and ends when it is done', async () => {
  let answer: Awaited<ReturnType<Work>> = { text: 'Nada todavía.', report: { state: 'going', news: false, next: '2026-12-28T15:00:00' } };
  const work = vi.fn<Work>(async () => answer);
  const all = start(work);
  all.apply({ ...follow, next: '2026-12-28T09:00:00' }, 'es');
  now = at('2026-12-28T08:59');
  all.tick();
  expect(work).not.toHaveBeenCalled();
  now += MINUTE;
  all.tick();
  await settled();
  expect(work.mock.calls[0]![1]).toContain('caso 4417');
  expect(inbox.size).toBe(0); // nothing new: it does not bother
  now = at('2026-12-28T14:59');
  all.tick();
  expect(work).toHaveBeenCalledTimes(1);

  now += MINUTE;
  answer = { text: 'Contestaron: piden tu número de cédula.', report: { state: 'needs', news: true, did: 'Piden la cédula' } };
  all.tick();
  await settled();
  expect(cards()).toEqual([['Seguimiento', 'Cancelar la línea GO', 'Contestaron: piden tu número de cédula.']]);
  inbox.dismiss(inbox.list()[0]!.id);
  now += 30 * MINUTE;
  all.tick();
  await settled();
  answer = { text: 'Sigue faltando la cédula.', report: { state: 'needs', news: false } };
  inbox.list().forEach(({ id }) => inbox.dismiss(id));
  now += 30 * MINUTE;
  all.tick();
  await settled();
  expect(inbox.size).toBe(0); // they know

  // What they say reaches it right away.
  expect(all.apply({ do: 'tell', to: 1, text: 'Mi cédula es 1090 555' }, 'es')).toMatchObject({ did: 'tell' });
  answer = { text: 'Tu línea quedó cancelada.', report: { state: 'done', news: true, did: 'Confirmaron la cancelación' } };
  all.tick();
  await settled();
  expect(work.mock.calls.at(-1)![1]).toContain('they said: Mi cédula es 1090 555');
  expect(cards()).toEqual([['Seguimiento', 'Cancelar la línea GO', 'Tu línea quedó cancelada.']]);
  const times = work.mock.calls.length;
  now += 2 * DAY;
  all.tick();
  expect(work).toHaveBeenCalledTimes(times);
  expect(all.about()).toContain('ended');
  now += 30 * DAY;
  all.tick();
  expect(all.list()).toEqual([]);
});

it('goes on after a restart, only for the person, and keeps a damaged file aside', async () => {
  start().apply(follow, 'es');
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  expect(start().list()).toMatchObject([{ name: 'Cancelar la línea GO', log: [{ text: 'Escribí a soporte@go.example, caso 4417' }] }]);
  await writeFile(file, '{');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(start().list()).toEqual([]);
  expect((await readdir(dir)).some(name => name.endsWith('.damaged'))).toBe(true);
});

it('looks as often as they say, or when the agent says, within reason', () => {
  const all = start();
  const next = (more: object) => {
    const got = all.apply({ ...follow, ...more }, 'es');
    return 'routine' in got ? (Date.parse(got.routine.next) - now) / MINUTE : undefined;
  };
  expect(next({})).toBe(30);
  expect(next({ every: 120, next: '2026-12-28T07:01' })).toBe(120);
  expect(next({ next: '2026-12-28T07:01' })).toBe(30);
  expect(next({ next: '2028-12-28T07:01' })).toBe(30 * 24 * 60);
});

it('stops looking after a week without news, says so, and goes on if they want', async () => {
  const work = vi.fn<Work>(async () => ({ text: '', report: { state: 'going', news: false } }));
  const all = start(work);
  all.apply({ ...follow, every: 24 * 60 }, 'es');
  for (let day = 0; day < 9; day++) { now += DAY; all.tick(); await settled(); }
  expect(work).toHaveBeenCalledTimes(7);
  expect(cards()[0]![2]).toMatch(/semana/);
  expect(all.list()[0]).toMatchObject({ paused: 'quiet' });
  all.apply({ do: 'resume', to: 1 }, 'es');
  all.tick();
  await settled();
  expect(work).toHaveBeenCalledTimes(8);
  expect(all.list()[0]!.paused).toBeUndefined();
});

it('tries again when nobody answers, says it once, and never loses what it did', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const work = vi.fn<Work>(async () => { throw Error('no network'); });
  const all = start(work);
  all.apply(follow, 'es');
  for (const wait of [30, 10, 30, 60, 60]) { now += wait * MINUTE; all.tick(); await settled(); }
  expect(work).toHaveBeenCalledTimes(5);
  expect(inbox.size).toBe(1);
  // It answered without saying how it goes: that it wrote is in the diary.
  work.mockResolvedValue({ text: 'Ya envié el segundo correo.' });
  now += 60 * MINUTE;
  all.tick();
  await settled();
  expect(turnOf(all.list()[0]!)).toContain('Ya envié el segundo correo.');
});

it('waits until the computer is really awake', async () => {
  const work = vi.fn<Work>(async () => ({ text: 'Hola' }));
  const all = start(work, 90_000);
  all.apply({ do: 'repeat', name: 'Resumen', text: 'Resumen', at: '08:00' }, 'es');
  now = at('2026-12-28T08:30'); // it slept until now
  all.tick();
  for (let i = 0; i < 17; i++) { now += 5000; all.tick(); }
  expect(work).not.toHaveBeenCalled();
  now += 5000;
  all.tick();
  expect(work).toHaveBeenCalledTimes(1);
});

it('stops what it is at when they do not want it, and nothing of it is told', async () => {
  let signal!: AbortSignal;
  const work: Work = (_, __, s) => new Promise((resolve, reject) => { signal = s; s.addEventListener('abort', () => reject(Error('cancelled'))); });
  const all = start(work);
  all.apply(follow, 'es');
  now += 30 * MINUTE;
  all.tick();
  const before = all.list();
  expect(all.apply({ do: 'stop', to: 1 }, 'es', before)).toMatchObject({ did: 'stop', routine: { name: 'Cancelar la línea GO' } });
  expect(signal.aborted).toBe(true);
  await settled();
  expect([all.list(), inbox.size]).toEqual([[], 0]);
  expect(all.restore(before[0]!.id)).toBe(true);
  expect(all.list()).toHaveLength(1);
});

it('does at most three at once', async () => {
  const work = vi.fn<Work>(() => new Promise(() => {}));
  const all = start(work);
  for (let i = 0; i < 5; i++) all.apply({ ...follow, name: `Asunto ${i}` }, 'es');
  now += 30 * MINUTE;
  all.tick();
  expect(work).toHaveBeenCalledTimes(3);
});

it('only reminds, without an agent, with a reminder that a board can ring by itself', () => {
  const work = vi.fn<Work>();
  const all = start(work);
  all.apply({ do: 'repeat', name: 'Pastilla', text: 'Tomar la pastilla', at: '09:00', remind: true }, 'es');
  expect(notes.next()).toMatchObject([{ title: 'Tomar la pastilla', due: at('2026-12-28T09:00') / 1000 }]);
  now = at('2026-12-28T09:00');
  notes.tick();
  all.tick();
  expect(inbox.list()).toMatchObject([{ kind: 'ask', source: 'Recordatorio', title: 'Tomar la pastilla' }]);
  expect(notes.next().map(one => one.due)).toEqual([at('2026-12-28T09:00') / 1000, at('2026-12-29T09:00') / 1000]);
  expect(work).not.toHaveBeenCalled();
  all.apply({ do: 'pause', to: 1 }, 'es');
  expect(notes.next()).toHaveLength(1); // the one that rings now is still theirs
  all.apply({ do: 'resume', to: 1 }, 'es');
  expect(notes.next()).toHaveLength(2);
  all.apply({ do: 'stop', to: 1 }, 'es');
  expect(notes.next()).toHaveLength(1);
});

it('keeps no passwords, and no more than it can do', () => {
  const all = start();
  expect(all.apply({ ...follow, text: 'Entrar con la contraseña abc' }, 'es').did).toBe('secret');
  expect(all.apply({ ...follow, did: 'La contraseña es abc' }, 'es')).toMatchObject({ did: 'follow', routine: { log: [] } });
  expect(all.apply({ do: 'tell', to: 1, text: 'mi pin es 1234' }, 'es').did).toBe('secret');
  expect(all.apply({ do: 'stop', to: 9 }, 'es').did).toBe('none');
  for (let i = 0; i < 19; i++) all.apply(follow, 'es');
  expect(all.apply(follow, 'es').did).toBe('full');
});

it('is only for who has the key', async () => {
  const all = start(async () => ({ text: '' }));
  all.apply(follow, 'es');
  const app = all.routes('key'), id = all.list()[0]!.id;
  const ask = (path: string, body?: object, key = 'key') => app.request(path, { headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, ...(body && { method: 'POST', body: JSON.stringify(body) }) });
  expect((await ask('/routines', undefined, 'other')).status).toBe(403);
  expect((await ask('/routines/forget', { id }, 'other')).status).toBe(403);
  expect(await (await ask('/routines')).json()).toMatchObject({ routines: [{ id, kind: 'follow', log: [{ text: /4417/ }] }] });
  for (const act of ['pause', 'resume', 'forget', 'restore', 'now']) expect((await ask(`/routines/${act}`, { id })).status, act).toBe(200);
  expect((await ask('/routines/forget', { id: 'x' })).status).toBe(409);
});

// ── With whoever answers ─────────────────────────────────────────────────────
const ready = async (agent: string) => (agent === 'codex' ? 'ready' as const : 'missing' as const);
const talking = (all: Routines, ask: (question: string) => string) => {
  const heard = vi.fn(async (_: unknown, question: string) => ({ text: ask(question) }));
  return { heard, app: assistant(dir, ready, heard, undefined, async () => ({ models: [] }), notes, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, all) };
};
const json = (more: object) => JSON.stringify({ lang: 'es', reply: 'Responder', more: 'Ver más', back: 'Toca para volver', text: 'Listo.', ...more });
const shown = (card: Card) => JSON.stringify(Object.values(card.view.elements).map(({ props }) => props));

it('starts a follow-up by voice, goes on alone with the same agent, and says how it goes', async () => {
  const all = start();
  const { app, heard } = talking(all, question => question.startsWith('[Follow-up') ? json({ text: 'Ya quedó cancelada.', follow: { state: 'done', news: true, did: 'Cancelada' } })
    : json({ text: 'Le escribí a GO y espero su respuesta.', routine: [{ ...follow, next: '2026-12-28T09:00:00' }] }));
  const card = await app.answer('Ayúdame a cancelar mi línea de GO, hazle seguimiento hasta que quede cancelada', true);
  expect(shown(card)).toContain('Cancelar la línea GO');
  expect(shown(card)).toContain('Le escribí a GO');
  expect(validateView(card.view).ok).toBe(true);
  expect(all.list()).toMatchObject([{ who: 'codex', name: 'Cancelar la línea GO' }]);
  now = at('2026-12-28T09:00');
  all.tick();
  await vi.waitFor(() => expect(cards()).toEqual([['Seguimiento', 'Cancelar la línea GO', 'Ya quedó cancelada.']]));
  expect(heard.mock.calls[1]![1]).toContain('caso 4417');
  await app.answer('¿Cómo va lo de la línea?', true);
  expect(heard.mock.calls[2]![1]).toMatch(/1\. Follow-up "Cancelar la línea GO" \(ended/);
});

it('shows what was really kept', async () => {
  const all = start();
  let order: object = { do: 'repeat', name: 'Reuniones de hoy', text: 'Decir las reuniones', at: '08:00', days: [1, 2, 3, 4, 5] };
  const { app } = talking(all, () => json({ routine: [order] }));
  const say = async (next: object) => { order = next; const card = await app.answer('…', true); expect(validateView(card.view).ok).toBe(true); return shown(card); };
  const clock = await say(order);
  expect(clock).toContain('De lunes a viernes');
  expect(clock).toContain('08:00');
  expect(await say({ do: 'list' })).toContain('Reuniones de hoy');
  expect(await say({ do: 'pause', to: 1 })).toContain('En pausa');
  expect(await say({ do: 'stop', to: 7 })).toContain('No la encontré');
  expect(await say({ do: 'repeat', name: 'X', text: 'X', at: '25:00' })).toContain('No pude guardarlo');
  expect(await say({ do: 'stop', to: 1 })).toContain('Ya no lo hago más');
  expect(all.list()).toEqual([]);
});

it('is not for another program, nor for what is not asked', async () => {
  const all = start();
  const { app } = talking(all, () => json({ routine: [follow] }));
  expect(shown(await app.answer('sigue esto', false, undefined, false))).toContain('Solo lo hago si me lo pides tú'.slice(5));
  expect(all.list()).toEqual([]);
  expect(decode(json({}), 'es').routine).toEqual([]);
  expect(Order.safeParse({ do: 'repeat', name: 'a'.repeat(90), text: 'b', at: '08:00' }).data).toMatchObject({ name: 'a'.repeat(40) });
});

it('is kept by the hub, for the app and for who answers', async () => {
  const hub = await startHub({ port: 0, appKey: 'k', routinesFile: file, assistant: changed => assistant(dir, async () => 'missing', undefined, changed, async () => ({ models: [] })) });
  open.push({ close: () => void hub.close() });
  const ask = (key: string) => fetch(`${hub.url}/routines`, { headers: { authorization: `Bearer ${key}` } });
  expect((await ask('x')).status).toBe(403);
  expect(await (await ask('k')).json()).toEqual({ routines: [] });
});

it('has an app in the robot, that says how each one is and takes what they do there', async () => {
  const all = start(), changes = vi.fn();
  all.changed = changes;
  const check = () => { const view = all.app().view; expect(validateView(view).ok).toBe(true); expect(Buffer.byteLength(JSON.stringify(view))).toBeLessThan(8192); return view; };
  expect(JSON.stringify(check())).toContain('Sin rutinas');
  const made = (order: unknown) => { const got = all.apply(Order.parse(order), 'es'); if (!('routine' in got)) throw Error(got.did); return got.routine; };
  const one = made(follow), pill = made({ do: 'repeat', name: 'Pastilla', text: 'Tomar la pastilla', at: '21:00', remind: true });
  const rows = () => (check().elements.list as { children: string[] }).children;
  expect(rows().map(key => key[0]).sort()).toEqual(['g', 'r']);
  expect(rows()).toContain(`r${pill.id.slice(0, 8)}.${notes.list()[0]!.id.slice(0, 8)}`);
  changes.mockClear();
  expect(all.act('pause', one.id)).toBe(true);
  expect(changes).toHaveBeenCalled();
  expect(rows().at(-1)).toBe(`p${one.id.slice(0, 8)}`);
  expect(all.act('now', pill.id)).toBe(false);
  expect(all.act('forget', pill.id)).toBe(true);
  expect(all.act('forget', pill.id)).toBe(false);
  // The most there can be, as long as they can be: a robot takes it whole.
  for (let i = 0; i < 19; i++) made({ do: 'follow', name: 'ñ'.repeat(40), text: 'ñ'.repeat(1500) });
  expect(rows()).toHaveLength(20);
});

it('only goes to the robots of the person, and only they change it', async () => {
  start().apply(Order.parse(follow), 'es');
  const hub = await startHub({ port: 0, appKey: 'k', routinesFile: file, assistant: changed => assistant(dir, async () => 'missing', undefined, changed, async () => ({ models: [] })) });
  const mine = await connectFakeRobot(hub, 'mine', 'k'), stranger = await connectFakeRobot(hub, 'stranger');
  try {
    const key = () => (mine.modules.at(-1)!.find(m => m.id === 'fredo-rutinas')!.view.elements.list as { children: string[] }).children[0]!;
    expect(JSON.stringify(stranger.modules)).not.toContain('fredo-rutinas');
    const id = key().slice(1);
    stranger.routine('forget', id);
    mine.routine('pause', id);
    await waitFor(() => key() === `p${id}`);
  } finally {
    await mine.close(); await stranger.close(); await hub.close();
  }
});
