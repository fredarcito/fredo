import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { assistant } from '../src/assistant.ts';
import { startHub } from '../src/server.ts';
import { waitFor } from '../src/testing.ts';
import { paced, sentences, together, Voice } from '../src/voice.ts';

const WebSocket = createRequire(createRequire(import.meta.url).resolve('@hono/node-ws'))('ws');
let dir: string, web: Server, url: string, asked: string[];
const content: Record<string, string> = { a: 'first', 'b/c': 'second' };
const files = Object.entries(content).map(([path, text]) => [path, text.length, createHash('sha256').update(text).digest('hex')] as const);
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fredo-voice-'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  asked = [];
  web = createServer((req, res) => {
    asked.push(req.url!);
    const text = content[req.url!.slice(1)];
    res.writeHead(text ? 200 : 404).end(text);
  });
  await new Promise<void>(r => web.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(web.address() as AddressInfo).port}/`;
  // Stands in for the Mac app's program: one packet for each two bytes.
  await writeFile(join(dir, 'fredo-pack'), `#!${process.execPath}
let n = 0; process.stdin.on('data', d => { n += d.length; }).on('end', () => process.stdout.write(Buffer.from([1, 0, 7, 2, 0, n > 9 ? 1 : 0, 9])));`);
  await chmod(join(dir, 'fredo-pack'), 0o755);
});
afterEach(async () => {
  vi.restoreAllMocks();
  web.close();
  await rm(dir, { recursive: true, force: true });
});
/** Stands in for Python: two bytes of sound for each letter. */
const runtime = async (at: string) => {
  await mkdir(join(at, 'venv/bin'), { recursive: true });
  await writeFile(join(at, 'venv/bin/python'), `#!${process.execPath}
