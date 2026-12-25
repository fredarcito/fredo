import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Scribe } from '../src/scribe.ts';
import { startHub } from '../src/server.ts';

let dir: string, web: Server, url: string, asked: string[];
const content: Record<string, string> = { a: 'first', 'b/c': 'second one' };
const files = Object.entries(content).map(([path, text]) => [path, text.length, createHash('sha256').update(text).digest('hex')] as const);
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fredo-scribe-test-'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  asked = [];
  web = createServer((req, res) => {
    const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0);
    asked.push(`${req.url} ${from}`);
    const text = content[req.url!.slice(1)];
    if (text && from >= text.length) return void res.writeHead(416).end();
    res.writeHead(!text ? 404 : from ? 206 : 200).end(text?.slice(from));
  });
  await new Promise<void>(r => web.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(web.address() as AddressInfo).port}/`;
});
afterEach(async () => {
  vi.restoreAllMocks();
  web.close();
  await rm(dir, { recursive: true, force: true });
});
const put = async (file: string, text: string) => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, text); };
const runtime = (at: string) => put(join(at, 'venv/bin/python'), '');
const own = () => join(dir, 'own');
const scribe = (more = {}) => new Scribe({ dir: own(), files, url, supported: true, runtime, ...more });

it('comes down once, and goes on where it was', async () => {
  await put(join(own(), 'model/b/c.part'), 'second');
  const s = scribe();
  expect(s.look()).toMatchObject({ state: 'missing', failed: null });
  const over = s.download();
  expect(s.look().state).toBe('downloading');
  await over;
  expect(asked).toEqual(['/a 0', '/b/c 6']);
  expect(await readFile(join(own(), 'model/b/c'), 'utf8')).toBe('second one');
  expect(s.look()).toMatchObject({ state: 'ready', shared: false });
  await s.download();
  expect(asked).toHaveLength(2);
  await s.remove();
  expect(s.look().state).toBe('missing');
});

it('takes a file that was whole, and never one that we do not know', async () => {
  await put(join(own(), 'model/a.part'), 'first');
  await put(join(own(), 'model/b/c.part'), 'SECOND');
  const s = scribe();
  await s.download();
  expect(s.look()).toMatchObject({ state: 'missing', failed: 'download' });
  expect(await readFile(join(own(), 'model/a'), 'utf8')).toBe('first');
  await s.download(); // the bad one is gone: from the start
  expect(asked.at(-1)).toBe('/b/c 0');
  expect(s.look()).toMatchObject({ state: 'ready', failed: null });
});

it('is not ready until all of it is', async () => {
  const s = scribe({ runtime: async () => { throw new Error('no python'); } });
  await s.download();
  expect(s.look()).toMatchObject({ state: 'missing', failed: 'download' });
  const stopped = scribe({ runtime: (_: string, signal: AbortSignal) => new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('stop')))) });
  const over = stopped.download();
  await vi.waitFor(() => expect(stopped.look().state).toBe('installing'));
  stopped.stop();
  await over;
  expect(stopped.look()).toMatchObject({ state: 'missing', failed: null });
});

it("uses another program's copy, and never touches it", async () => {
  const shared = join(dir, 'lingora');
  for (const [path, text] of Object.entries(content)) await put(join(shared, 'model', path), text);
  await runtime(shared);
  const s = scribe({ shared });
  expect(s.look()).toMatchObject({ state: 'ready', shared: true });
  await s.download();
  await s.remove();
  expect(asked).toEqual([]);
  expect(s.ready).toBe(true);
  await writeFile(join(shared, '.installing'), ''); // it is changing it
  expect(s.ready).toBe(false);
});

it('answers only to the person', async () => {
  const hub = await startHub({ port: 0, appKey: 'key', scribe: { dir: own(), files, url, supported: true, runtime } });
  try {
    expect((await fetch(`${hub.url}/meetings/settings`)).status).toBe(403);
    const got = await fetch(`${hub.url}/meetings/settings`, { headers: { authorization: 'Bearer key' } });
    expect(await got.json()).toMatchObject({ state: 'missing' });
  } finally {
    await hub.close();
  }
});
