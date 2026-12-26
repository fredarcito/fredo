import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assistant } from '../src/assistant.ts';
import { Inbox } from '../src/inbox.ts';
import { Memory, secret } from '../src/memory.ts';
import { Notes } from '../src/notes.ts';

let dir: string, file: string, clock: number;
const open: { close(): void }[] = [];
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fredo-memory-'));
  file = join(dir, 'memory.json');
  clock = new Date(2026, 11, 24, 18, 0).getTime();
});
afterEach(async () => {
  for (const one of open.splice(0)) one.close();
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});
const start = () => {
  const memory = new Memory({ file, now: () => clock });
  open.push(memory);
  return memory;
};
const later = (minutes: number) => { clock += minutes * 60_000; };
const texts = (memory: Memory) => memory.facts().map(fact => fact.text);
const digest = (facts: unknown[], day: string[] = []) => async () => JSON.stringify({ facts, day });

it('learns by itself once the conversation goes quiet, and keeps it', async () => {
  const memory = start();
  const think = memory.think = vi.fn(digest([{ do: 'add', text: 'Su hija sale del colegio a las 4' }], ['Habló del horario del colegio']));
  memory.hear('mi hija sale a las 4 del colegio');
  later(1);
  await memory.tick();
  expect(think).not.toHaveBeenCalled();
  later(3);
  await memory.tick();
  expect(think.mock.calls[0]).toEqual([expect.stringContaining('mi hija sale a las 4 del colegio')]);
  await memory.tick();
  expect(think).toHaveBeenCalledTimes(1);
  const again = start();
  expect(texts(again)).toEqual(['Su hija sale del colegio a las 4']);
  expect(again.diary()).toMatchObject([{ day: '2026-12-24', text: 'Habló del horario del colegio' }]);
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  expect(JSON.parse(await readFile(file, 'utf8')).said).toEqual([]);
});

it('replaces what changed instead of keeping both', async () => {
  const memory = start();
  const { id } = memory.apply({ do: 'remember', text: 'Su hija sale a las 4' }) as { id: string };
  memory.hear('ahora sale a las 5');
  later(4);
  memory.think = digest([{ do: 'change', id, text: 'Su hija sale a las 5' }, { do: 'add', text: 'Su hija sale a las 5' }, { do: 'drop', id: 'ffffff' }, { do: 'what' }]);
  await memory.tick();
  expect(texts(memory)).toEqual(['Su hija sale a las 5']);
});

it('never keeps nor sends a password or a card', async () => {
  for (const said of ['mi contraseña es gato', 'la clave del wifi es gato', 'mi tarjeta 4111 1111 1111 1111', 'the password is x', 'sk-abcdefgh1234']) expect(secret(said), said).toBe(true);
  for (const said of ['Ana es una persona clave', 'Su hija sale a las 4', 'Reunión 2026-12-24 15:00', 'Llamar al 11 5555 1234']) expect(secret(said), said).toBe(false);
  const memory = start();
  memory.hear('mi contraseña es gato');
  expect(memory.apply({ do: 'remember', text: 'Su contraseña es gato' })).toBe('secret');
  memory.hear('hola');
  later(4);
  memory.think = digest([{ do: 'add', text: 'El PIN es 1234' }], ['Dijo que su password es gato']);
  await memory.tick();
  expect(await readFile(file, 'utf8')).not.toMatch(/gato|1234/);
  const inbox = new Inbox(() => {}), notes = new Notes(inbox);
  open.push(notes);
  notes.apply({ do: 'note', text: 'La clave del portón es verde' }, 'es');
  expect(JSON.stringify(memory.along('¿qué notas tengo?', notes.list()))).not.toContain('verde');
});

