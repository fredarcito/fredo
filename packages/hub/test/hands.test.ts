import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { decode } from '../src/answers.ts';
import { assistant } from '../src/assistant.ts';
import { HANDS_TITLE, Hands, questionOf, stepOf } from '../src/hands.ts';
import { Inbox } from '../src/inbox.ts';
import type { Models } from '../src/programs.ts';
import { startHub } from '../src/server.ts';

let dir: string, file: string, program: string, inbox: Inbox;
const made: Hands[] = [];
/** Does what the request says: "ask" asks first, "hang" never ends, "die" closes, "access" lacks a permission. */
const FAKE = `#!${process.execPath}
const { createInterface } = require('node:readline');
const say = line => console.log(JSON.stringify(line));
require('node:fs').appendFileSync(__dirname + '/starts', process.argv.slice(2).join(' ') + '\\n');
let now;
say({ ready: true });
createInterface({ input: process.stdin }).on('line', raw => {
  const m = JSON.parse(raw);
  if (m.cancel) return say({ end: now, how: 'cancelled', text: '' });
  if (m.answer) return say({ end: now, how: m.yes ? 'done' : 'denied', text: m.yes ? 'Lo envié.' : '' });
  now = m.id;
  say({ id: now, step: 'click', on: 'Sala' });
  if (m.do === 'die') process.exit(1);
  if (m.do === 'hang') return;
  if (m.do === 'ask') return say({ ask: 'q1', id: now, action: 'Clicking Enviar', on: 'Enviar', window: 'Reserva' });
  if (m.do === 'aloud') { say({ id: now, thought: 'Elijo la sala Sur' }); say({ id: now, step: 'click', on: 'Sur' }); }
  if (m.do === 'short') return say({ end: now, how: 'failed', text: 'La canción no sonó.' });
  if (m.do === 'access') return say({ end: now, how: 'failed', text: 'Accessibility permission is off. Accessibility access' });
  say({ end: now, how: 'done', text: m.do + ' con ' + m.model });
}).on('close', () => process.exit());
`;
const offer = async (agent: string): Promise<Models> => ({ models: agent === 'claude'
  ? [{ id: 'claude-opus-5-6', name: 'Opus 5.6' }, { id: 'claude-haiku-5-5', name: 'Haiku 5.5' }, { id: 'claude-haiku-4-5', name: 'Haiku 4.5' }]
  : [{ id: 'gpt-6.1-terra', name: 'GPT-6.1-Terra' }] });
const has = (...agents: string[]) => async (agent: string) => agents.includes(agent);
const make = (over = {}) => {
  const hands = new Hands(inbox, { file, program, probe: has('claude', 'codex'), offer, sort: async () => false, ...over });
  made.push(hands);
  return hands;
};
const going = () => new AbortController().signal;
const asked = () => vi.waitFor(() => { const [one] = inbox.list(); expect(one).toBeDefined(); return one!; }, 10_000);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fredo-hands-'));
  file = join(dir, 'hands.json');
  program = join(dir, 'buadive');
  await writeFile(program, FAKE);
  await writeFile(join(dir, 'package.json'), '{}');
  await chmod(program, 0o755);
  inbox = new Inbox(() => {});
});
afterEach(async () => {
  made.splice(0).forEach(hands => hands.close());
  await rm(dir, { recursive: true, force: true });
});

it('lists what is on this computer, begins with Haiku, and keeps the choice', async () => {
  const hands = make();
  await hands.look();
  expect(hands.list().map(h => h.id)).toEqual(['claude claude-opus-5-6', 'claude claude-haiku-5-5', 'codex gpt-6.1-terra']);
  expect(hands.chosen()?.name).toBe('Haiku 5.5');
  expect(hands.choose('hermes x')).toBe(false);
  expect(hands.choose('codex gpt-6.1-terra')).toBe(true);
  const later = make();
  await later.look();
  expect(later.chosen()?.name).toBe('GPT-6.1-Terra');
  const without = make({ probe: has('claude') });
  await without.look();
  expect(without.chosen()?.name).toBe('Haiku 5.5');
});

