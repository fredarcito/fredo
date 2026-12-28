import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StatusState } from '@fredo/protocol';
import { sayable } from '../src/answers.ts';
import { assistant, notice, type Card } from '../src/assistant.ts';
import { startHub, type Hub } from '../src/server.ts';
import { Deaf, MEANWHILE, PATIENCE_MS, QUIET_MS, Talk, listen, type Listener, type Working } from '../src/talk.ts';
import { connectFakeRobot, waitFor } from '../src/testing.ts';
import { sentences, type Speech } from '../src/voice.ts';
import { type Along, stepOf } from '../src/warm.ts';

const WebSocket = createRequire(createRequire(import.meta.url).resolve('@hono/node-ws'))('ws');
const piece = new Uint8Array(180).fill(7);
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fredo-talk-'));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});
/** Stands in for fredo-listen. */
async function program(body: string): Promise<void> {
  const file = join(dir, 'listen');
  await writeFile(file, `#!/bin/sh\n${body}\n`);
  await chmod(file, 0o755);
  vi.stubEnv('FREDO_LISTEN', file);
}
function setup(text: () => Promise<string>) {
  const states: StatusState[] = [];
  const cards: string[] = [];
  const listener = { hear: vi.fn(), text, cancel: vi.fn() } satisfies Listener;
  const answer = vi.fn(async (said: string) => notice('Claude Code', `Sobre: ${said}`));
  const talk = new Talk({
    answer, listen: () => listener, status: s => states.push(s), show: c => cards.push(JSON.stringify(c.view)),
  });
  return { talk, listener, answer, states, cards };
}

describe('an answer read while it is written', () => {
  const json = (text: string, before = '') => `{"lang":"es",${before}"text":"${text}`;
  const long = 'Primera frase de la respuesta. Segunda frase, que sigue. Tercera frase.';
  it('knows what may be said', () => {
    expect(sayable(json('Hola \\"tú\\". Sig\\'))).toEqual({ lang: 'es', text: 'Hola "tú". Sig' });
    expect(sayable(json('Hola', '"reply":"Responder",'))).toMatchObject({ text: 'Hola' });
    for (const no of ['', '{', '{"lang":"es"', '{"text":"Hola', 'Hola', json('Anotado.', '"memo":[{"do":"note"}],'), json('Hola', '"viewJson":"{}",')]) expect(sayable(no)).toBeUndefined();
  });
  async function run(end: string, act: (talk: Talk, tell: (partial: string) => void, said: string[][]) => void | Promise<void> = () => {}) {
    const said: string[][] = [], cards: string[] = [];
    let along!: Along, answered!: (card: Card) => void;
    const talk = new Talk({
      answer: (_, a) => { along = a; return new Promise(resolve => { answered = resolve; }); },
      listen: () => ({ hear() {}, text: async () => 'hola', cancel() {} }), status() {}, show: c => cards.push(JSON.stringify(c.view)),
      say: async (speech, signal) => {
        const one: string[] = [];
        said.push(one);
        for await (const piece of speech.pieces ?? sentences(speech)) if (!signal.aborted) one.push(piece);
      },
    });
    talk.hear(piece);
    const over = talk.end();
    await waitFor(() => !!along);
    const tell = (partial: string) => along.words!(partial);
    await act(talk, tell, said);
    answered({ ...notice('Codex', end), say: { text: end, lang: 'es' } });
    await over;
    return { said, cards };
  }
  const turns = () => new Promise(resolve => setTimeout(resolve, 5));
  it('starts with the first sentence and goes on to the end, each once', async () => {
    const { said, cards } = await run(long, async (_, tell, said) => {
      tell(json('Primera frase de'));
      await turns();
      expect(said).toEqual([]);
      tell(json('Primera frase de la respuesta. Segunda'));
      await turns();
      expect(said).toEqual([['Primera frase de la respuesta.']]);
      tell(json(`${long}"`));
    });
    expect(said).toEqual([sentences({ text: long, lang: 'es' })]);
    expect(cards).toHaveLength(1);
  });
  it('says what it ended up being, if that is something else', async () => {
    const { said } = await run('No pude hacerlo.', async (_, tell) => { tell(json(long)); await turns(); });
    expect(said.at(-1)).toEqual(['No pude hacerlo.']);
    expect(said).toHaveLength(2);
  });
  it('stays silent once they silence him', async () => {
    const { said, cards } = await run(long, async (talk, tell) => {
      tell(json('Primera frase de la respuesta. Segunda'));
      await turns();
      talk.hush();
      tell(json(long));
    });
    expect(said).toEqual([['Primera frase de la respuesta.']]);
    expect(cards).toHaveLength(1);
  });
});

