import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { FOLLOW_MS, REPLY_KEY, assistant, claudeArgs, effortIn, named, newest } from '../src/assistant.ts';
import { Hermes } from '../src/programs.ts';
import type { Work } from '../src/status.ts';
import { startHub } from '../src/server.ts';
import { connectFakeRobot, waitFor } from '../src/testing.ts';
import { type Along, ClaudeSession, IDLE_MS, OPEN_MS, onlyReads } from '../src/warm.ts';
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
const only = (agent: string) => async (a: string) => (a === agent ? 'ready' as const : 'missing' as const);
const get = {headers:{host:'127.0.0.1:7777'}};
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
  await app.request('/agents', post({selected:'codex'}));
  const result = await assistant(home, ready, ask).request('/question', question);
  expect(await result.text()).toContain('Respuesta de prueba');
  expect(ask).toHaveBeenCalledWith(expect.objectContaining({agent:'codex'}),'¿Qué hora es?', expect.anything());
  await assistant(home, async a => a === 'codex' ? 'login' : 'ready', ask).request('/question', question);
  expect(ask).toHaveBeenCalledTimes(1);
});
it('uses the sole logged-in agent and current weather observations', async () => {
  const ask = vi.fn(async () => ({text:'CLIMA|Cúcuta|CO'}));
  const app = assistant(home, only('claude'), ask);
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({results:[{name:'Cúcuta', latitude:7.89, longitude:-72.5}]}))
    .mockResolvedValueOnce(Response.json({current:{temperature_2m:31.5,relative_humidity_2m:47,weather_code:1,time:'2026-12-15T09:15'}})));
  const result = await app.request('/question', post({question:'clima de Cúcuta'}));
  expect(ask).toHaveBeenCalledWith(expect.objectContaining({agent:'claude'}),'clima de Cúcuta', expect.anything());
  const response = await result.text();
  expect(response).toContain('31.5');
  expect(response).toContain('"sky":"sun"');
  expect(response).toContain('Humedad 47 %');
});
it('rejects browsers, invalid choices and empty prompts', async () => {
  const app = assistant(home, ready);
  expect((await app.request('/agents', {headers:{host:'127.0.0.1',origin:'http://localhost'}})).status).toBe(403);
  const one = {id:'x', name:'X', agent:'claude'};
  for (const wrong of [{}, {selected:'shell'}, {assistants:[]}, {assistants:[one,one]}, {assistants:[{...one, name:' '}]}, {assistants:[{...one, agent:'shell'}]},
    {assistants:[{...one, model:'--dangerously-skip-permissions'}]}, {assistants:[{...one, agent:'hermes', profile:'../x'}]}, {assistants:[one], selected:'y'}])
    expect((await app.request('/agents', post(wrong))).status, JSON.stringify(wrong)).toBe(400);
  expect((await app.request('/models?agent=shell', get)).status).toBe(400);
  expect((await app.request('/question', post({question:' '}))).status).toBe(400);
});
const opus = {id:'a1', name:'Claude Opus', agent:'claude' as const, model:'opus'};
const chat = {id:'a2', name:'ChatGPT', agent:'hermes' as const, model:'openai-codex:gpt-6.2-sol', profile:'work'};
it('starts with what is installed, and remembers a choice from before there was a list', async () => {
  const states = await (await assistant(home, async a => a === 'codex' ? 'login' : a === 'hermes' ? 'missing' : 'ready').request('/agents', get)).json();
  expect(states.assistants).toEqual([{id:'claude', name:'Claude Code', agent:'claude', state:'ready'}, {id:'codex', name:'Codex', agent:'codex', state:'login'}]);
  expect(states.selected).toBe('claude'); // the only one ready
  await writeFile(join(home, 'agent.json'), '"codex"');
  const all = await (await assistant(home, ready).request('/agents', get)).json();
  expect(all.assistants.map((a: {id: string}) => a.id)).toEqual(['claude','codex','hermes']);
  expect(all.selected).toBe('codex');
  await writeFile(join(home, 'agent.json'), '{damaged');
  expect((await (await assistant(home, ready).request('/agents', get)).json()).selected).toBe(null);
});
it('keeps the list the person made, and answers with the name they gave', async () => {
  const ask = vi.fn(async () => ({text:'Hola'}));
  const app = assistant(home, ready, ask);
  expect((await app.request('/agents', post({assistants:[opus, chat], selected:'a2'}))).status).toBe(200);
  const later = assistant(home, ready, ask);
  expect(await later.who()).toMatchObject({assistants:[opus, chat], selected:chat});
  const card = await (await later.request('/question', question)).text();
  expect(ask).toHaveBeenLastCalledWith(chat, '¿Qué hora es?', expect.anything());
  expect(card).toContain('"text":"ChatGPT"');
  // The one that answered is gone from the list: nobody is chosen for them.
  await later.request('/agents', post({assistants:[opus, {...opus, id:'a3', name:'Claude Sonnet', model:'sonnet'}]}));
  expect((await later.who()).selected).toBe(undefined);
  await later.request('/question', question);
  expect(ask).toHaveBeenCalledTimes(1);
});
it('says who did not answer', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const app = assistant(home, ready, async () => { throw Error('no such model'); });
  await app.request('/agents', post({assistants:[opus], selected:'a1'}));
  const card = await (await app.request('/question', question)).text();
  expect(card).toContain('Claude Opus');
  expect(card).toContain('modelo');
  vi.restoreAllMocks();
});
it('tells every robot who can answer and with which model, and lets them choose', async () => {
  let own = 'opus';
  const offered = vi.fn(async (agent: string) => {
    if (agent === 'codex') throw Error('no answer');
    return agent === 'claude' ? {models:[{id:'opus', name:'Opus 5.6'}, {id:'sonnet', name:'Sonnet 5.6'}], current:own} : {models:[], current:'openai-codex:gpt-6.2-sol'};
  });
  const app = (changed?: () => void) => assistant(home, ready, async () => ({text:'Hola'}), changed, offered);
  const hub = await startHub({port:0, appKey:'key', assistant: app});
  const one = await connectFakeRobot(hub, 'one', 'key'), other = await connectFakeRobot(hub, 'other', 'key'), stranger = await connectFakeRobot(hub, 'stranger');
  const claude = {id:'claude', name:'Claude Code', model:'Opus 5.6'}, codex = {id:'codex', name:'Codex'}, hermes = {id:'hermes', name:'Hermes', model:'gpt-6.2-sol'};
  await waitFor(() => [one, other].every(r => r.assistants.at(-1)?.assistants[0]?.model));
  expect(one.assistants.at(-1)).toMatchObject({assistants:[claude, codex, hermes], selected:null});
  one.assistant('nobody');
  stranger.assistant('claude');
  one.assistant('hermes');
  await waitFor(() => other.assistants.at(-1)?.selected === 'hermes' && one.assistants.at(-1)?.selected === 'hermes');
  // Their choice there and here is another; asked again by the app, the robots hear of it.
  own = 'sonnet';
  const list = {assistants:[{id:'claude', name:'Claude Code', agent:'claude'}, {id:'codex', name:'Codex', agent:'codex', model:'gpt-6-sol'}]};
  const local = (path: string, init?: RequestInit) => fetch(`${hub.url}/assistant/${path}`, init);
  await local('agents', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(list)});
  expect(await (await local('models?agent=claude')).json()).toMatchObject({current:'sonnet'});
  await waitFor(() => other.assistants.at(-1)?.assistants[0]?.model === 'Sonnet 5.6');
  expect(other.assistants.at(-1)!.assistants).toMatchObject([{model:'Sonnet 5.6'}, {model:'gpt-6-sol'}]);
  await Promise.all([one.close(), other.close(), stranger.close()]);
  await hub.close();
});
it('tells what Claude does, and drops a question they do not want', async () => {
  const children: ReturnType<typeof fakeChild>[] = [];
  const starts: string[][] = [];
  const start = (args: string[]) => { starts.push(args.slice(claudeArgs.length)); children.push(fakeChild()); return children.at(-1) as never; };
  const one = new ClaudeSession(home, claudeArgs, {answerMs: 1000, start});
  const say = (line: object) => children.at(-1)!.stdout.write(JSON.stringify(line) + '\n');
  const steps: string[] = [], stop = new AbortController();
  const asked = one.ask('hola', undefined, {step: s => steps.push(s), signal: stop.signal});
  await vi.waitFor(() => expect(children).toHaveLength(1));
  await new Promise(r => setTimeout(r, 10));
  say({type:'assistant', message:{content:[{type:'text', text:'x'}, {type:'tool_use', name:'WebSearch'}]}});
  await vi.waitFor(() => expect(steps).toEqual(['Buscando en internet']));
  stop.abort();
  await expect(asked).rejects.toThrow('cancelled');
  const next = one.ask('otra');
  await vi.waitFor(() => expect(children).toHaveLength(2));
  await new Promise(r => setTimeout(r, 10));
  say({type:'result', session_id:'s1', result:'ok'});
  expect((await next).text).toBe('ok');
  one.stop();
});
it('goes on with the same Claude conversation when the model changes', async () => {
  vi.stubEnv('CLAUDE_CONFIG_DIR', home);
  await writeFile(join(home, 'settings.json'), JSON.stringify({model:'fable'}));
  const starts: string[][] = [];
  const fake = (args: string[]) => {
    starts.push(args.slice(claudeArgs.length));
    const child = fakeChild();
    child.stdin.on('data', () => child.stdout.write(JSON.stringify({type:'result', session_id:'s1', result:'ok'}) + '\n'));
    return child as never;
  };
  const one = new ClaudeSession(home, claudeArgs, {answerMs: 1000, start: fake});
  await one.ask('hola');
  await one.ask('¿y?');
  await one.ask('con otro', 'sonnet');
  await one.ask('sigue ese', 'sonnet');
  await vi.waitFor(async () => expect(JSON.parse(await readFile(join(home, 'claude-session.json'), 'utf8')).model).toBe('sonnet'));
  one.stop();
  // A resumed conversation would keep Sonnet: theirs is asked for by name.
  const two = new ClaudeSession(home, claudeArgs, {answerMs: 1000, start: fake});
  await two.ask('con el mío');
  two.stop();
  expect(starts).toEqual([[], ['--model','sonnet','--resume','s1'], ['--model','fable','--resume','s1']]);
  vi.unstubAllEnvs();
});
it('asks Codex with the model and the effort the person set there, or with the one they chose here', async () => {
  const bin = join(home, 'bin');
  await mkdir(bin);
  await writeFile(join(bin, 'codex'), `#!${process.execPath}
const out = o => console.log(JSON.stringify(o));
require('readline').createInterface({input: process.stdin}).on('line', line => {
  const {id, method, params} = JSON.parse(line);
  if (method === 'model/list') return out({id, result:{data:[{model:'gpt-6-sol',displayName:'GPT-6 Sol',isDefault:true},{model:'own',displayName:'Own'}]}});
  if (method === 'config/read') return out({id, result:{config:{model:'own',model_reasoning_effort:'medium'}}});
  if (id) out({id, result:{thread:{id:'t1'}}});
  if (method !== 'turn/start') return;
  require('fs').appendFileSync('${home}/asked', [params.model, params.effort].join(' ') + '\\n');
  out({method:'item/completed', params:{threadId:'t1', item:{type:'agentMessage', text:'hola'}}});
  out({method:'turn/completed', params:{threadId:'t1', turn:{status:'completed'}}});
});
`, {mode:0o755});
  vi.stubEnv('PATH', `${bin}:/usr/bin:/bin`);
  const app = assistant(home, only('codex'));
  expect(await (await app.request('/question', question)).text()).toContain('hola');
  await app.request('/agents', post({assistants:[{id:'x', name:'Sol', agent:'codex', model:'gpt-6-sol'}], selected:'x'}));
  await app.request('/question', question);
  // Only for the one that asks for it: Codex would keep it.
  await app.answer('hola', true, { to: 'x gpt-6-sol', effort: 'max' });
  await app.request('/question', question);
  expect((await readFile(join(home, 'asked'), 'utf8')).trim().split('\n')).toEqual(['own medium', 'gpt-6-sol medium', 'gpt-6-sol max', 'gpt-6-sol medium']);
  vi.unstubAllEnvs();
});
it('goes on with a Hermes conversation after a restart, and tells what it does', async () => {
  const calls: string[][] = [];
  const fake = async (...[, args, , , , , line]: Parameters<NonNullable<ConstructorParameters<typeof Hermes>[0]>>) => {
    calls.push(args);
    line?.(JSON.stringify({type:'tool_use', name:'web_search'}));
    line?.('Session: x');
    return JSON.stringify({type:'result', exit_code:0, text:'hola', session_id:'h1'});
  };
  const steps: string[] = [];
  await new Hermes(fake, Date.now, home).ask('uno', undefined, undefined, {step: doing => steps.push(doing)});
  expect(steps).toEqual(['Buscando en internet']);
  await new Hermes(fake, Date.now, home).ask('dos');
  expect(calls[1]!.slice(-2)).toEqual(['--resume','h1']);
  await new Hermes(fake, () => Date.now() + IDLE_MS, home).ask('mañana');
  expect(calls[2]).not.toContain('--resume');
});
it('keeps a Hermes conversation for each model, with its own tools', async () => {
  let clock = 0, gone = false;
  const calls: {args: string[]; input: string}[] = [];
  const hermes = new Hermes(async (_agent, args, _cwd, input) => {
    calls.push({args: args.slice(args.indexOf('tool') + 1), input: input!});
    if (gone && args.includes('--resume')) throw Error('No session found');
    return `Session: x\n${JSON.stringify({type:'text', text:'ho'})}\n${JSON.stringify({type:'result', exit_code:0, text:'hola', session_id:'h' + calls.length})}`;
  }, () => clock);
  expect(await hermes.ask('uno', 'openrouter:meta/llama:free')).toEqual({text:'hola', session:'h1'});
  expect(calls[0]!.args).toEqual(['--provider','openrouter','--model','meta/llama:free']);
  expect(calls[0]!.input).toMatch(/ONLY one JSON object[^]*Question: uno$/);
  await hermes.ask('dos', 'openrouter:meta/llama:free');
  expect(calls[1]!.args).toEqual(['--resume','h1']);
  expect(calls[1]!.input).not.toContain('catalog');
  await hermes.ask('tres');
  expect(calls[2]!.args).toEqual([]);
  gone = true;
  await hermes.ask('cuatro');
  expect(calls.slice(3).map(c => c.args)).toEqual([['--resume','h3'], []]);
  clock += IDLE_MS;
  await hermes.ask('mañana');
  expect(calls.at(-1)!.args).toEqual([]);
  let web: string[] = [];
  await new Hermes(async (_agent, args) => { web = args; return JSON.stringify({type:'result', exit_code:0, text:'x', session_id:'w'}); }, Date.now, undefined, true).ask('uno');
  expect(web.slice(-2)).toEqual(['--toolsets','web']);
});
it('starts Claude Code as the user\'s own Claude and returns the whole answer', async () => {
  for (const flag of ['--tools','--strict-mcp-config','--setting-sources','--disable-slash-commands','--system-prompt','--no-session-persistence'])
    expect(claudeArgs).not.toContain(flag);
  expect(claudeArgs).toContain('--append-system-prompt');
  const long = 'El último comentario dice que el deploy quedó listo y que falta revisar los permisos. '.repeat(6);
  const app = assistant(home, only('claude'), async () => ({text: long}));
  const body = await (await app.request('/question', question)).json();
  const node = Object.values(body.view.elements as Record<string, {type: string; props: {text?: string; expand?: boolean}}>)
    .find(n => n.type === 'text')!;
  expect(node.props).toEqual({text: long.trim(), expand: true, lines: 8});
});
it('shows Responder on every Claude answer', async () => {
  const app = assistant(home, only('claude'), async () => ({text: '¿Cuál?'}));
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
it('starts a new conversation after a day without questions', async () => {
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
  // ...and after a day of silence (a sleeping Mac included) starts a new one.
  clock += IDLE_MS;
  expect((await two.ask('nueva')).session).toBe('s2');
  expect(starts[2]).toEqual(claudeArgs);
  two.stop();
  // Two sessions on one file only happen here: the first has to be done with it.
  await vi.waitFor(async () => expect(JSON.parse(await readFile(join(home, 'claude-session.json'), 'utf8')).session).toBe('s2'));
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

it('closes Claude Code after two hours, goes on with the conversation the same day, and starts over if they ask', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  try {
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
    const session = new ClaudeSession(home, claudeArgs, {answerMs: 1000, start: fake});
    await session.ask('hola');
    vi.advanceTimersByTime(OPEN_MS);
    expect(killed).toBe(1);
    vi.advanceTimersByTime(10 * 60 * 60_000);
    await session.ask('a la mañana');
    expect(starts[1]).toEqual([...claudeArgs, '--resume', 's1']);
    await session.renew();
    await session.ask('otra cosa');
    expect(starts[2]).toEqual(claudeArgs);
    session.stop();
  } finally { vi.useRealTimers(); }
});

it('starts over only when they say just that', async () => {
  const ask = vi.fn(async () => ({text:'{"lang":"es","text":"ok"}'}));
  const app = assistant(home, only('claude'), ask);
  const said = async (what: string, own = true) => JSON.stringify(await app.answer(what, own));
  for (const what of ['Empecemos de nuevo.', 'bueno, empecemos de cero', 'Nueva charla', "Let's start over", 'começar de novo'])
    expect(await said(what)).toMatch(/Empezamos de nuevo|We start over|Começamos de novo/);
  expect(ask).not.toHaveBeenCalled();
  await said('empecemos de nuevo con el login del repo');
  await said('¿cómo empiezo de nuevo una partida?');
  await said('empecemos de nuevo', false); // another program, not the person
  expect(ask).toHaveBeenCalledTimes(3);
});

it('renders a scrollable collection, localizes controls per turn and preserves source details', async () => {
  const rows = Array.from({length:7}, (_, i) => ({title:'project', trailing:'#'+i, detail:'Fix original '+i}));
  const ask = vi.fn()
    .mockResolvedValueOnce({text:JSON.stringify({lang:'es', reply:'Tenés siete resultados', title:'PRs abiertos', rows, text:'Siete resultados'})})
    .mockResolvedValueOnce({text:JSON.stringify({lang:'en', title:'Open PRs', rows, text:'Seven results'})});
  const app = assistant(home, only('claude'), ask);
  for (const [prompt,button,back] of [['Mis PRs','Responder','Toca para volver'], ['My PRs','Reply','Tap to return']]) {
    const result = await (await app.request('/question', post({question:prompt}))).json();
    const nodes = result.view.elements;
    expect(nodes.results.props.scrollable).toBe(true);
    expect(nodes.results.children).toHaveLength(7);
    expect(nodes.r6.props).toMatchObject({detail:'Fix original 6',backLabel:back});
    expect(nodes.reply.props.items[0].label).toBe(button);
    expect(result.fallback.view.elements.n1.type).toBe('text');
  }
});

it('accepts catalog views for either agent and rejects invalid or reserved nodes', async () => {
  const timer = {root:'t',elements:{t:{type:'timer',props:{seconds:90,field:true}}}};
  const ask = vi.fn()
    .mockResolvedValueOnce({text:JSON.stringify({lang:'en',viewJson:JSON.stringify(timer),text:'90 seconds'})})
    .mockResolvedValueOnce({text:JSON.stringify({lang:'en',view:{root:'x',elements:{x:{type:'oops'}}},text:'Fallback'})})
    .mockResolvedValueOnce({text:JSON.stringify({lang:'en',view:{root:'reply',elements:{reply:timer.elements.t}},text:'Reserved'})})
    .mockResolvedValueOnce({text:'{"rows":['});
  const app = assistant(home, async a => a === 'codex' ? 'ready' : 'missing', ask);
  const next = async () => (await (await app.request('/question', post({question:'Show a timer'}))).json()).view.elements;
  expect((await next()).t.props).toEqual({seconds:90,ofLabel:'of',restartLabel:'Restart'});
  expect((await next()).n1.props.text).toBe('Fallback');
  expect((await next()).n1.props.text).toBe('Reserved');
  expect((await next()).n1.props.text).toBe('Could not display the answer.');
});

it('prefers Claude structured_output over its text summary', async () => {
  const child = fakeChild();
  const answer = {lang:'en',text:'One result',rows:[{title:'Task'}]};
  child.stdin.on('data', () => child.stdout.write(JSON.stringify({
    type:'result', result:'summary', structured_output:answer,
  })+'\n'));
  const session = new ClaudeSession(home, claudeArgs, {answerMs:1000,start:()=>child as never});
  try {
    expect(JSON.parse((await session.ask('Show tasks')).text)).toEqual(answer);
  } finally { session.stop(); }
});

it('renders a compact English component with a real reply label', async () => {
  const app = assistant(home, only('claude'), async () => ({
    text:JSON.stringify({lang:'en',text:'Timer',reply:'Your timer is ready',
      viewJson:JSON.stringify({type:'timer',props:{seconds:1500,running:false}})}),
  }));
  const {view} = await (await app.request('/question',post({question:'Show me a timer'}))).json();
  expect(view.elements.main.props.restartLabel).toBe('Restart');
  expect(view.elements.reply.props.items[0].label).toBe('Reply');
});

/** Every question waits until the test answers it. */
function pending(others?: any, transcript?: any) {
  const asked: { text: string; along: Along; done: (answer: object) => void }[] = [];
  const app = assistant(home, only('claude'), (_, text, along = {}) => new Promise((resolve, reject) => {
    asked.push({ text, along, done: a => resolve({ text: JSON.stringify({ lang: 'es', text: 'Listo.', ...a }) }) });
    along.signal?.addEventListener('abort', () => reject(Error('cancelled')));
  }), undefined, undefined, undefined, undefined, undefined, undefined, undefined, others, transcript);
  const say = async (question: string, along?: Along) => {
    const n = asked.length, card = app.answer(question, true, along).then(c => JSON.stringify(c));
    await vi.waitFor(() => expect(asked.length).toBeGreaterThan(n));
    return { card, one: asked.at(-1)! };
  };
  return { app, asked, say };
}

it('does several things at once, each in its own conversation, and cancels the one they say', async () => {
  const { app, asked, say } = pending();
  const task = await say('cambia los botones');
  task.one.along.note!('Run the\n tests');
  task.one.along.step!('Editando a.ts', 'fredo');
  const how = await say('¿qué estás haciendo?');
  for (const part of ['1. Yours: "cambia los botones", in "fredo"', '- Run the tests']) expect(how.one.text).toContain(part);
  const third = await say('agenda una cita');
  expect(third.one.text).toContain('2. Yours: "¿qué estás haciendo?"');
  how.one.done({ text: 'Pruebo los botones.' });
  expect(await how.card).toContain('Pruebo los botones.');
  third.one.done({});
  await third.card;
  expect(task.one.along.signal!.aborted).toBe(false);
  const stop = await say('cancela eso');
  stop.one.done({ stop: 1 });
  expect(await stop.card).toContain('Frené');
  expect(await task.card).toContain('Tarea cancelada');
  // The usual conversation hears what the others answered, once.
  const next = await say('hola');
  expect(next.one.text).toContain('You: "Pruebo los botones."');
  expect(next.one.text).not.toContain('Working now');
  next.one.done({});
  await next.card;
  for (const q of ['a', 'b', 'c', 'd', 'e']) await say(q);
  expect(JSON.stringify(await app.answer('f', true))).toContain('Ya tengo 5 tareas');
  for (const one of asked) one.done({});
});

it('asks who they name', () => {
  const all = [{ name: 'Claude Code', agent: 'claude' as const }, { name: 'Trabajo', agent: 'codex' as const }, { name: 'Hermes', agent: 'hermes' as const }];
  const who = (question: string) => named(question, all)?.name;
  expect(['Pídele a Códex que revise esto', 'pídele a ChatGPT que revise esto', 'con trabajo, revisa esto', '¿Qué hora es en Lima? Con Codex.'].map(who)).toEqual(Array(4).fill('Trabajo'));
  expect(['Pregúntale a Claude cuánto es', 'Fredo, usa Claude Code para esto', 'Claude, cambia el botón'].map(who)).toEqual(Array(3).fill('Claude Code'));
  expect(who('Usa Hermes y busca vuelos')).toBe('Hermes');
  expect(['Dile a Claude que use azul', '¿Qué está haciendo Codex?', 'reúnete con Hermes mañana', 'usa claudeina'].map(who)).toEqual(Array(4).fill(undefined));
});

it('takes the model they name, and never by a common word', () => {
  const all = [{ name: 'Claude Code', agent: 'claude' as const }, { name: 'Codex', agent: 'codex' as const, model: 'gpt-6.2-sol' }];
  const models = (one: { agent: string }) => one.agent === 'claude' ? [{ id: 'opus', name: 'Opus' }, { id: 'haiku', name: 'Haiku' }, { id: 'opus-4', name: 'Opus 4.8' }] : [{ id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol' }, { id: 'gpt-6-luna', name: 'GPT-6-Luna' }];
  const who = (question: string) => { const one = named(question, all, models); return one && `${one.name} ${one.model}`; };
  expect(['Con Claude Opus, revisa mi proyecto', 'pídele a Claude Opus que revise esto', 'con Opus, revisa esto'].map(who)).toEqual(Array(3).fill('Claude Code opus'));
  expect(['Mira, revistas con Opus mi linear y dime qué tareas tengo pendientes.', '¿Puedes revisar con Claude Opus mi proyecto?'].map(who)).toEqual(Array(2).fill('Claude Code opus'));
  expect(who('Revisa con Codex mi proyecto')).toBe('Codex gpt-6.2-sol');
  expect(['¿Qué pasó con Codex ayer?', '¿Cómo voy con Opus este mes?', 'Anota que el lunes tengo que ver lo del plan con Opus y su precio'].map(who)).toEqual(Array(3).fill(undefined));
  expect(['Con Claude Opus 4.8, revisa esto', 'usa Opus 4.8 y revisa esto'].map(who)).toEqual(Array(2).fill('Claude Code opus-4'));
  expect(['Con Codex Luna, revisa esto', 'usa Codex GPT-6-Luna para esto'].map(who)).toEqual(Array(2).fill('Codex gpt-6-luna'));
  expect(who('con Codex, revisa esto')).toBe('Codex gpt-6.2-sol');
  expect(['con sol, ¿qué me pongo?', 'con luna llena, ¿se ven estrellas?', 'revisa mi proyecto'].map(who)).toEqual(Array(3).fill(undefined));
});

it('lists only the newest of each model, and the one in use', () => {
  const list = (names: string[], now?: string) => newest(names.map(name => ({ id: name, name })), now).map(m => m.name);
  expect(list(['Opus 5.6', 'Haiku 5.5', 'Opus 5.5', 'Haiku 4.5', 'Opus 5', 'Opus 4.8'])).toEqual(['Opus 5.6', 'Haiku 5.5']);
  expect(list(['Opus 5.6', 'Opus 5.5', 'Opus 4.8'], 'Opus 4.8')).toEqual(['Opus 5.6', 'Opus 4.8']);
  expect(list(['GPT-6.3-Astra', 'GPT-6.2-Sol', 'GPT-6.1 Terra', 'GPT-6.1-Sol', 'GPT-6-Astra', 'GPT-6-Luna', 'GPT-5.6-Luna'])).toEqual(['GPT-6.3-Astra', 'GPT-6.2-Sol', 'GPT-6.1 Terra', 'GPT-6-Luna']);
  expect(list(['claude-opus-4-20250514', 'claude-opus-4-5-20251101', 'claude-opus-5', 'claude-opus-5-6'])).toEqual(['claude-opus-5-6']);
});

it('goes on with whom they chose for the last thing, until they name another or a while goes by', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  await writeFile(join(home, 'agent.json'), JSON.stringify({ selected: 'codex' }));
  const asked: string[] = [];
  const app = assistant(home, async () => 'ready', async ({ agent, model }) => { asked.push(`${agent} ${model}`); return { text: JSON.stringify({ lang: 'es', text: 'Listo.' }) }; },
    undefined, async agent => ({ models: agent === 'claude' ? [{ id: 'haiku', name: 'Haiku 5.5' }] : [{ id: 'sol', name: 'Sol' }], current: agent === 'claude' ? 'haiku' : 'sol' }));
  const next = async () => { await app.shown(); await vi.advanceTimersByTimeAsync(0); return (await app.shown()).models.find(m => m.current)?.name; };
  expect(await next()).toBe('Sol');
  await app.answer('revisa mi proyecto', true, { to: 'claude haiku' } as Along);
  expect(await next()).toBe('Haiku 5.5'); // the robot says it while they talk
  expect((await app.shown()).selected).toBe('codex');
  await app.answer('¿y cuáles faltan?', true);
  await app.answer('pídele a Codex que cuente', true);
  await app.answer('hola', true);
  expect(asked.splice(0)).toEqual(['claude haiku', 'claude haiku', 'codex undefined', 'codex undefined']);
  await app.answer('revisa mi proyecto', true, { to: 'claude haiku' } as Along);
  await vi.advanceTimersByTimeAsync(FOLLOW_MS + 1);
  expect(await next()).toBe('Sol');
  await app.answer('hola', true);
  // Choosing who answers, for all, ends it too.
  await app.answer('revisa mi proyecto', true, { to: 'claude haiku' } as Along);
  await app.change({ selected: 'codex' });
  await app.answer('hola', true);
  expect(asked).toEqual(['claude haiku', 'codex undefined', 'claude haiku', 'codex undefined']);
  vi.useRealTimers();
});

it('waits for the task that is changing the same project', async () => {
  const { asked, say } = pending();
  const steps: string[] = [];
  const first = await say('cambia los botones'), second = await say('y el menú', { step: doing => steps.push(doing) });
  second.one.done({ after: 1 });
  await vi.waitFor(() => expect(steps).toEqual(['Espera a que termine otra tarea']));
  expect(asked).toHaveLength(2);
  first.one.done({});
  await vi.waitFor(() => expect(asked).toHaveLength(3));
  expect(asked[2]!.text).toContain('Do now what they asked: "y el menú"');
  asked[2]!.done({ text: 'Menú listo.' });
  expect(await second.card).toContain('Menú listo.');
});

it('talks about the one they opened, and only with that one', async () => {
  const told: string[][] = [];
  const others = { working: () => [{ source: 'codex:b', who: 'Codex', where: 'web', ms: 1000, quiet: 0 }, { source: 'claude-code:a', who: 'Claude Code', ms: 1, quiet: 0 }], tell: (...what: string[]) => { told.push(what); return true; }, over: () => {} };
  const { app, say } = pending(others, async (source: string) => `It: work of ${source}`);
  const talk = await say('usa azul', { about: 'codex:b' });
  expect(talk.one.text).toContain('It: work of codex:b');
  expect(talk.one.text).not.toContain('Claude Code');
  talk.one.done({ tell: [{ to: 1, text: 'Usa azul' }] });
  expect(await talk.card).toContain('Para Codex (web)');
  expect(told).toEqual([['codex:b', 'Codex', 'Usa azul']]);
  const mine = await say('haz algo', { id: 'talk:1:1' });
  expect((await say('¿cómo va?', { about: 'talk:1:1' })).one.text).toContain('1. Yours: "haz algo"');
  expect(JSON.stringify(await app.answer('hola', true, { about: 'codex:gone' }))).toContain('Ya terminó');
  mine.one.done({});
});

it('only looks in the other conversation, and waits for a task that goes on telling what it does', async () => {
  const reads = ['Read', 'WebSearch', 'mcp__claude_ai_Google_Calendar__list_events', 'mcp__claude_ai_Linear__ListIssues', 'mcp__x__linear_search'];
  const changes = ['Bash', 'Edit', 'Write', 'mcp__claude_ai_Gmail__send_message', 'mcp__claude_ai_Linear__CreateIssue', 'mcp__x__get_or_create_drive', 'mcp__x__unlabel_thread', 'mcp__fredo__fredo_ask'];
  expect(reads.filter(tool => !onlyReads(tool))).toEqual([]);
  expect(changes.filter(onlyReads)).toEqual([]);
  const child = fakeChild(), sent: any[] = [];
  child.stdin.on('data', (data: Buffer) => sent.push(...String(data).trim().split('\n').map(line => JSON.parse(line))));
  const say = (line: object) => child.stdout.write(JSON.stringify(line) + '\n');
  const session = new ClaudeSession(home, [], { answerMs: 200, may: onlyReads, start: () => child as never });
  const steps: unknown[] = [], notes: string[] = [];
  const answer = session.ask('hola', undefined, { step: (...s) => steps.push(s), note: n => notes.push(n) });
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  for (const [i, tool] of ['Write', 'Read'].entries()) say({ type: 'control_request', request_id: `r${i}`, request: { subtype: 'can_use_tool', tool_name: tool, input: { a: 1 } } });
  await vi.waitFor(() => expect(sent).toHaveLength(3));
  expect(sent.slice(1).map(m => [m.response.request_id, m.response.response.behavior])).toEqual([['r0', 'deny'], ['r1', 'allow']]);
  for (let i = 0; i < 4; i++) {
    await new Promise(r => setTimeout(r, 100));
    say({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: `cd ${process.cwd()} && KEY=abc npm test`, description: 'Run the tests' } }] } });
  }
  say({ type: 'result', session_id: 's', result: '', origin: { kind: 'task-notification' } });
  say({ type: 'result', session_id: 's', result: 'ok' });
  expect((await answer).text).toBe('ok');
  expect(steps[0]).toEqual(['Corriendo las pruebas', basename(resolve('../..'))]);
  expect(notes[0]).toBe('Run the tests');
  session.stop();
});

