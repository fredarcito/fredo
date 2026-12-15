import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPLY_KEY, REPLY_MS, assistant, claudeArgs } from '../src/assistant.ts';

let home: string;
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'fredo-test-')); });
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(home, {recursive:true, force:true});
});
const post = (data: object) => ({
  method:'POST', headers:{host:'127.0.0.1:7777','content-type':'application/json'}, body:JSON.stringify(data),
});
const ready = async () => 'ready' as const;
const question = post({question:'¿Qué hora es?'});

it('waits for a choice, persists it and never silently sends to the other agent', async () => {
  const ask = vi.fn(async () => ({text:'Respuesta de prueba'}));
  const app = assistant(home, ready, ask);
  await app.request('/question', question);
  expect(ask).not.toHaveBeenCalled();
  await app.request('/agents', post({favorite:'codex'}));
  const result = await assistant(home, ready, ask).request('/question', question);
  expect(await result.text()).toContain('Respuesta de prueba');
  expect(ask).toHaveBeenCalledWith('codex','¿Qué hora es?',undefined);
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
  expect(ask).toHaveBeenCalledWith('claude','clima de Cúcuta',undefined);
  expect(await result.text()).toContain('31.5');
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
  expect(node.props).toEqual({text: long.trim(), expand: true, lines: 6});
});
it('continues the last Claude conversation with Responder, only while it is recent', async () => {
  let clock = 0;
  const ask = vi.fn(async (_a: string, _q: string, session?: string) => ({text: session ? 'Listo' : '¿Cuál?', session: 's1'}));
  const app = assistant(home, async a => a === 'claude' ? 'ready' : 'missing', ask, () => clock);
  const first = await (await app.request('/question', question)).json();
  expect(first.view.elements[REPLY_KEY].type).toBe('buttons');
  await app.request('/question', post({question:'La segunda', reply:true}));
  expect(ask).toHaveBeenLastCalledWith('claude','La segunda','s1');
  clock += REPLY_MS;
  const late = await (await app.request('/question', post({question:'Tarde', reply:true}))).text();
  expect(late).toContain('terminó');
  expect(ask).toHaveBeenCalledTimes(2);
});