describe('what the person says', () => {
  it('is heard as they say it, and answered once they finish', async () => {
    const { talk, listener, answer, states, cards } = setup(async () => 'qué hora es');
    talk.hear(piece);
    talk.hear(piece);
    expect(states).toEqual(['listening']);
    await talk.end();
    expect(listener.hear).toHaveBeenCalledTimes(2);
    expect(answer).toHaveBeenCalledWith('qué hora es', expect.anything());
    expect(states).toEqual(['listening', 'thinking', 'idle']);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toContain('Sobre: qué hora es');
  });

  it('never takes what is not a packet, nor more than a minute and a half', () => {
    const { talk, listener } = setup(async () => '');
    talk.hear(new Uint8Array(0));
    talk.hear(new Uint8Array(5000));
    expect(listener.hear).not.toHaveBeenCalled();
    for (let i = 0; i < 2000; i++) talk.hear(piece);
    expect(listener.hear).toHaveBeenCalledTimes(1500);
  });

  it('is forgotten after a tap', async () => {
    const { talk, listener, answer, states, cards } = setup(async () => 'algo');
    talk.hear(piece);
    talk.cancel();
    expect(listener.cancel).toHaveBeenCalled();
    expect(states).toEqual(['listening', 'idle']);
    expect(answer).not.toHaveBeenCalled();
    expect(cards).toHaveLength(0);
  });

  it('asks nothing without words, and says so', async () => {
    const silent = setup(async () => '');
    silent.talk.hear(piece);
    await silent.talk.end();
    expect(silent.answer).not.toHaveBeenCalled();
    expect(silent.cards[0]).toContain('No te escuché');
    const nothing = setup(async () => 'algo');
    await nothing.talk.end(); // not a single piece arrived
    expect(nothing.answer).not.toHaveBeenCalled();
    expect(nothing.cards[0]).toContain('No te escuché');
  });

  it('explains why this computer cannot listen', async () => {
    for (const [why, words] of [['missing', 'app de Fredo'], ['old', 'macOS 26'], ['learning', 'Apple']] as const) {
      const { talk, cards, states } = setup(async () => { throw new Deaf(why); });
      talk.hear(piece);
      await talk.end();
      expect(cards[0]).toContain(words);
      expect(states.at(-1)).toBe('idle');
    }
  });

  it('keeps listening when an earlier answer arrives', async () => {
    let answered = (_: string) => {};
    const { talk, states } = setup(() => new Promise(resolve => { answered = resolve; }));
    talk.hear(piece);
    const first = talk.end();
    talk.hear(piece);
    answered('primera');
    await first;
    expect(states.at(-1)).toBe('listening');
  });

  it('never reaches the log', async () => {
    const { talk } = setup(async () => 'la clave es secreta');
    talk.hear(piece);
    await talk.end();
    expect(JSON.stringify(vi.mocked(console.log).mock.calls)).toContain('4 words');
    expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain('secreta');
  });
});