it('gives them the time they need to answer what Claude asks', async () => {
  const child = fakeChild(), say = (line: object) => child.stdout.write(JSON.stringify(line) + '\n');
  let waits = true;
  const session = new ClaudeSession(home, [], { answerMs: 40, asks: id => id === 's' && waits, start: () => child as never });
  const answer = session.ask('hola');
  answer.catch(() => {});
  await vi.waitFor(() => { say({ type: 'system', session_id: 's' }); expect(session.running).toBe('s'); });
  await new Promise(r => setTimeout(r, 200));
  say({ type: 'result', session_id: 's', result: 'ok' });
  expect((await answer).text).toBe('ok');
  waits = false;
  await expect(session.ask('otra')).rejects.toThrow('timeout');
});

it('passes on what they say to an agent that is working, and only what they say', async () => {
  const asked: { text: string; done: (answer: object) => void }[] = [], told: string[][] = [];
  let working: Work[] = [{ source: 'claude-code:a', who: 'Claude Code', where: 'fredo', doing: 'Compilando', ms: 180_000, quiet: 0 }, { source: 'codex:b', who: 'Codex', ms: 1000, quiet: 0 }];
  const others = { working: () => working, tell: (source: string, _who: string, text: string) => { told.push([source, text]); return true as const; }, over: () => {} };
  const app = assistant(home, only('claude'), (_, text) => new Promise(resolve => { asked.push({ text, done: a => resolve({ text: JSON.stringify({ lang: 'es', text: 'Se lo dije.', ...a }) }) }); }),
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, others);
  const say = async (question: string, answer: object, spoken = true) => {
    const card = app.answer(question, spoken), n = asked.length;
    await vi.waitFor(() => expect(asked.length).toBeGreaterThan(n));
    asked.at(-1)!.done(answer);
    return JSON.stringify(await card);
  };
  const shown = await say('dile a Claude que use azul', { tell: [{ to: 1, text: 'Usa azul' }] });
  expect(asked[0]!.text).toContain('1. Claude Code, in "fredo": Compilando (3 min)\n2. Codex (1 min)');
  expect(told).toEqual([['claude-code:a', 'Usa azul']]);
  expect(shown).toContain('Para Claude Code (fredo)');
  expect(shown).toContain('«Usa azul»');
  expect(await say('dile al otro', { tell: [{ to: 7, text: 'x' }] })).toContain('No encontré a quién');
  working = [];
  expect(await say('dile', { tell: [{ to: 1, text: 'x' }] })).toContain('No se lo pude decir');
  // Another program that asks by HTTP reaches nobody.
  working = [{ source: 'claude-code:a', who: 'Claude Code', ms: 1, quiet: 0 }];
  await say('dile', { tell: [{ to: 1, text: 'x' }] }, false);
  expect(asked.at(-1)!.text).not.toContain('Working now');
  expect(told).toHaveLength(1);
});

