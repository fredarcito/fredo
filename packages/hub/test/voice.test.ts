import { createHash } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { assistant } from '../src/assistant.ts';
import { startHub } from '../src/server.ts';
import { waitFor } from '../src/testing.ts';
import { sentences, Voice } from '../src/voice.ts';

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
    const text = content[req.url!.slice(1).replace('-', '/')];
    res.writeHead(text ? 200 : 404).end(text);
  });
  await new Promise<void>(r => web.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(web.address() as AddressInfo).port}/`;
  // Stand in for the programs of the Mac app: two bytes of sound for each letter, one packet for each two bytes.
  await writeFile(join(dir, 'main.mjs'), `import { createInterface } from 'node:readline';
for await (const line of createInterface({ input: process.stdin })) {
  const { text, voice } = JSON.parse(line), size = Buffer.alloc(4);
  size.writeUInt32LE(text === 'Falla.' ? 0 : 2 * text.length);
  process.stdout.write(size);
  process.stdout.write(Buffer.alloc(size.readUInt32LE(), voice));
}`);
  await writeFile(join(dir, 'fredo-pack'), `#!${process.execPath}
let n = 0; process.stdin.on('data', d => { n += d.length; }).on('end', () => process.stdout.write(Buffer.from([1, 0, 7, 2, 0, n > 9 ? 1 : 0, 9])));`);
  await chmod(join(dir, 'fredo-pack'), 0o755);
});
afterEach(async () => {
  vi.restoreAllMocks();
  web.close();
  await rm(dir, { recursive: true, force: true });
});
const voice = (more = {}) => new Voice({ dir: join(dir, 'voices'), program: dir, files, url, file: join(dir, 'voice.json'), ...more });

it('says an answer as a person would', () => {
  expect(sentences({ lang: 'es', text: '## Listo\n- Cambié `ui.cpp` y [el sitio](https://x.y/z).\n```js\ncode()\n```\n| a | b |\n**Ya está en** https://x.y ' }))
    .toEqual(['Listo', 'Cambié ui.cpp y el sitio. Ya está en']);
  const long = sentences({ lang: 'es', text: 'Una frase bastante normal para llenar el lugar. '.repeat(30) });
  expect(long.join(' ').length).toBeLessThan(560);
  expect(long.at(-1)).toBe('Te dejé el resto en la pantalla.');
  expect(sentences({ lang: 'fr', text: 'x '.repeat(600) }).join('').length).toBeLessThanOrEqual(500);
  expect(sentences({ lang: 'es', text: '```\nonly code\n```' })).toEqual([]);
});

it('gets the voices once, and goes on with what is missing', async () => {
  const v = voice();
  expect(v.look()).toMatchObject({ state: 'missing', on: false, total: 11 });
  const getting = v.download();
  expect(v.look().state).toBe('downloading');
  await getting;
  expect(v.look()).toMatchObject({ state: 'ready', failed: false });
  expect(await readFile(join(dir, 'voices/b/c'), 'utf8')).toBe('second');
  await rm(join(dir, 'voices/b/c'));
  await v.download();
  expect(asked).toEqual(['/a', '/b-c', '/b-c']);
});

it('refuses a file it does not know, and says that it failed', async () => {
  const v = voice({ files: [['a', 5, 'f'.repeat(64)]] });
  await v.download();
  expect(v.look()).toMatchObject({ state: 'missing', failed: true });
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
  const options = { dir: join(dir, 'voices'), program: dir, files, url };
  const hub = await startHub({
    port: 0, appKey: 'k', voice: options,
    assistant: changed => assistant(dir, async a => (a === 'claude' ? 'ready' : 'missing'), async () => ({ text: 'Hola.' }), changed, async () => ({ models: [] })),
    listen: () => ({ hear() {}, text: async () => 'hola', cancel() {} }),
  });
  const headers = { authorization: 'Bearer k', 'content-type': 'application/json' };
  const post = (path: string, body: unknown = {}, h: Record<string, string> = headers) => fetch(`${hub.url}/voice/${path}`, { method: 'POST', headers: h, body: JSON.stringify(body) });
  expect((await post('settings', { on: true }, { 'content-type': 'application/json' })).status).toBe(403);
  expect((await post('settings', { voice: 'Z9' })).status).toBe(400);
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
  await post('settings', { on: true, voice: 'M2' });
  talk();
  await waitFor(() => got.includes('end'));
  expect(got).toEqual(['view', 'start', 'sound 1', 'sound 2', 'end']);
  ws.close();
  await hub.close();
});