describe('while the answer is on its way', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  function slow() {
    const seen: (Working | null)[] = [], cards: string[] = [], said: string[] = [], states: StatusState[] = [];
    let along!: Along, answered!: (body: string) => void;
    const talk = new Talk({
      listen: () => ({ hear() {}, text: async () => '¿Llueve hoy?', cancel() {} }),
      answer: (_, a) => { along = a; return new Promise(resolve => { answered = body => resolve({ ...notice('Claude Code', body), say: { text: body, lang: 'es' } }); }); },
      show: c => cards.push(JSON.stringify(c.view)), status: s => states.push(s), working: w => seen.push(w),
      say: async (speech: Speech) => { said.push(speech.text); },
    });
    talk.hear(piece);
    return { talk, seen, cards, said, states, over: talk.end(), step: (doing: string) => along.step!(doing), signal: () => along.signal!, answer: (body: string) => answered(body) };
  }

  it('shows what he heard, then what the agent does, and that it is over', async () => {
    const t = slow();
    expect(t.seen).toEqual([{}]);
    await vi.advanceTimersByTimeAsync(100);
    expect(t.seen.at(-1)).toEqual({ heard: '¿Llueve hoy?' });
    t.step('Leyendo archivos');
    t.step('Buscando en internet');
    expect(t.seen).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2500);
    expect(t.seen.at(-1)).toEqual({ heard: '¿Llueve hoy?', doing: 'Buscando en internet' });
    t.answer('No.');
    await t.over;
    expect(t.seen).toHaveLength(4);
    expect(t.seen.at(-1)).toBeNull();
    expect(t.said).toEqual(['No.']);
  });

  it('asks for a moment aloud, once, only if it takes long', async () => {
    const t = slow();
    await vi.advanceTimersByTimeAsync(PATIENCE_MS - 1);
    expect(t.said).toEqual([]);
    await vi.advanceTimersByTimeAsync(PATIENCE_MS * 5);
    expect(t.said).toEqual(['Dame un momento, estoy en eso.']);
    t.answer('No.');
    await t.over;
    expect(t.said.at(-1)).toBe('No.');
  });

  it('does not ask for a moment again and again, nor with the same words', async () => {
    const t = slow(), ways = MEANWHILE.es!, next = async () => {
      t.talk.hear(piece);
      const over = t.talk.end();
      await vi.advanceTimersByTimeAsync(PATIENCE_MS);
      t.answer('No.');
      await over;
      return t.said.splice(0);
    };
    await vi.advanceTimersByTimeAsync(100);
    t.answer('No.');
    await t.over;
    t.said.splice(0);
    expect(await next()).toEqual([ways[0], 'No.']);
    expect(await next()).toEqual(['No.']);
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(await next()).toEqual([ways[1], 'No.']);
  });

  it('leaves it when they do not want it any more', async () => {
    const t = slow();
    await vi.advanceTimersByTimeAsync(100);
    t.talk.stop();
    await t.over;
    expect(t.signal().aborted).toBe(true);
    expect(t.seen.at(-1)).toBeNull();
    expect(t.states.at(-1)).toBe('idle');
    t.answer('Tarde.');
    await vi.advanceTimersByTimeAsync(PATIENCE_MS);
    expect([t.cards, t.said]).toEqual([[], []]);
  });

  it('goes back to the task under way after another question', async () => {
    const seen: (Working | null)[] = [], cards: string[] = [], asked: Along[] = [], answers: ((body: string) => void)[] = [];
    const talk = new Talk({
      listen: () => ({ hear() {}, text: async () => `pregunta ${asked.length + 1}`, cancel() {} }),
      answer: (_, a) => { asked.push(a); return new Promise(resolve => answers.push(body => resolve(notice('Fredo', body)))); },
      show: c => cards.push(JSON.stringify(c.view)), status() {}, working: w => seen.push(w),
    });
    talk.hear(piece);
    const task = talk.end();
    await vi.advanceTimersByTimeAsync(3000);
    asked[0]!.step!('Corriendo las pruebas', 'fredo');
    await vi.advanceTimersByTimeAsync(10);
    talk.hear(piece);
    const other = talk.end();
    await vi.advanceTimersByTimeAsync(3000);
    asked[0]!.step!('Compilando');
    await vi.advanceTimersByTimeAsync(10);
    expect(seen.at(-1)).toEqual({ heard: 'pregunta 2' });
    answers[1]!('Estoy compilando.');
    await other;
    expect(seen.at(-1)).toEqual({ heard: 'pregunta 1', doing: 'Compilando', where: 'fredo', ms: expect.any(Number) });
    answers[0]!('Listo.');
    await task;
    expect(seen.at(-1)).toBeNull();
    expect(cards.map(c => /Estoy compilando|Listo/.exec(c)?.[0])).toEqual(['Estoy compilando', 'Listo']);
  });

  it('puts the tools in words', () => {
    expect(['WebSearch', 'mcp__claude_ai_Google_Calendar__list_events', 'mcp__plugin_sentry_sentry__find', 'mcp__linear__get_issue', 'TodoWrite'].map(tool => stepOf(tool)))
      .toEqual(['Buscando en internet', 'Consultando Google Calendar', 'Consultando Sentry', 'Consultando Linear', undefined]);
  });
});