it('hears how much to think, where a task begins or ends', () => {
  const said: Record<string, string | undefined> = {
    'Con Opus, esfuerzo alto, revisa mi proyecto': 'high', 'pídele a Codex con esfuerzo muy alto que revise mi proyecto': 'xhigh',
    'revisa mi proyecto con el máximo esfuerzo': 'max', 'Revisa mi proyecto con esfuerzo máximo.': 'max', 'with low effort, tell me a joke': 'low',
    'com esforço médio, revisa o projeto': 'medium', 'revisa mi proyecto': undefined,
    'escribe para el blog un texto sobre entrenar con esfuerzo alto tres veces por semana': undefined,
  };
  for (const [question, effort] of Object.entries(said)) expect(effortIn(question), question).toBe(effort);
});

it('thinks as much as they say for one task, if that model can', async () => {
  const got: (string | undefined)[] = [], who: (string | undefined)[] = [];
  const app = assistant(home, only('claude'), async (_, __, along) => { got.push(along?.effort); return { text: '{"lang":"es","text":"Listo."}' }; }, undefined,
    async () => ({ models: [{ id: 'opus', name: 'Opus 5.6', effort: 'medium' }, { id: 'old', name: 'Haiku 4.5', efforts: [] }], current: 'opus' }));
  await app.shown();
  const mine = async () => (await app.shown()).models.filter(m => m.id.startsWith('claude '));
  await vi.waitFor(async () => expect(await mine()).toHaveLength(2));
  expect(await mine()).toEqual([{ id: 'claude opus', who: 'Claude Code', name: 'Opus 5.6', effort: 'medium', current: true }, { id: 'claude old', who: 'Claude Code', name: 'Haiku 4.5', efforts: [] }]);
  const ask = (question: string, along = {}) => app.answer(question, true, { ...along, who: (_: string, model?: string) => { who.push(model); } } as Along);
  await ask('revisa mi proyecto', { effort: 'high' });
  await ask('con esfuerzo bajo, revisa mi proyecto');
  await ask('revisa mi proyecto', { to: 'claude old', effort: 'high' });
  await ask('revisa mi proyecto', { to: 'claude opus' });
  expect(got).toEqual(['high', 'low', undefined, undefined]);
  expect(who).toEqual(['Opus 5.6 · alto', 'Opus 5.6 · bajo', 'Haiku 4.5', 'Opus 5.6']);
});
