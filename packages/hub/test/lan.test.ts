import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { connect as tcpConnect } from 'node:net';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assistant } from '../src/assistant.ts';
import { announcement } from '../src/lan.ts';
import { startHub, type Hub } from '../src/server.ts';
import { waitFor } from '../src/testing.ts';

// The board's end: ws comes with @hono/node-ws.
const WebSocket = createRequire(createRequire(import.meta.url).resolve('@hono/node-ws'))('ws');
const CODE = 'abcdefgh23';
let hub: Hub;
let dir: string;
let file: string;
const start = () => startHub({ port: 0, lan: { file, port: 0, announce: false, pairTimeoutMs: 400 } });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fredo-lan-'));
  file = join(dir, 'robots.json');
  hub = await start();
});
afterEach(async () => {
  await hub.close();
  await rm(dir, { recursive: true, force: true });
});

const pair = (code: string) => fetch(`${hub.url}/pair`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }),
});
function dial(identity: string, key: Buffer, path = '/ws') {
  const messages: Array<Record<string, unknown>> = [];
  const ws = new WebSocket(`wss://127.0.0.1:${hub.lan!.port}${path}`, {
    ciphers: 'ECDHE-PSK-CHACHA20-POLY1305', maxVersion: 'TLSv1.2',
    pskCallback: () => ({ psk: key, identity }), checkServerIdentity: () => undefined,
  });
  ws.on('message', (data: Buffer) => messages.push(JSON.parse(String(data))));
  const opened = new Promise<boolean>(resolve => {
    ws.once('open', () => resolve(true));
    ws.once('error', () => resolve(false));
  });
  return { ws, messages, opened };
}
async function pairBoard(id = 'fredo-1') {
  const answer = pair('ABCDE-fgh23');
  await waitFor(() => hub.lan!.port !== undefined);
  const first = dial(`pair:${id}`, Buffer.from(CODE));
  expect(await first.opened).toBe(true);
  await waitFor(() => first.messages.length > 0);
  first.ws.close();
  const key = Buffer.from(String(first.messages[0]!.key), 'hex');
  const board = dial(id, key);
  expect(await board.opened).toBe(true);
  board.ws.send(JSON.stringify({ type: 'hello', protocol: 1, robot: { kind: 'device', name: 'Fredo' } }));
  expect((await answer).status).toBe(200);
  await waitFor(() => hub.dispatcher.robotCount === 1);
  return { key, board };
}

