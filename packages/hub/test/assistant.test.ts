import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPLY_KEY, assistant, claudeArgs } from '../src/assistant.ts';
import { ClaudeSession, IDLE_MS } from '../src/warm.ts';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { readFile, writeFile } from 'node:fs/promises';

let home: string;
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'fredo-test-')); });
afterEach(async () => {
  vi.unstubAllGlobals();
  // A session may still be saving its file when a test ends.
  await rm(home, {recursive:true, force:true, maxRetries:5, retryDelay:20});
});
const post = (data: object) => ({
  method:'POST', headers:{host:'127.0.0.1:7777','content-type':'application/json'}, body:JSON.stringify(data),
});
const ready = async () => 'ready' as const;
const question = post({question:'¿Qué hora es?'});
/** A stand-in for the Claude Code process: its pipes, and an exit when killed. */
function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    kill: () => child.emit('exit', null),
  });
  return child;
}

it('waits for a choice, persists it and never silently sends to the other agent', async () => {
  const ask = vi.fn(async () => ({text:'Respuesta de prueba'}));
  const app = assistant(home, ready, ask);
  await app.request('/question', question);
  expect(ask).not.toHaveBeenCalled();
  await app.request('/agents', post({favorite:'codex'}));
  const result = await assistant(home, ready, ask).request('/question', question);
  expect(await result.text()).toContain('Respuesta de prueba');
  expect(ask).toHaveBeenCalledWith('codex','¿Qué hora es?');
  await assistant(home, async a => a === 'codex' ? 'login' : 'ready', ask).request('/question', question);
  expect(ask).toHaveBeenCalledTimes(1);
});
it('uses the sole logged-in agent and current weather observations', async () => {
  const ask = vi.fn(async () => ({text:'CLIMA|Cúcuta|CO'}));
  const app = assistant(home, async a => a === 'claude' ? 'ready' : 'missing', ask);
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({results:[{name:'Cúcuta', latitude:7.89, longitude:-72.5}]}))
    .mockResolvedValueOnce(Response.json({current:{temperature_2m:31.5,relative_humidity_2m:47,weather_code:1,time:'2026-12-15T09:15'}})));
  const result = await app.request('/question', post({question:'clima de Cúcuta'}));
  expect(ask).toHaveBeenCalledWith('claude','clima de Cúcuta');
  const response = await result.text();
  expect(response).toContain('31.5');
  expect(response).toContain('"sky":"sun"');
  expect(response).toContain('Humedad 47 %');
});
it('rejects browsers, invalid choices and empty prompts', async () => {
  const app = assistant(home, ready);
  expect((await app.request('/agents', {headers:{host:'127.0.0.1',origin:'http://localhost'}})).status).toBe(403);
  expect((await app.request('/agents', post({favorite:'shell'}))).status).toBe(400);
  expect((await app.request('/question', post({question:' '}))).status).toBe(400);
});
it('starts Claude Code as the user\'s own Claude and returns the whole answer', async () => {
  for (const flag of ['--tools','--strict-mcp-config','--setting-sources','--disable-slash-commands','--system-prompt','--no-session-persistence'])
    expect(claudeArgs).not.toContain(flag);
  expect(claudeArgs).toContain('--append-system-prompt');
  const long = 'El último comentario dice que el deploy quedó listo y que falta revisar los permisos. '.repeat(6);
  const app = assistant(home, async a => a === 'claude' ? 'ready' : 'missing', async () => ({text: long}));
  const body = await (await app.request('/question', question)).json();
  const node = Object.values(body.view.elements as Record<string, {type: string; props: {text?: string; expand?: boolean}}>)
    .find(n => n.type === 'text')!;
  expect(node.props).toEqual({text: long.trim(), expand: true, lines: 8});
});
it('shows Responder on every Claude answer', async () => {
  const app = assistant(home, async a => a === 'claude' ? 'ready' : 'missing', async () => ({text: '¿Cuál?'}));
  const first = await (await app.request('/question', question)).json();
  expect(first.view.elements[REPLY_KEY].type).toBe('buttons');
  const second = await (await app.request('/question', post({question:'La segunda', reply:true}))).json();
  expect(second.view.elements[REPLY_KEY].type).toBe('buttons');
});
it('keeps one warm Claude session, saved and resumed after a restart', async () => {
  const starts: string[][] = [];
  const sent: string[] = [];
  const fake = (args: string[]) => {
    starts.push(args);
    const child = fakeChild();
    child.stdin.on('data', (d: Buffer) => {
      const content = JSON.parse(String(d)).message.content as string;
      sent.push(content);
      child.stdout.write(JSON.stringify({type:'system', session_id:'s1'}) + '\n');
      child.stdout.write(JSON.stringify({type:'result', session_id:'s1', result:'re: ' + content}) + '\n');
    });
    return child as never;
  };
  const one = new ClaudeSession(home, claudeArgs, {answerMs: 1000, start: fake});
  expect(await one.ask('hola')).toEqual({text:'re: hola', session:'s1'});
  expect((await one.ask('¿y?')).text).toBe('re: ¿y?');
  expect(starts).toHaveLength(1);
  await vi.waitFor(async () => expect(JSON.parse(await readFile(join(home, 'claude-session.json'), 'utf8')).session).toBe('s1'));
  one.stop();
  const two = new ClaudeSession(home, claudeArgs, {answerMs: 1000, start: fake});
  await two.ask('sigo');
  expect(starts[1]).toEqual([...claudeArgs, '--resume', 's1']);
  expect(sent).toEqual(['hola', '¿y?', 'sigo']);
  two.stop();
});
it('starts a new conversation when the saved one cannot be resumed', async () => {
  await writeFile(join(home, 'claude-session.json'), JSON.stringify({session: 'gone', at: Date.now()}));
  const starts: string[][] = [];
  const fake = (args: string[]) => {
    starts.push(args);
    const child = fakeChild();
    child.stdin.on('data', () => {
      if (args.includes('--resume')) {
        child.stderr.write('No conversation found with session ID: gone');
        child.stdout.write(JSON.stringify({type:'result', is_error:true, session_id:'gone'}) + '\n');
        setImmediate(() => child.emit('exit', 1));
      } else child.stdout.write(JSON.stringify({type:'result', session_id:'new', result:'ok'}) + '\n');
    });
    return child as never;
  };
  const session = new ClaudeSession(home, claudeArgs, {answerMs: 1000, start: fake});
  await expect(session.ask('hola')).rejects.toThrow('No conversation found');
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  await new Promise(r => setImmediate(r));
  expect((await session.ask('hola')).text).toBe('ok');
  expect(starts[1]).toEqual(claudeArgs);
  await vi.waitFor(async () => expect(JSON.parse(await readFile(join(home, 'claude-session.json'), 'utf8')).session).toBe('new'));
  session.stop();
});
it('starts a new conversation after two hours without questions', async () => {
  let clock = 1_000_000;
  let id = 0;
  const starts: string[][] = [];
  const fake = (args: string[]) => {
    starts.push(args);
    const child = fakeChild();
    const session = args.includes('--resume') ? args.at(-1)! : 's' + ++id;
    child.stdin.on('data', () => child.stdout.write(JSON.stringify({type:'result', session_id: session, result:'ok'}) + '\n'));
    return child as never;
  };
  const one = new ClaudeSession(home, claudeArgs, {answerMs: 1000, idleMs: IDLE_MS, start: fake, now: () => clock});
  expect((await one.ask('hola')).session).toBe('s1');
  clock += IDLE_MS - 1;
  expect((await one.ask('sigo')).session).toBe('s1');
  one.stop();
  // A restarted hub resumes it while it is recent...
  await vi.waitFor(async () => expect(JSON.parse(await readFile(join(home, 'claude-session.json'), 'utf8')).at).toBe(clock));
  const two = new ClaudeSession(home, claudeArgs, {answerMs: 1000, idleMs: IDLE_MS, start: fake, now: () => clock});
  expect((await two.ask('otra')).session).toBe('s1');
  expect(starts[1]).toEqual([...claudeArgs, '--resume', 's1']);
  // ...and after two hours of silence (a sleeping Mac included) starts a new one.
  clock += IDLE_MS;
  expect((await two.ask('nueva')).session).toBe('s2');
  expect(starts[2]).toEqual(claudeArgs);
  two.stop();
  clock += IDLE_MS;
  const three = new ClaudeSession(home, claudeArgs, {answerMs: 1000, idleMs: IDLE_MS, start: fake, now: () => clock});
  await three.ask('mañana');
  expect(starts[3]).toEqual(claudeArgs);
  await vi.waitFor(async () => expect(JSON.parse(await readFile(join(home, 'claude-session.json'), 'utf8')).session).toBe('s3'));
  three.stop();
});
it('closes Claude Code after the idle time and does not start it again on its own', async () => {
  const starts: string[][] = [];
  let killed = 0;
  const fake = (args: string[]) => {
    starts.push(args);
    const child = fakeChild();
    const kill = child.kill;
    child.kill = () => { killed++; return kill(); };
    child.stdin.on('data', () => child.stdout.write(JSON.stringify({type:'result', session_id:'s1', result:'ok'}) + '\n'));
    return child as never;
  };
  const session = new ClaudeSession(home, claudeArgs, {answerMs: 1000, idleMs: 30, start: fake});
  expect(starts).toHaveLength(0);
  await session.ask('hola');
  await vi.waitFor(() => expect(killed).toBe(1));
  await new Promise(r => setTimeout(r, 60));
  expect(starts).toHaveLength(1);
  await expect(readFile(join(home, 'claude-session.json'), 'utf8')).rejects.toThrow();
});