describe('the program that listens', () => {
  it('takes each packet after its length and gives the text', async () => {
    await program(`echo "$# $(od -An -tu1 | tr -s ' \\n' ' ')"`);
    const heard = listen();
    heard.hear(new Uint8Array([7, 8, 9]));
    heard.hear(new Uint8Array([5]));
    expect(await heard.text()).toBe('0  3 0 7 8 9 1 0 5');
  });

  it('tells apart what is missing', async () => {
    vi.stubEnv('FREDO_LISTEN', join(dir, 'nothing-here'));
    await expect(listen().text()).rejects.toMatchObject({ why: 'missing' });
    await program('exit 3');
    await expect(listen().text()).rejects.toMatchObject({ why: 'old' });
    await program('exit 1');
    await expect(listen().text()).rejects.toThrow('ended with 1');
  });

  it('gets the language once, and only when it is missing', async () => {
    const log = join(dir, 'installs');
    await program(`if [ "$1" = install ]; then echo x >> "${log}"; sleep 0.3; else exit 4; fi`);
    await expect(listen().text()).rejects.toMatchObject({ why: 'learning' });
    await expect(listen().text()).rejects.toMatchObject({ why: 'learning' });
    await new Promise(r => setTimeout(r, 200));
    const { readFile } = await import('node:fs/promises');
    expect(await readFile(log, 'utf8')).toBe('x\n');
  });
});

describe('a robot', () => {
  let hub: Hub;
  afterEach(() => hub.close());

  it('gets the answer to what it heard; the others only see that he listens and thinks', async () => {
    vi.stubEnv('FREDO_HOME', dir);
    vi.stubEnv('PATH', '/usr/bin:/bin'); // no agents here
    vi.stubEnv('FREDO_APPS_DIR', dir);
    await program('cat >/dev/null; echo hola');
    hub = await startHub({ port: 0, assistant: true });
    const other = await connectFakeRobot(hub, 'other');
    const ws = new WebSocket(`${hub.url.replace('http', 'ws')}/ws`);
    const got: Array<{ type: string }> = [];
    ws.on('message', (data: Buffer) => got.push(JSON.parse(String(data))));
    await new Promise(resolve => ws.once('open', resolve));
    ws.send(JSON.stringify({ type: 'hello', protocol: 1, robot: { kind: 'device' } }));
    ws.send(piece);
    ws.send(piece);
    ws.send(JSON.stringify({ type: 'talk', state: 'end' }));
    await waitFor(() => got.some(m => m.type === 'view'));
    expect(JSON.stringify(got.find(m => m.type === 'view'))).toContain('¿Quién contesta?');
    await waitFor(() => other.statuses.at(-1) === 'idle' && other.statuses.includes('thinking'));
    expect(other.statuses).toContain('listening');
    expect(other.received).toHaveLength(0);
    ws.close();
    await other.close();
  });

  it('that cannot answer for the person cannot talk for them either', async () => {
    const heard = vi.fn();
    hub = await startHub({ port: 0, appKey: 'the-key', assistant: changed => assistant(dir, async () => 'missing', undefined, changed, async () => ({ models: [] })), listen: () => ({ hear: heard, text: async () => 'hola', cancel() {} }) });
    const stranger = await connectFakeRobot(hub, 'stranger');
    const ws = new WebSocket(`${hub.url.replace('http', 'ws')}/ws`);
    await new Promise(resolve => ws.once('open', resolve));
    ws.send(JSON.stringify({ type: 'hello', protocol: 1, robot: { kind: 'device' } }));
    ws.send(piece);
    ws.send(JSON.stringify({ type: 'talk', state: 'end' }));
    ws.send(JSON.stringify({ type: 'priority', source: 'x', on: true }));
    await new Promise(r => setTimeout(r, 100));
    expect(heard).not.toHaveBeenCalled();
    expect(stranger.statuses).not.toContain('listening');
    ws.close();
    await stranger.close();
  });
});

