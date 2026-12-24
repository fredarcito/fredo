// The whole way: a board that is away, the relay as Cloudflare runs it, and a hub.
// FREDO_RELAY=wss://... tries a published one instead.
import { mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { connect as tls } from 'node:tls';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { unstable_dev, type Unstable_DevWorker } from 'wrangler';
import { startHub, type Hub } from '../../hub/src/server.ts';
import { roomOf } from '../../hub/src/relay.ts';

const CODE = 'abcdefgh23', CIPHER = 'ECDHE-PSK-CHACHA20-POLY1305';
const headers = { authorization: 'Bearer k', 'content-type': 'application/json' };
let worker: Unstable_DevWorker | undefined, url: string, hub: Hub, dir: string, key: Buffer;

beforeAll(async () => {
  if (process.env.FREDO_RELAY) {
    url = process.env.FREDO_RELAY;
    return;
  }
  worker = await unstable_dev(fileURLToPath(new URL('../src/index.ts', import.meta.url)), {
    config: fileURLToPath(new URL('../wrangler.jsonc', import.meta.url)), logLevel: 'error', persist: false, experimental: { disableExperimentalWarning: true },
  });
  url = `ws://${worker.address}:${worker.port}`;
}, 60_000);
afterAll(() => worker?.stop());
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fredo-relay-'));
  hub = await start();
  const paired = fetch(`${hub.url}/pair`, { method: 'POST', headers, body: JSON.stringify({ code: CODE }) });
  await vi.waitFor(() => expect(hub.lan!.port).toBeDefined());
  const first = talk(connect(hub.lan!.port!, '127.0.0.1'), 'pair:fredo-1', Buffer.from(CODE));
  await vi.waitFor(() => expect(first.got).toHaveLength(1));
  key = Buffer.from(String(first.got[0]!.key), 'hex');
  first.ws.terminate();
  const home = talk(connect(hub.lan!.port!, '127.0.0.1'), 'fredo-1', key);
  await paired;
  home.ws.terminate();
});
afterEach(async () => {
  await hub.close();
  await rm(dir, { recursive: true, force: true });
});

const start = () => startHub({ port: 0, appKey: 'k', lan: { file: join(dir, 'robots.json'), port: 0, announce: false }, relay: { url, file: join(dir, 'relay.json'), retryMs: 50, awake: false } });
const away = async (on?: boolean) => (await fetch(`${hub.url}/away/settings`, on === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify({ on }) })).json();
async function waiting() {
  await away(true);
  await vi.waitFor(async () => expect(await away()).toMatchObject({ on: true, connected: true }), 5000);
}

/** The board's own conversation, over any stream. */
function talk(stream: Duplex, identity: string, psk: Buffer) {
  const got: Record<string, unknown>[] = [];
  const ws = new WebSocket('wss://fredo/ws', {
    createConnection: () => tls({ socket: stream as never, ciphers: CIPHER, maxVersion: 'TLSv1.2', pskCallback: () => ({ psk, identity }), checkServerIdentity: () => undefined } as never),
  } as never);
  ws.on('message', data => got.push(JSON.parse(String(data))));
  ws.on('open', () => { if (!identity.startsWith('pair:')) ws.send(JSON.stringify({ type: 'hello', protocol: 1, robot: { kind: 'device', name: 'Fredo' } })); });
  let over = false;
  ws.on('error', () => { over = true; }).on('close', () => { over = true; });
  return { ws, got, isOver: () => over };
}
/** Out to the relay. `seen`: all that goes through it. */
function visit(room = roomOf(key)) {
  const out = new WebSocket(`${url}/robot/${room}`), seen: Buffer[] = [];
  const open = new Promise<number>(resolve => {
    out.on('open', () => resolve(101)).on('unexpected-response', (_, res) => resolve(res.statusCode!)).on('error', () => {});
  });
  const stream = new Duplex({
    read() {},
    write(data: Buffer, _, done) { seen.push(data); open.then(() => out.send(data, () => done())); },
    destroy(_, done) { out.terminate(); done(null); },
  });
  out.on('message', (data: Buffer) => { seen.push(data); stream.push(data); }).on('close', () => stream.destroy());
  return { stream, open, seen, out };
}

it('lets a board that is away talk to its computer, and nobody in the middle can read it', async () => {
  await waiting();
  const way = visit();
  expect(await way.open).toBe(101);
  const board = talk(way.stream, 'fredo-1', key);
  await vi.waitFor(() => expect(board.got.some(m => m.type === 'relay')).toBe(true), 5000);
  expect(board.got.find(m => m.type === 'relay')).toMatchObject({ url });
  const asked = fetch(`${hub.url}/ask`, { method: 'POST', headers, body: JSON.stringify({ title: 'El secreto' }) });
  const items = () => (board.got.findLast(m => m.type === 'inbox')?.items ?? []) as { id: string }[];
  await vi.waitFor(() => expect(items()).toHaveLength(1));
  board.ws.send(JSON.stringify({ type: 'answer', id: items()[0]!.id, approved: true }));
  expect(await (await asked).json()).toMatchObject({ approved: true });
  const all = Buffer.concat(way.seen).toString('latin1');
  expect(all.length).toBeGreaterThan(1000);
  expect(all).not.toContain('secreto');
  expect(all).not.toContain('inbox');
  board.ws.terminate();
  await vi.waitFor(() => expect(hub.dispatcher.robotCount).toBe(0));
});

it('comes back after losing the network, and the new visit takes the place of the old one', async () => {
  await waiting();
  const old = talk(visit().stream, 'fredo-1', key);
  await vi.waitFor(() => expect(old.got.length).toBeGreaterThan(0), 5000);
  for (let i = 0; i < 3; i++) {
    const board = talk(visit().stream, 'fredo-1', key);
    await vi.waitFor(() => expect(board.got.length).toBeGreaterThan(0), 5000);
  }
  await vi.waitFor(() => expect([old.isOver(), hub.dispatcher.robotCount]).toEqual([true, 1]));
});

it('keeps out who does not have the key, even in the right room', async () => {
  await waiting();
  const thief = talk(visit().stream, 'fredo-1', Buffer.alloc(32, 7));
  await vi.waitFor(() => expect(thief.isOver()).toBe(true), 5000);
  expect(thief.got).toEqual([]);
  expect(await visit('0'.repeat(64)).open).toBe(503);
  expect((await fetch(url.replace('ws', 'http') + '/hub/short')).status).toBe(404);
});

it('is off until the person wants it, and is remembered', async () => {
  expect(await away()).toEqual({ available: true, on: false, connected: false });
  expect(await visit().open).toBe(503);
  expect((await fetch(`${hub.url}/away/settings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"on":true}' })).status).toBe(403);
  await waiting();
  await hub.close();
  expect(await visit().open).toBe(503);
  hub = await start();
  await vi.waitFor(async () => expect(await away()).toMatchObject({ connected: true }), 5000);
  await away(false);
  await vi.waitFor(async () => expect(await visit().open).toBe(503));
});

it('forgets the room with the robot', async () => {
  await waiting();
  await fetch(`${hub.url}/pair`, { method: 'DELETE', headers });
  await vi.waitFor(async () => expect(await visit().open).toBe(503));
});