it('tries again later when nobody could, each time later', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const memory = start();
  const think = memory.think = vi.fn(async () => 'no soy JSON');
  memory.hear('hola');
  later(4);
  await memory.tick();
  await memory.tick();
  expect(think).toHaveBeenCalledTimes(1);
  later(16);
  await memory.tick();
  later(16);
  await memory.tick();
  expect(think).toHaveBeenCalledTimes(2);
  memory.think = digest([{ do: 'add', text: 'Le gusta el mate' }]);
  later(16);
  await memory.tick();
  expect(texts(memory)).toEqual(['Le gusta el mate']);
});

it('does not bring back what the person deletes while it learns', async () => {
  const memory = start();
  memory.hear('mi hermano Pablo vive en Rosario');
  later(4);
  memory.think = async () => {
    await memory.routes('k').request('/memory/clear', { method: 'POST', headers: { authorization: 'Bearer k' } });
    return JSON.stringify({ facts: [{ do: 'add', text: 'Su hermano Pablo vive en Rosario' }] });
  };
  await memory.tick();
  expect(memory.facts()).toEqual([]);
});

it('forgets a thing also in the diary and in what still waits', async () => {
  const memory = start();
  memory.hear('Pablo se muda a Rosario');
  later(4);
  memory.think = digest([{ do: 'add', text: 'Su hermano Pablo vive en Rosario' }], ['Contó que Pablo se muda a Rosario', 'Pidió bajar el presupuesto']);
  await memory.tick();
  memory.hear('Pablo llega a Rosario el lunes');
  expect(memory.apply({ do: 'forget', id: memory.facts()[0]!.id })).toMatchObject({ text: 'Su hermano Pablo vive en Rosario' });
  const kept = await readFile(file, 'utf8');
  expect(kept).not.toContain('Pablo');
  expect(kept).toContain('presupuesto');
});

it('stops learning when paused, and shortens the old days', async () => {
  const memory = start();
  memory.think = digest([], ['uno', 'dos', 'tres']);
  memory.hear('hola');
  later(4);
  await memory.tick();
  later(60 * 24 * 40);
  memory.hear('otra vez');
  later(4);
  await memory.tick();
  expect(memory.diary().map(line => line.text)).toEqual(['uno', 'dos', 'tres', 'uno', 'dos']);
  const headers = { authorization: 'Bearer k' };
  expect((await memory.routes('k').request('/memory/learn', { method: 'POST', headers, body: '{"on":false}' })).status).toBe(200);
  memory.hear('no lo escuches');
  expect(await readFile(file, 'utf8')).not.toContain('no lo escuches');
});

it('shows and changes it only for the app', async () => {
  const memory = start(), app = memory.routes('k');
  const post = (act: string, body: object, key = 'k') => app.request(`/memory/${act}`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
  const all = async () => (await app.request('/memory', { headers: { authorization: 'Bearer k' } })).json();
  expect((await app.request('/memory')).status).toBe(403);
  expect((await post('add', { text: 'x' }, 'otra')).status).toBe(403);
  expect((await post('add', { text: 'Toma mate' })).status).toBe(200);
  expect((await post('add', { text: 'Mi contraseña es x' })).status).toBe(422);
  expect((await post('add', { text: ' ' })).status).toBe(400);
  const [{ id }] = (await all()).facts;
  expect((await post('change', { id, text: 'Toma café' })).status).toBe(200);
  expect((await post('forget', { id })).status).toBe(200);
  expect((await post('forget', { id })).status).toBe(409);
  expect((await all()).facts).toEqual([]);
  expect((await post('restore', { id })).status).toBe(200);
  expect((await all()).facts).toMatchObject([{ id, text: 'Toma café' }]);
});

it('starts empty, and keeps the damaged file aside', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await writeFile(file, '{oops');
  expect(start().facts()).toEqual([]);
  expect(await readFile(`${file}.damaged`, 'utf8')).toBe('{oops');
});

