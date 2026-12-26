import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { CodexSession } from '../src/codex.ts';
import { where } from '../src/programs.ts';
import { IDLE_MS } from '../src/warm.ts';

let home: string;
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'fredo-codex-')); });
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

/** A stand-in for `codex app-server`. `turn`: what it does with a question, besides taking it. */
function fake(turn: (say: (method: string, params?: object, id?: number) => void, text: string) => void, gone = false) {
  const got: any[] = [];
  let started = 0;
  const start = () => {
    started++;
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: () => child.emit('exit', null),
    });
    const out = (message: object) => child.stdout.write(`${JSON.stringify(message)}\n`);
    child.stdin.on('data', (data: Buffer) => {
      for (const line of String(data).trim().split('\n')) {
        const message = JSON.parse(line);
        got.push(message);
        if (!message.method || message.id === undefined) continue;
        if (gone && message.method === 'thread/resume') { out({ id: message.id, error: { message: 'no rollout found' } }); continue; }
        out({ id: message.id, result: { thread: { id: 't1' } } });
        if (message.method === 'turn/start')
          turn((method, params = {}, id) => out({ method, params: { threadId: 't1', ...params }, ...(id !== undefined && { id }) }), message.params.input[0].text);
      }
    });
    return child as never;
  };
  return { start, got, methods: () => got.map(m => m.method).filter(Boolean), started: () => started };
}
const answers = (say: (method: string, params?: object) => void, text: string) => {
  say('item/completed', { item: { type: 'agentMessage', phase: 'final_answer', text: `re: ${text}` } });
  say('turn/completed', { turn: { status: 'completed' } });
};

it('keeps one conversation, only to read, and goes on with it after a restart', async () => {
  const one = fake(answers);
  const session = new CodexSession(home, { start: one.start });
  expect(await session.ask('hola', { model: 'm', effort: 'low' })).toEqual({ text: 're: hola', session: 't1' });
  await session.ask('¿y?');
  expect(one.methods()).toEqual(['initialize', 'initialized', 'thread/start', 'turn/start', 'turn/start']);
  expect(one.got[2].params).toMatchObject({ sandbox: 'read-only', approvalPolicy: 'on-request' });
  expect(one.got[3].params).toMatchObject({ model: 'm', effort: 'low' });
  session.stop();
  const two = fake(answers);
  await new CodexSession(home, { start: two.start }).ask('sigo');
  expect(two.got[2]).toMatchObject({ method: 'thread/resume', params: { threadId: 't1', sandbox: 'read-only' } });
  const lost = fake(answers, true);
  expect((await new CodexSession(home, { start: lost.start }).ask('otra')).text).toBe('re: otra');
  expect(lost.methods()).toContain('thread/start');
  const later = fake(answers);
  await new CodexSession(home, { start: later.start, now: () => Date.now() + IDLE_MS }).ask('mañana');
  expect(later.methods()).not.toContain('thread/resume');
});

it('says no to what Codex asks leave for, and tells what it is doing', async () => {
  const codex = fake((say, text) => {
    say('item/started', { item: { type: 'webSearch' } });
    say('item/started', { item: { type: 'mcpToolCall', server: 'codex_apps', appContext: { appName: 'Gmail' } } });
    say('item/commandExecution/requestApproval', {}, 90);
    say('mcpServer/elicitation/request', {}, 91);
    say('something/new', {}, 92);
    say('item/completed', { threadId: 'helper', item: { type: 'agentMessage', text: 'not this' } });
    say('item/completed', { item: { type: 'agentMessage', phase: 'commentary', text: 'nor this' } });
    answers(say, text);
  });
  const steps: string[] = [];
  expect((await new CodexSession(home, { start: codex.start }).ask('mandalo', {}, { step: s => steps.push(s) })).text).toBe('re: mandalo');
  expect(steps).toEqual(['Buscando en internet', 'Consultando Gmail']);
  await vi.waitFor(() => expect(codex.got.filter(m => !m.method)).toEqual([
    { id: 90, result: { decision: 'decline' } },
    { id: 91, result: { action: 'decline', content: null, _meta: null } },
    { id: 92, error: { code: -32601, message: 'Fredo does not do this' } },
  ]));
});

it('cancels, fails and takes too long without losing the conversation', async () => {
  let mode = 'quiet';
  const codex = fake((say, text) => {
    if (mode === 'fail') say('turn/completed', { turn: { status: 'failed', error: { message: 'usage limit' } } });
    else if (mode === 'answer') answers(say, text);
  });
  const session = new CodexSession(home, { start: codex.start, answerMs: 300 });
  const stop = new AbortController();
  const asked = session.ask('uno', {}, { signal: stop.signal });
  await expect(session.ask('a la vez')).rejects.toThrow('busy');
  await vi.waitFor(() => expect(codex.methods()).toContain('turn/start'));
  stop.abort();
  await expect(asked).rejects.toThrow('cancelled');
  await expect(session.ask('dos')).rejects.toThrow('timeout');
  mode = 'fail';
  await expect(session.ask('tres')).rejects.toThrow('usage limit');
  mode = 'answer';
  expect((await session.ask('cuatro')).text).toBe('re: cuatro');
  expect(codex.started()).toBe(3);
  expect(codex.methods().filter(m => m === 'thread/start')).toHaveLength(1);
});

it.runIf(process.platform === 'darwin')('finds the Codex inside the ChatGPT app, after the one in the PATH', async () => {
  const bin = join(home, 'bin'), inside = join(home, 'ChatGPT.app/Contents/Resources/codex-cli/bin');
  vi.stubEnv('PATH', bin);
  vi.stubEnv('FREDO_APPS_DIR', home);
  expect(where('codex')).toBe('codex');
  for (const dir of [inside, bin]) {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'codex'), '');
    await chmod(join(dir, 'codex'), 0o755);
    expect(where('codex')).toBe(dir === bin ? 'codex' : join(inside, 'codex'));
  }
  expect(where('claude')).toBe('claude');
});
