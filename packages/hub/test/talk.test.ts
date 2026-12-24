import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StatusState } from '@fredo/protocol';
import { assistant, notice } from '../src/assistant.ts';
import { startHub, type Hub } from '../src/server.ts';
import { Deaf, Talk, listen, type Listener } from '../src/talk.ts';
import { connectFakeRobot, waitFor } from '../src/testing.ts';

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

describe('what the person says', () => {
  it('is heard as they say it, and answered once they finish', async () => {
    const { talk, listener, answer, states, cards } = setup(async () => 'qué hora es');
    talk.hear(piece);
    talk.hear(piece);
    expect(states).toEqual(['listening']);
    await talk.end();
    expect(listener.hear).toHaveBeenCalledTimes(2);
    expect(answer).toHaveBeenCalledWith('qué hora es');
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
  expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ agent: 'claude' }), expect.stringMatching(/^aprobá el pulol rico este\n\[Spoken/));
  expect(spoken).toContain('Respuesta');
  expect(spoken).not.toContain('Responder');
  const written = JSON.stringify(await app.answer('hola'));
  expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ agent: 'claude' }), 'hola');
  expect(written).toContain('Responder');
});