describe('paired boards on the local network', () => {
  it('opens no port until someone pairs, and closes it when nobody came', async () => {
    expect(hub.lan!.port).toBeUndefined();
    expect((await pair('short')).status).toBe(400);
    expect(hub.lan!.port).toBeUndefined();
    expect((await pair(CODE)).status).toBe(408);
    expect(hub.lan!.port).toBeUndefined();
  });

  it('pairs with the code, and the board gets questions and answers them', async () => {
    const { board } = await pairBoard();
    const asked = fetch(`${hub.url}/ask`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'q', title: '¿Sigo?' }),
    });
    await waitFor(() => board.messages.some(m => m.type === 'inbox' && (m.items as unknown[]).length === 1));
    board.ws.send(JSON.stringify({ type: 'answer', id: 'q', approved: true }));
    expect(await (await asked).json()).toMatchObject({ approved: true });
  });

  it('goes on with what they asked while the board is away, and gives it when it is back', async () => {
    await hub.close();
    const asked: { signal: AbortSignal; answer: (text: string) => void }[] = [];
    hub = await startHub({
      port: 0, lan: { file, port: 0, announce: false, pairTimeoutMs: 400 }, listen: () => ({ hear() {}, text: async () => 'hacelo', cancel() {} }),
      assistant: changed => assistant(dir, async a => (a === 'claude' ? 'ready' : 'missing'),
        (_to, _text, along) => new Promise(resolve => asked.push({ signal: along!.signal!, answer: text => resolve({ text }) })), changed, async () => ({ models: [] })),
    });
    const { key, board } = await pairBoard();
    const talk = (to: typeof board) => { to.ws.send(new Uint8Array(180).fill(7)); to.ws.send(JSON.stringify({ type: 'talk', state: 'end' })); };
    const leave = async (from: typeof board) => { from.ws.close(); await waitFor(() => hub.dispatcher.robotCount === 0); };
    const back = async () => {
      const again = dial('fredo-1', key);
      await again.opened;
      again.ws.send(JSON.stringify({ type: 'hello', protocol: 1, robot: { kind: 'device', name: 'Fredo' } }));
      await waitFor(() => hub.dispatcher.robotCount === 1 && again.messages.some(m => m.type === 'inbox'));
      return again;
    };
    const says = (to: typeof board, text: string) => to.messages.some(m => m.type === 'view' && JSON.stringify(m).includes(text));
    talk(board);
    await waitFor(() => asked.length === 1);
    await leave(board);
    const second = await back();
    await waitFor(() => second.messages.some(m => m.type === 'working'));
    expect(second.messages.find(m => m.type === 'working')).toMatchObject({ on: true, heard: 'hacelo', ms: expect.any(Number) });
    asked[0]!.answer('Primera lista');
    await waitFor(() => says(second, 'Primera lista'));
    // Over while it is away: it waits, and comes once.
    talk(second);
    await waitFor(() => asked.length === 2);
    await leave(second);
    expect(asked[1]!.signal.aborted).toBe(false);
    asked[1]!.answer('Segunda lista');
    await new Promise(r => setTimeout(r, 50));
    const third = await back();
    await waitFor(() => says(third, 'Segunda lista'));
    await leave(third);
    const fourth = await back();
    await new Promise(r => setTimeout(r, 50));
    expect(says(fourth, 'lista')).toBe(false);
    // A tap still cancels.
    talk(fourth);
    await waitFor(() => asked.length === 3);
    fourth.ws.send(JSON.stringify({ type: 'talk', state: 'stop' }));
    await waitFor(() => asked[2]!.signal.aborted);
  });

  it('gives a board the time zone, and a new version only when the person says so', async () => {
    await hub.close();
    const bytes = Buffer.alloc(30_000);
    bytes[0] = 0xe9;
    bytes.writeUInt32LE(0xabcd5432, 32);
    bytes.write('0.2.0', 48);
    bytes.write('fredo', 80);
    writeFileSync(join(dir, 'fredo.bin'), bytes);
    hub = await startHub({ port: 0, appKey: 'k', updates: { image: join(dir, 'fredo.bin') }, lan: { file, port: 0, announce: false, pairTimeoutMs: 400 } });
    const { key, board: old } = await pairBoard();
    await waitFor(() => old.messages.some(m => m.type === 'clock'));
    const look = async () => (await fetch(`${hub.url}/update/settings`, { headers: { authorization: 'Bearer k' } })).json();
    expect(await look()).toMatchObject({ state: 'cable' });
    old.ws.close();
    await waitFor(() => hub.dispatcher.robotCount === 0);
    const board = dial('fredo-1', key);
    await board.opened;
    board.ws.send(JSON.stringify({ type: 'hello', protocol: 1, robot: { kind: 'device', name: 'Fredo', version: '0.1.0', build: 'a'.repeat(16) } }));
    await waitFor(() => board.messages.some(m => m.type === 'inbox' && JSON.stringify(m).includes('versión nueva')));
    expect((await fetch(`${hub.url}/update/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(403);
    board.ws.send(JSON.stringify({ type: 'answer', id: 'fredo-update', approved: true }));
    await waitFor(() => board.messages.some(m => m.type === 'update'));
    board.ws.send(JSON.stringify({ type: 'update', state: 'more', from: 24 * 1024 }));
    await waitFor(() => board.messages.some(m => m.data));
    expect(Buffer.from(String(board.messages.find(m => m.data)!.data), 'base64')).toHaveLength(30_000 - 24 * 1024);
    expect(await look()).toMatchObject({ state: 'going' });
  });

  it('rejects a wrong code, a wrong key, a spent code and plain connections', async () => {
    const waiting = pair(CODE);
    await waitFor(() => hub.lan!.port !== undefined);
    expect(await dial('pair:fredo-9', Buffer.from('zzzzzzzz99')).opened).toBe(false);
    await waiting;
    await pairBoard();
    expect(await dial('fredo-1', Buffer.alloc(32)).opened).toBe(false);
    expect(await dial('fredo-2', Buffer.alloc(32)).opened).toBe(false);
    expect(await dial('pair:fredo-3', Buffer.from(CODE)).opened).toBe(false);
    const plain = await new Promise<string>(resolve => {
      let text = '';
      const socket = tcpConnect(hub.lan!.port!, '127.0.0.1', () => socket.write('GET /inbox HTTP/1.1\r\nhost: x\r\n\r\n'));
      socket.on('data', d => { text += d.toString('latin1'); });
      socket.on('error', () => {});
      socket.on('close', () => resolve(text));
    });
    expect(plain).not.toContain('HTTP/1.1 200');
  });

  it('serves nothing but robots, even to a paired one', async () => {
    const { key } = await pairBoard();
    expect(await dial('fredo-1', key, '/inbox').opened).toBe(false);
  });

  it('remembers the board in a private file and forgets it on request', async () => {
    const { key } = await pairBoard();
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(await readFile(file, 'utf8')).toContain(key.toString('hex'));
    await hub.close();
    hub = await start();
    await waitFor(() => hub.lan!.port !== undefined);
    const again = dial('fredo-1', key);
    expect(await again.opened).toBe(true);
    const closed = new Promise(resolve => again.ws.once('close', resolve));
    await fetch(`${hub.url}/pair`, { method: 'DELETE' });
    await closed;
    expect(hub.lan!.port).toBeUndefined();
    expect(await readFile(file, 'utf8')).not.toContain(key.toString('hex'));
  });

  it('lists paired robots, also when they are off, and forgets only one', async () => {
    const one = await pairBoard('fredo-1');
    one.board.ws.close();
    await waitFor(() => hub.dispatcher.robotCount === 0);
    const two = await pairBoard('fredo-2');
    const list = async () => (await (await fetch(`${hub.url}/pair`)).json() as { robots: object[] }).robots;
    const robots = await list();
    expect(robots).toMatchObject([{ id: 'fredo-1', connected: false }, { id: 'fredo-2', connected: true }]);
    expect(JSON.stringify(robots)).not.toContain(two.key.toString('hex'));

    const forget = (id: string) => fetch(`${hub.url}/pair/${id}`, { method: 'DELETE' });
    expect((await forget('fredo-9')).status).toBe(404);
    expect((await forget('fredo-1')).status).toBe(200);
    expect(await dial('fredo-1', one.key).opened).toBe(false);
    expect(await list()).toMatchObject([{ id: 'fredo-2', connected: true }]);

    const closed = new Promise(resolve => two.board.ws.once('close', resolve));
    await forget('fredo-2');
    await closed;
    expect(hub.lan!.port).toBeUndefined();
  });

  it('announces its address, port and a TXT the board can read', () => {
    const { additionals } = announcement(7778, ['192.168.0.2']);
    const of = (type: string) => additionals.find(r => r.type === type);
    expect(of('SRV')).toMatchObject({ data: { port: 7778, target: of('A')!.name } });
    expect(of('TXT')!.data).not.toHaveLength(0);
    expect(of('A')).toMatchObject({ data: '192.168.0.2' });
  });
});