const { createInterface } = require('node:readline');
createInterface({ input: process.stdin }).on('line', line => {
  const { text, voice } = JSON.parse(line), size = Buffer.alloc(4);
  size.writeUInt32LE(text === 'Falla.' ? 0 : 2 * text.length);
  process.stdout.write(size);
  process.stdout.write(Buffer.alloc(size.readUInt32LE(), voice));
});`);
  await chmod(join(at, 'venv/bin/python'), 0o755);
};
const voice = (more = {}) => new Voice({ dir: join(dir, 'voices'), program: dir, files, url, supported: true, runtime, file: join(dir, 'voice.json'), ...more });

it('says an answer as a person would', () => {
  expect(sentences({ lang: 'es', text: '## Listo\n- Cambié `ui.cpp` y [el sitio](https://x.y/z).\n```js\ncode()\n```\n| a | b |\n**Ya está en** https://x.y ' }))
    .toEqual(['Listo', 'Cambié u i punto cpp y el sitio. Ya está en']);
  const long = sentences({ lang: 'es', text: 'Una frase bastante normal para llenar el lugar. '.repeat(80) });
  expect(long.join(' ').length).toBeLessThan(2750);
  expect(long.at(-1)).toBe('Es muy largo: te lo leo hasta aquí.');
  expect(sentences({ lang: 'fr', text: 'x '.repeat(3000) }).join('').length).toBeLessThanOrEqual(2600);
  expect(sentences({ lang: 'es', text: '```\nonly code\n```' })).toEqual([]);
});

it('gets the voices once, and goes on with what is missing', async () => {
  const v = voice();
  expect(v.look()).toMatchObject({ state: 'missing', on: false, voice: 'rodrigo' });
  const getting = v.download();
  expect(v.look().state).toBe('downloading');
  await getting;
  expect(v.look()).toMatchObject({ state: 'ready', failed: null });
  expect(await readFile(join(dir, 'voices/model/b/c'), 'utf8')).toBe('second');
  await rm(join(dir, 'voices/model/b/c'));
  await v.download();
  expect(asked).toEqual(['/a', '/b/c', '/b/c']);
});

it('refuses a file it does not know, and says that it failed', async () => {
  const v = voice({ files: [['a', 5, 'f'.repeat(64)]] });
  await v.download();
  expect(v.look()).toMatchObject({ state: 'missing', failed: 'download' });
  expect(voice({ program: join(dir, 'nothing') }).look().state).toBe('unavailable');
});

it('speaks, stops when silenced, and survives a sentence that fails', async () => {
  const v = voice();
  await v.download();
  const heard: number[][] = [];
  await v.speak({ text: 'Hola.', lang: 'es' }, p => heard.push([...p]), new AbortController().signal);
  expect(heard).toEqual([[7], [1, 9]]);
  const quiet = new AbortController();
  quiet.abort();
  await v.speak({ text: 'Hola.', lang: 'es' }, p => heard.push([...p]), quiet.signal);
  expect(heard).toHaveLength(2);
  await expect(v.speak({ text: 'Falla.', lang: 'es' }, () => {}, new AbortController().signal)).rejects.toThrow('no sound');
  await v.speak({ text: 'Otra vez.', lang: 'es' }, p => heard.push([...p]), new AbortController().signal);
  expect(heard).toHaveLength(4);
  v.close();
});

it('answers aloud only the board that was talked to, and only if the person wants', async () => {
  const options = { dir: join(dir, 'voices'), program: dir, files, url, supported: true, runtime };
  const hub = await startHub({
    port: 0, appKey: 'k', voice: options,
    assistant: changed => assistant(dir, async a => (a === 'claude' ? 'ready' : 'missing'), async () => ({ text: 'Hola.' }), changed, async () => ({ models: [] })),
    listen: () => ({ hear() {}, text: async () => 'hola', cancel() {} }),
  });
  const headers = { authorization: 'Bearer k', 'content-type': 'application/json' };
  const post = (path: string, body: unknown = {}, h: Record<string, string> = headers) => fetch(`${hub.url}/voice/${path}`, { method: 'POST', headers: h, body: JSON.stringify(body) });
  expect((await post('settings', { on: true }, { 'content-type': 'application/json' })).status).toBe(403);
  expect((await post('settings', { voice: 'F1' })).status).toBe(400);
  expect((await post('download')).status).toBe(202);
  await vi.waitFor(async () => expect(await (await fetch(`${hub.url}/voice/settings`, { headers })).json()).toMatchObject({ state: 'ready' }));
  const ws = new WebSocket(`${hub.url.replace('http', 'ws')}/ws`, { headers });
  const got: string[] = [];
  ws.on('message', (data: Buffer, binary: boolean) => {
    const m = binary ? undefined : JSON.parse(String(data)) as { type: string; state?: string };
    if (!m) got.push(`sound ${data.length}`);
    else if (m.type === 'view' || m.type === 'voice') got.push(m.state ?? m.type);
  });
  await new Promise(resolve => ws.once('open', resolve));
  ws.send(JSON.stringify({ type: 'hello', protocol: 1, robot: { kind: 'device' } }));
  const talk = () => { ws.send(new Uint8Array(20)); ws.send(JSON.stringify({ type: 'talk', state: 'end' })); };
  talk();
  await waitFor(() => got.length > 0);
  await new Promise(r => setTimeout(r, 50));
  expect(got.splice(0)).toEqual(['view']);
  await post('settings', { on: true, voice: 'ximena' });
  talk();
  await waitFor(() => got.includes('end'));
  expect(got).toEqual(['view', 'start', 'sound 1', 'sound 2', 'end']);
  // To compare how he sounds, on the board and not in the settings.
  got.length = 0;
  expect((await post('try', { tone: 'loud' })).status).toBe(400);
  expect((await post('try', { tone: 'light' }, { 'content-type': 'application/json' })).status).toBe(403);
  expect((await post('try', { tone: 'light' })).status).toBe(202);
  await waitFor(() => got.includes('end'));
  expect(got[0]).toBe('start');
  expect(await (await fetch(`${hub.url}/voice/settings`, { headers })).json()).toMatchObject({ tone: 'today' });
  await post('settings', { tone: 'light' });
  expect(await (await fetch(`${hub.url}/voice/settings`, { headers })).json()).toMatchObject({ tone: 'light', voice: 'ximena' });
  ws.close();
  await vi.waitFor(async () => expect((await post('try', { tone: 'light' })).status).toBe(409));
  await hub.close();
});

it('starts a sentence over what is left of the one before', () => {
  const sound = (...n: number[]) => Buffer.from(Int16Array.from(n).buffer);
  expect(together(sound(1, 2), sound(10, 20, 30))).toEqual(sound(11, 22, 30));
  expect(together(sound(30000, 5), sound(30000))).toEqual(sound(32767, 5));
  expect(together(sound(), sound(7))).toEqual(sound(7));
});

it('sends his voice a little at a time, in order, and nothing more once silenced', async () => {
  const sent: number[] = [], quiet = new AbortController();
  const out = paced(([n]) => { sent.push(n!); }, quiet.signal, 4, 20);
  for (let i = 0; i < 10; i++) out.push(new Uint8Array([i]));
  await new Promise(resolve => setTimeout(resolve, 5));
  expect(sent.length).toBeLessThanOrEqual(4);
  await out.done();
  expect(sent).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  await out.done();
  for (let i = 0; i < 10; i++) out.push(new Uint8Array([i]));
  quiet.abort();
  await out.done();
  expect(sent).toHaveLength(10);
});
