import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { CodexSession, leaveOf } from '../src/codex.ts';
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
        out({ id: message.id, result: { thread: { id: 't1' }, turn: { id: 'turn1' } } });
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

it('opens before the question, answers before the turn closes, and tells what it writes', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let close = () => {};
  const one = fake((say, text) => {
    say('item/started', { item: { type: 'agentMessage', phase: 'commentary' } });
    say('item/agentMessage/delta', { delta: 'I will look' });
    say('item/started', { item: { type: 'agentMessage', phase: 'final_answer' } });
    for (const delta of ['re', ': ', text]) say('item/agentMessage/delta', { delta });
    say('item/completed', { item: { type: 'agentMessage', phase: 'final_answer', text: `re: ${text}` } });
    close = () => say('turn/completed', { turn: { status: 'completed' } });
  });
  const session = new CodexSession(home, { start: one.start });
  await session.ready();
  expect(one.methods()).toEqual(['initialize', 'initialized', 'thread/start']);
  const written: string[] = [];
  expect((await session.ask('a', {}, { words: w => written.push(w) })).text).toBe('re: a');
  expect(written).toEqual(['re', 're: ', 're: a']);
  expect(one.started()).toBe(1);
  // The next one waits for that turn to close.
  const next = session.ask('b');
  await new Promise(resolve => setImmediate(resolve));
  expect(one.methods().filter(m => m === 'turn/start')).toHaveLength(1);
  close();
  expect((await next).text).toBe('re: b');
  close();
  session.stop();
  // Opened for nothing: it closes.
  await session.ready();
  expect(one.started()).toBe(2);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  await session.ready();
  expect(one.started()).toBe(3);
  session.stop();
  vi.useRealTimers();
});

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

it('starts another conversation when its rules changed, as an open one keeps the old ones', async () => {
  const file = join(home, 'codex-session.json');
  const first = new CodexSession(home, { start: fake(answers).start });
  await first.ask('hola');
  first.stop();
  const { rules, ...before } = JSON.parse(await readFile(file, 'utf8'));
  expect(rules).toBeTruthy();
  for (const old of [before, { ...before, rules: 'others' }]) {
    await writeFile(file, JSON.stringify(old));
    const codex = fake(answers);
    const session = new CodexSession(home, { start: codex.start });
    await session.ask('sigo');
    session.stop();
    expect(codex.methods()).toContain('thread/start');
    expect(codex.methods()).not.toContain('thread/resume');
  }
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

it('knows what stays on this Mac from what goes out through a service', () => {
  const ask = (_meta: object) => leaveOf('mcpServer/elicitation/request', { serverName: 'cua_repl', mode: 'form', message: 'Allow?', requestedSchema: { type: 'object', properties: {} }, _meta })!.leave.mac;
  expect(ask({ connector_id: 'computer-use', connector_name: 'Computer Use', tool_params: { app: 'com.apple.Music' } })).toBe(true);
  expect(leaveOf('mcpServer/elicitation/request', { serverName: 'cua_repl', mode: 'form', message: 'Allow?', _meta: { connector_id: 'computer-use', tool_params_display: [{ name: 'app', value: 'Music' }] } })!.leave).toEqual({ title: '¿Usar Music?', detail: '', mac: true });
  expect(ask({ connector_id: 'browser-use', connector_name: 'Chrome', tool_params: { origin: 'https://a.com' } })).toBe(true);
  expect(ask({ connector_id: 'gmail', connector_name: 'Gmail', tool_params: { to: 'ana@x.com' } })).toBeUndefined();
  expect(ask({})).toBeUndefined();
  expect(leaveOf('item/commandExecution/requestApproval', { command: 'x'.repeat(5000) })!.leave.mac).toBe(true);
});

it('does what the person approves, seeing it whole, and nothing else', async () => {
  const mail = { serverName: 'codex_apps', mode: 'form', message: 'Allow Gmail to send an email?', requestedSchema: { type: 'object', properties: {} },
    _meta: { connector_name: 'Gmail', tool_params_display: [{ name: 'to', display_name: 'To', value: 'ana@x.com' }, { name: 'body', value: 'x'.repeat(900) }] } };
  const codex = fake((say, text) => {
    say('item/started', { item: { type: 'fileChange', id: 'f1', changes: [{ path: '/a/b.ts' }] } });
    say('mcpServer/elicitation/request', mail, 90);
    say('item/commandExecution/requestApproval', { command: "/bin/zsh -lc 'npm test'", cwd: '/a' }, 91);
    say('item/fileChange/requestApproval', { itemId: 'f1' }, 92);
    say('mcpServer/elicitation/request', { ...mail, mode: 'url' }, 93);
    if (text === 'espera') return;
    setTimeout(() => answers(say, text), 130);
  });
  const asked: { title: string; detail: string }[] = [];
  const session = new CodexSession(home, { start: codex.start, answerMs: 80, allow: async leave => {
    asked.push(leave);
    await new Promise(r => setTimeout(r, 100)); // longer than a silence may last
    return leave.title !== '¿Ejecutar?';
  } });
  expect((await session.ask('mándalo')).text).toBe('re: mándalo');
  expect(codex.got[2].params.sandbox).toBeUndefined();
  expect(codex.got[2].params.developerInstructions).not.toContain('only read');
  expect(asked.map(a => a.title)).toEqual(['¿Usar Gmail?', '¿Ejecutar?', '¿Cambiar archivos?']);
  expect(asked[0]!.detail).toMatch(/^Allow Gmail to send an email\?\nTo: ana@x\.com\nbody: x+… \(900 caracteres en total\)$/);
  expect(asked[1]!.detail).toBe('npm test\n/a');
  expect(asked[2]!.detail).toBe('/a/b.ts');
  const said = Object.fromEntries(codex.got.filter(m => !m.method).map(m => [m.id, m.result]));
  expect(said).toMatchObject({ 90: { action: 'accept' }, 91: { decision: 'decline' }, 92: { decision: 'accept' }, 93: { action: 'decline' } });
  // A conversation that could only read does not go on in one that can do things.
  session.stop();
  const looking = fake(answers);
  await new CodexSession(home, { start: looking.start }).ask('hola');
  expect(looking.methods()).not.toContain('thread/resume');
});

it('withdraws what it asked when they cancel', async () => {
  const codex = fake(say => say('item/commandExecution/requestApproval', { command: 'ls' }, 90));
  let withdrawn = false;
  const stop = new AbortController();
  const asked = new CodexSession(home, { start: codex.start, allow: (_, signal) => new Promise(resolve => {
    signal.addEventListener('abort', () => { withdrawn = true; resolve(false); });
    stop.abort();
  }) }).ask('hazlo', {}, { signal: stop.signal });
  await expect(asked).rejects.toThrow('cancelled');
  expect(withdrawn).toBe(true);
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

it('hears something else while it works', async () => {
  let end = () => {};
  const codex = fake((say, text) => { end = () => answers(say, text); });
  const session = new CodexSession(home, { start: codex.start });
  expect(await session.tell('nada')).toBe(false);
  const asked = session.ask('uno');
  await vi.waitFor(async () => expect(await session.tell('y en azul')).toBe(true));
  expect(codex.got.at(-1)).toMatchObject({ method: 'turn/steer', params: { threadId: 't1', expectedTurnId: 'turn1', input: [{ type: 'text', text: 'y en azul' }] } });
  end();
  expect((await asked).text).toBe('re: uno');
  session.stop();
});