it('tells the agent that a question was spoken, and leaves out the button to write back', async () => {
  const ask = vi.fn(async () => ({ text: 'Respuesta' }));
  const app = assistant(dir, async a => (a === 'claude' ? 'ready' : 'missing'), ask);
  const spoken = JSON.stringify(await app.answer('aprobá el pulol rico este', true));
  expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ agent: 'claude' }), expect.stringMatching(/^aprobá el pulol rico este\n\[Spoken/), expect.anything());
  expect(spoken).toContain('Respuesta');
  expect(spoken).not.toContain('Responder');
  const written = JSON.stringify(await app.answer('hola'));
  expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ agent: 'claude' }), 'hola', expect.anything());
  expect(written).toContain('Responder');
});

it('tells each thing they ask as a task, stops only one, and does not cover another answer', async () => {
  const tasks: unknown[] = [], later: string[] = [], shown: string[] = [], answers: ((card: string) => void)[] = [], about: unknown[] = [];
  const talk = new Talk({
    name: 't', listen: () => ({ hear() {}, text: async () => 'algo', cancel() {} }), status: () => {},
    answer: (_, along) => { along.who!('Claude'); along.step!('Editando', 'fredo'); about.push(along.about); return new Promise(resolve => answers.push(body => resolve(notice('Claude', body)))); },
    show: card => shown.push(JSON.stringify(card)), later: (_, asked) => later.push(asked), task: (id, now) => tasks.push([id, now]),
  });
  const say = async (task?: string) => { talk.hear(new Uint8Array(1)); const over = talk.end(task); const n = answers.length; await vi.waitFor(() => expect(answers.length).toBeGreaterThan(n)); return over; };
  void say(); await vi.waitFor(() => expect(answers).toHaveLength(1));
  void say(); await vi.waitFor(() => expect(answers).toHaveLength(2));
  expect(tasks).toEqual([['t:1', { who: 'Claude', asked: 'algo' }], ['t:1', { doing: 'Editando', where: 'fredo' }], ['t:2', { who: 'Claude', asked: 'algo' }], ['t:2', { doing: 'Editando', where: 'fredo' }]]);
  talk.stop('t:1');
  await vi.waitFor(() => expect(tasks.at(-1)).toEqual(['t:1', null]));
  expect(talk.busy).toBe(true);
  talk.hear(new Uint8Array(1));
  answers[1]!('listo');
  await vi.waitFor(() => expect(later).toEqual(['algo']));
  expect(shown).toEqual([]);
  void talk.end('codex:x');
  await vi.waitFor(() => expect(about.at(-1)).toBe('codex:x'));
  expect(tasks.at(-1)).toEqual(['t:2', null]);
  answers[2]!('bien');
  await vi.waitFor(() => expect(shown).toHaveLength(1));
});