it('fits on the robot, always with the chosen one', async () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `a/${String.fromCharCode(97 + i % 26)}x${i}`, name: `${String.fromCharCode(97 + i % 26).repeat(i + 1)} model` }));
  const hands = make({ probe: has('opencode'), offer: async () => ({ models: many }) });
  await hands.look();
  expect(hands.list()).toHaveLength(30);
  hands.choose(`opencode ${many[29]!.id}`);
  expect(hands.list(8)).toHaveLength(8);
  expect(hands.list(8).at(-1)?.model).toBe(many[29]!.id);
});

it('says its own sentence instead of each click, once it has one', async () => {
  const hands = make(), steps: string[] = [];
  hands.allow(true);
  await hands.do('aloud', { signal: going(), step: what => steps.push(what) });
  expect(steps).toEqual(['Tocando Sala', 'Elijo la sala Sur', 'Elijo la sala Sur']);
});

it('asks for leave the first time, shows the steps, and stays open for the next', async () => {
  const hands = make(), steps: string[] = [];
  const first = hands.do('pon Grasa', { signal: going(), step: what => steps.push(what) });
  const one = await asked();
  expect(one).toMatchObject({ title: HANDS_TITLE });
  expect(one.detail).toContain('Ahora: pon Grasa');
  inbox.answer(one.id, true);
  expect(await first).toEqual({ how: 'done', text: 'pon Grasa con claude-haiku-5-5' });
  expect(steps).toEqual(['Tocando Sala']);
  expect((await hands.do('otra', { signal: going() })).how).toBe('done');
  expect((await readFile(join(dir, 'starts'), 'utf8')).trim().split('\n')).toEqual(['serve --provider claude --model claude-haiku-5-5 --effort low']);
  expect(make().on).toBe(true);
});

it('does nothing without leave, and does not keep a no', async () => {
  const hands = make(), no = hands.do('algo', { signal: going() });
  inbox.answer((await asked()).id, false);
  expect((await no).how).toBe('refused');
  expect(hands.on).toBe(false);
  await expect(readFile(join(dir, 'starts'))).rejects.toThrow();
});

it('asks each time before it pays, even with leave', async () => {
  const hands = make();
  hands.allow(true);
  for (const yes of [true, false]) {
    const done = hands.do('ask', { signal: going() }), one = await asked();
    expect(one).toMatchObject({ title: '¿Hacer este pago?', detail: 'Va a tocar «Enviar»\nen Reserva' });
    inbox.answer(one.id, yes);
    expect((await done).how).toBe(yes ? 'done' : 'denied');
  }
});

it('lets go when cancelled, and takes its question away', async () => {
  const hands = make(), stop = new AbortController();
  hands.allow(true);
  const done = hands.do('ask', { signal: stop.signal });
  await asked();
  stop.abort();
  expect((await done).how).toBe('cancelled');
  expect(inbox.list()).toEqual([]);
  expect((await hands.do('otra', { signal: going() })).how).toBe('done');
});

it('does one thing at a time, and tells when it cannot', async () => {
  const hands = make(), stop = new AbortController();
  hands.allow(true);
  const long = hands.do('hang', { signal: stop.signal });
  expect((await hands.do('otra', { signal: going() })).how).toBe('busy');
  stop.abort();
  await long;
  expect((await hands.do('die', { signal: going() })).how).toBe('failed');
  expect((await hands.do('access', { signal: going() })).how).toBe('access');
  expect((await make({ program: join(dir, 'nothing') }).do('algo', { signal: going() })).how).toBe('missing');
});

it('only the app changes it', async () => {
  const hub = await startHub({ port: 0, appKey: 'k', hands: { file, program, probe: has('claude'), offer } });
  try {
    const call = (authorization: string, body?: unknown) => fetch(`${hub.url}/hands/settings`, { headers: { 'content-type': 'application/json', authorization }, ...(body !== undefined && { method: 'POST', body: JSON.stringify(body) }) });
    expect((await call('', { on: true })).status).toBe(403);
    await vi.waitFor(async () => expect(await (await call('Bearer k')).json()).toMatchObject({ here: true, on: false, selected: 'claude claude-haiku-5-5' }));
    expect(await (await call('Bearer k', { on: true, selected: 'claude claude-opus-5-6' })).json()).toMatchObject({ on: true, selected: 'claude claude-opus-5-6' });
    expect((await call('Bearer k', { selected: 'nobody' })).status).toBe(400);
  } finally {
    await hub.close();
  }
});