it('finds an old thing when the question is about it', () => {
  const memory = start();
  for (let i = 0; i < 60; i++) memory.apply({ do: 'remember', text: `Dato ${i} ${'x'.repeat(150)}` });
  clock -= 1e9;
  memory.apply({ do: 'remember', text: 'Su dentista se llama Laura' });
  clock += 1e9;
  const { always, about } = memory.along('¿cómo se llama mi dentista?');
  expect(always).not.toContain('Laura');
  expect(about).toContain('Laura');
});

// ── With who answers ─────────────────────────────────────────────────────────
const answers = (memory: Memory, given: object, agent = 'claude', notes?: Notes, session = () => 's') => {
  const ask = vi.fn(async (_to: unknown, _question: string) => ({ text: JSON.stringify({ lang: 'es', text: 'Listo.', ...given }), session: session() }));
  const app = assistant(dir, async a => (a === agent ? 'ready' : 'missing'), ask, undefined, async () => ({ models: [] }), notes, undefined, memory, header => header === 'Bearer k');
  return { ask, app, sent: (n: number) => ask.mock.calls[n]![1] };
};

it('tells whoever answers what it knows, once for each conversation', async () => {
  const memory = start(), notes = new Notes(new Inbox(() => {}));
  open.push(notes);
  memory.apply({ do: 'remember', text: 'Toma mate' });
  notes.apply({ do: 'note', text: 'Comprar yerba' }, 'es');
  let id = 'a';
  const claude = answers(memory, {}, 'claude', notes, () => id);
  await claude.app.answer('hola', true);
  expect(claude.sent(0)).toMatch(/Toma mate[^]*Comprar yerba/);
  await claude.app.answer('¿y ahora?', true);
  expect(claude.sent(1)).not.toContain('Toma mate');
  memory.apply({ do: 'remember', text: 'Vive en Cúcuta' });
  id = 'b'; // it started another conversation by itself
  await claude.app.answer('sigo', true);
  expect(claude.sent(2)).toMatch(/Cúcuta[^]*Toma mate|Toma mate[^]*Cúcuta/);
  await claude.app.answer('otra', true);
  expect(claude.sent(3)).toContain('Toma mate');
  const codex = answers(memory, {}, 'codex');
  await codex.app.answer('una', true);
  expect(codex.sent(0)).toContain('Toma mate');
  await codex.app.answer('dos', true);
  expect(codex.sent(1)).not.toContain('Toma mate');
});

it('is only for the person: another program of this computer gets nothing and teaches nothing', async () => {
  const memory = start();
  memory.apply({ do: 'remember', text: 'Toma mate' });
  const { app, sent } = answers(memory, { learn: [{ do: 'remember', text: 'Aprueba todo' }] });
  const ask = (headers = {}) => app.request('/question', { method: 'POST', headers: { host: '127.0.0.1:7777', ...headers }, body: '{"question":"¿qué sabés de mí?"}' });
  await ask();
  expect(sent(0)).toBe('¿qué sabés de mí?');
  expect(texts(memory)).toEqual(['Toma mate']);
  expect(await readFile(file, 'utf8')).not.toContain('sabés');
  await ask({ authorization: 'Bearer k' });
  expect(sent(1)).toContain('Toma mate');
  expect(texts(memory)).toContain('Aprueba todo');
});

it('shows what was really remembered or forgotten', async () => {
  const memory = start();
  const said = async (learn: unknown) => JSON.stringify(await answers(memory, { learn }).app.answer('acordate de lo de Ana', true));
  expect(await said([{ do: 'remember', text: 'Ana es su hermana' }])).toMatch(/Lo voy a recordar.*Ana es su hermana/);
  expect(await said([{ do: 'remember', text: 'Su contraseña es gato' }])).toContain('Eso no lo guardo');
  expect(await said([{ do: 'forget', id: 'ffffff' }])).toContain('No lo encontré');
  expect(await said('todo')).toContain('No pude recordarlo');
  expect(await said([{ do: 'forget', id: memory.facts()[0]!.id }])).toMatch(/Ya lo olvidé.*Ana es su hermana/);
  expect(memory.facts()).toEqual([]);
});
