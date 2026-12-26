import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { REPLY_KEY, assistant, claudeArgs } from '../src/assistant.ts';
import { Hermes } from '../src/programs.ts';
import { startHub } from '../src/server.ts';
import { connectFakeRobot, waitFor } from '../src/testing.ts';
import { type Along, ClaudeSession, IDLE_MS, onlyReads } from '../src/warm.ts';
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
  expect((await readFile(join(home, 'asked'), 'utf8')).trim().split('\n')).toEqual(['own medium', 'gpt-6-sol']);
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
it('keeps a Hermes conversation for each model, with only the web', async () => {
  let clock = 0, gone = false;
  const calls: {args: string[]; input: string}[] = [];
  const hermes = new Hermes(async (_agent, args, _cwd, input) => {
    calls.push({args: args.slice(args.indexOf('tool') + 1), input: input!});
    if (gone && args.includes('--resume')) throw Error('No session found');
    return `Session: x\n${JSON.stringify({type:'text', text:'ho'})}\n${JSON.stringify({type:'result', exit_code:0, text:'hola', session_id:'h' + calls.length})}`;
  }, () => clock);
  expect(await hermes.ask('uno', 'openrouter:meta/llama:free')).toEqual({text:'hola', session:'h1'});
  expect(calls[0]!.args).toEqual(['--toolsets','web','--provider','openrouter','--model','meta/llama:free']);
  expect(calls[0]!.input).toMatch(/ONLY one JSON object[^]*Question: uno$/);
  await hermes.ask('dos', 'openrouter:meta/llama:free');
  expect(calls[1]!.args).toEqual(['--resume','h1']);
  expect(calls[1]!.input).not.toContain('catalog');
  await hermes.ask('tres');
  expect(calls[2]!.args).toEqual(['--toolsets','web']);
  gone = true;
  await hermes.ask('cuatro');
  expect(calls.slice(3).map(c => c.args)).toEqual([['--resume','h3'], ['--toolsets','web']]);
  clock += IDLE_MS;
  await hermes.ask('mañana');
  expect(calls.at(-1)!.args).toEqual(['--toolsets','web']);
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

it('renders a scrollable collection, localizes controls per turn and preserves source details', async () => {
  const rows = Array.from({length:7}, (_, i) => ({title:'project', trailing:'#'+i, detail:'Fix original '+i}));
  const ask = vi.fn()
    .mockResolvedValueOnce({text:JSON.stringify({lang:'es', reply:'Tenés siete resultados', title:'PRs abiertos', rows, text:'Siete resultados'})})
    .mockResolvedValueOnce({text:JSON.stringify({lang:'en', title:'Open PRs', rows, text:'Seven results'})});
  const app = assistant(home, only('claude'), ask);
  for (const [prompt,button,back] of [['Mis PRs','Responder','Tocá para volver'], ['My PRs','Reply','Tap to return']]) {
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

it('answers besides while a task is under way, and cancels it if they ask', async () => {
  const asked: { text: string; along: Along; done: (text: string) => void }[] = [];
  const app = assistant(home, only('claude'), (_, text, along = {}) => new Promise((resolve, reject) => {
    asked.push({ text, along, done: t => resolve({ text: t }) });
    along.signal?.addEventListener('abort', () => reject(Error('cancelled')));
  }));
  const shown = (card: unknown) => JSON.stringify(card);
  const task = app.answer('cambiá los botones');
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  asked[0]!.along.note!('Run the\n tests');
  const other = app.answer('¿qué estás haciendo?');
  await vi.waitFor(() => expect(asked).toHaveLength(2));
  for (const part of ['"cambiá los botones"', '- Run the tests', 'only read']) expect(asked[1]!.text).toContain(part);
  expect(shown(await app.answer('¿y?'))).toContain('Todavía te estoy contestando');
  asked[1]!.done('{"lang":"es","text":"Pruebo los botones."}');
  expect(shown(await other)).toContain('Pruebo los botones.');
  expect(asked[0]!.along.signal!.aborted).toBe(false);
  const stop = app.answer('cancelá eso');
  await vi.waitFor(() => expect(asked).toHaveLength(3));
  asked[2]!.done('{"lang":"es","text":"Listo","stop":true}');
  expect((await stop).say?.text).toContain('Frené');
  expect(shown(await task)).toContain('Tarea cancelada');
  // Nothing under way: the usual conversation again.
  void app.answer('hola');
  await vi.waitFor(() => expect(asked).toHaveLength(4));
  expect(asked[3]!.text).not.toContain('Meanwhile');
  asked[3]!.done('hola');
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