it('is what the hub does with "mac", only for the person', async () => {
  const hands = make();
  hands.allow(true);
  await hands.look();
  const heard: string[] = [];
  let order = 'pon Grasa';
  const answers = assistant(dir, async () => 'ready', async (_, question) => { heard.push(question); return { text: JSON.stringify({ lang: 'es', mac: order, text: 'Voy a ponerla.' }) }; },
    undefined, async () => ({ models: [] }), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, hands);
  await answers.change({ selected: 'claude' });
  const card = await answers.answer('pon Grasa en Música', true);
  expect(card.say).toEqual({ text: 'Listo. pon Grasa con claude-haiku-5-5', lang: 'es' });
  expect(heard[0]).toContain('[Fredo has hands on this computer');
  order = 'short';
  expect((await answers.answer('pon otra', true)).say?.text).toBe('No pude hacerlo. La canción no sonó.');
  const other = await answers.answer('pon Grasa en Música');
  expect(other.say?.text).toContain('Solo manejo la computadora si me lo pides tú');
  expect(heard[2]).not.toContain('Fredo has hands');
  expect(await answers.shown()).toMatchObject({ hand: 'claude claude-haiku-5-5' });
});

it('goes straight to the hands when it is plainly for them, and whoever answers lets go', async () => {
  const sorted: unknown[] = [], heard: string[] = [];
  let let_go = 0;
  const hands = make({ sort: async (question: string, who: unknown) => { sorted.push(who); return /Grasa/.test(question); } });
  hands.allow(true);
  await hands.look();
  const answers = assistant(dir, async () => 'ready', (_, question, along) => new Promise((resolve, reject) => {
    heard.push(question);
    along?.signal?.addEventListener('abort', () => { let_go++; reject(Error('cancelled')); });
    if (!/Grasa/.test(question.split('\n')[0]!)) setTimeout(() => resolve({ text: '{"lang":"es","text":"144"}' }), 30);
  }), undefined, async () => ({ models: [] }), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, hands);
  await answers.change({ selected: 'codex' });
  const who: unknown[] = [];
  expect((await answers.answer('pon Grasa en Música', true, { who: (...one) => who.push(one) })).say?.text).toMatch(/^Listo\. pon Grasa en Música/);
  // While it drives, the robot names the one that drives.
  expect(who.at(-1)).toEqual(['Haiku 5.5', 'Claude Code']);
  expect(who[0]).not.toEqual(who.at(-1));
  expect(let_go).toBe(1);
  expect(sorted).toEqual([{ agent: 'claude', model: 'claude-haiku-5-5' }]);
  expect((await answers.answer('cuánto es doce por doce', true)).say?.text).toBe('144');
  expect(heard[1]).toContain('You did it on the screen');
  // Not for another program, and not when they name who answers.
  await answers.answer('cuánto es uno más uno');
  await answers.answer('Claude, cuánto es dos más dos', true);
  expect(sorted).toHaveLength(2);
});

it('uses what they have: Terra with only Codex, and no shortcut with neither', async () => {
  const sorted: unknown[] = [], sort = async (_: string, who: unknown) => { sorted.push(who); return true; };
  const codex = make({ probe: has('codex'), sort }), neither = make({ probe: has('opencode'), sort });
  await Promise.all([codex.look(), neither.look()]);
  expect(await codex.mine('pon Grasa')).toBe(true);
  expect(sorted).toEqual([{ agent: 'codex', model: 'gpt-6.1-terra' }]);
  expect(neither.mine('pon Grasa')).toBeUndefined();
});

it('says each step and question in plain words, never what it types', () => {
  expect(stepOf('type_text', 'mi clave')).toBe('Escribiendo');
  expect(stepOf('open_app', 'Música')).toBe('Abriendo Música');
  expect(stepOf('wait', '')).toBeUndefined();
  expect(questionOf('Continuar', 'Tienda')).toEqual({ title: '¿Hacer este pago?', detail: 'Va a tocar «Continuar»\nen Tienda' });
  expect(questionOf('pay', '').detail).toBe('Va a pagar');
  expect(decode('{"mac":"  pon Grasa ","text":"x"}', 'es').mac).toBe('pon Grasa');
  expect(decode('{"mac":true,"text":"x"}', 'es').mac).toBeUndefined();
});
