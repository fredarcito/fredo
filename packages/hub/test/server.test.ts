import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isAllowedOrigin, startHub, type Hub } from '../src/server.ts';
import { connectFakeRobot, waitFor, type FakeRobot } from '../src/testing.ts';

let hub: Hub;
const robots: FakeRobot[] = [];

beforeEach(async () => {
  hub = await startHub({ port: 0 });
});
afterEach(async () => {
  await Promise.all(robots.splice(0).map(r => r.close()));
  await hub.close();
});

const post = (path: string, body: unknown, init: RequestInit = {}) =>
  fetch(`${hub.url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...init,
  });

const connectRobot = async () => {
  const robot = await connectFakeRobot(hub);
  robots.push(robot);
  return robot;
};

const until = (cond: () => boolean) => waitFor(cond);

describe('hub HTTP + WebSocket', () => {
  it('serves the robot and its WASM from the local hub origin only under /robot/', async () => {
    const robotDir = await mkdtemp(join(tmpdir(), 'fredo-assets-'));
    const local = await startHub({ port: 0, robotDir });
    try {
      await writeFile(join(robotDir, 'index.html'), '<canvas></canvas>');
      await writeFile(join(robotDir, 'fredo.wasm'), Buffer.from([0, 97, 115, 109]));
      const index = await fetch(local.url + '/robot');
      expect(index.url).toBe(local.url + '/robot/');
      expect(await index.text()).toBe('<canvas></canvas>');
      expect(isAllowedOrigin(new URL(index.url).origin)).toBe(true);
      const binary = await fetch(local.url + '/robot/fredo.wasm');
      expect(binary.headers.get('content-type')).toContain('application/wasm');
      expect(await binary.bytes()).toEqual(Uint8Array.of(0, 97, 115, 109));
      expect((await fetch(local.url + '/fredo.wasm')).status).toBe(404);
      expect((await fetch(local.url + '/robot/missing')).status).toBe(404);
    } finally {
      await local.close();
      await rm(robotDir, { recursive: true, force: true });
    }
  });

  it('reports health', async () => {
    const res = await fetch(`${hub.url}/health`);
    expect(await res.json()).toEqual({ ok: true, protocol: 1, robots: 0 });
  });

  it('answers 503 without robots, 415 without JSON and 400 on invalid bodies', async () => {
    expect((await post('/ring', { value: 0.5 })).status).toBe(503);
    expect((await post('/ask', { title: 'x' })).status).toBe(503);
    const plain = await fetch(`${hub.url}/show`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' });
    expect(plain.status).toBe(415);
    await connectRobot();
    const bad = await post('/ring', { value: 2 });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: 'invalid' });
  });

  it('shows a ring on the robot and lists the robot', async () => {
    const robot = await connectRobot();
    const res = await post('/ring', { value: 0.4 });
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ status: 'shown' });
    expect(await robot.next()).toMatchObject({ type: 'ring', value: 0.4 });
    const { robots } = (await (await fetch(`${hub.url}/robots`)).json()) as { robots: unknown[] };
    expect(robots).toEqual([expect.objectContaining({ kind: 'virtual', name: 'test' })]);
  });
});

describe('mailbox', () => {
  it('keeps a card with no robot, sends the mailbox on connect, and drops the card once read', async () => {
    const res = await post('/show', { title: 'Build listo', source: 'ci' });
    expect(res.status).toBe(202);
    const { id } = (await res.json()) as { id: string };
    expect(id).toMatch(/^show-/);
    const robot = await connectRobot();
    expect(robot.inbox).toEqual([expect.objectContaining({ id, kind: 'show', title: 'Build listo', source: 'ci', priority: false })]);
    expect(robot.received).toEqual([]); // a card never takes the screen by itself
    robot.dismiss(id);
    await robot.waitInbox(items => items.length === 0);
    expect(await (await fetch(`${hub.url}/inbox`)).json()).toEqual({ items: [] });
  });

  it('puts a question in the mailbox and blocks POST /ask until it is answered', async () => {
    const robot = await connectRobot();
    const pending = post('/ask', { title: '¿Aprobar?', detail: 'npm run deploy' });
    const [item] = await robot.waitInbox(items => items.length === 1);
    expect(item).toMatchObject({ kind: 'ask', title: '¿Aprobar?', detail: 'npm run deploy' });
    robot.answer(item!.id, true);
    const res = await pending;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: item!.id, approved: true });
    await robot.waitInbox(items => items.length === 0);
  });

  it('keeps the answer flowing past a long wait (heartbeat)', async () => {
    const robot = await connectRobot();
    const res = await post('/ask', { title: 'x' });
    // Headers come at once, before any answer.
    expect(res.status).toBe(200);
    const [item] = await robot.waitInbox(items => items.length === 1);
    robot.answer(item!.id, false);
    expect(JSON.parse(await res.text())).toEqual({ id: item!.id, approved: false });
  });

  it('returns approved: null on a timeout the caller set', async () => {
    const robot = await connectRobot();
    const res = await post('/ask', { title: 'x', timeoutMs: 50 });
    expect(await res.json()).toMatchObject({ approved: null, reason: 'timeout' });
    await robot.waitInbox(items => items.length === 0);
  });

  it('cancels by id, and withdraws the question when the caller hangs up', async () => {
    const robot = await connectRobot();
    const pending = post('/ask', { id: 'mine', title: 'x' });
    await robot.waitInbox(items => items.length === 1);
    expect(await (await post('/cancel', { id: 'mine' })).json()).toEqual({ id: 'mine', cancelled: true });
    expect(await (await pending).json()).toMatchObject({ approved: null, reason: 'cancelled' });
    expect((await post('/cancel', { id: 'mine' })).status).toBe(404);

    const controller = new AbortController();
    const hungUp = post('/ask', { id: 'gone', title: 'y' }, { signal: controller.signal }).catch(() => null);
    await robot.waitInbox(items => items.some(i => i.id === 'gone'));
    controller.abort();
    await hungUp;
    await robot.waitInbox(items => items.length === 0);
  });

  it('rejects a duplicate question id with 409', async () => {
    const robot = await connectRobot();
    void post('/ask', { id: 'dup', title: 'x' }).catch(() => null);
    await robot.waitInbox(items => items.length === 1);
    expect((await post('/ask', { id: 'dup', title: 'x' })).status).toBe(409);
  });

  it('marks a source "always first" from the robot', async () => {
    const robot = await connectRobot();
    await post('/show', { title: 'Build listo', source: 'ci' });
    await post('/show', { title: 'Deploy falló', source: 'deploy-bot' });
    await robot.waitInbox(items => items.length === 2);
    expect(robot.inbox.map(i => i.title)).toEqual(['Deploy falló', 'Build listo']);
    robot.priority('ci', true);
    const items = await robot.waitInbox(list => list[0]?.priority === true);
    expect(items.map(i => i.title)).toEqual(['Build listo', 'Deploy falló']);
  });
});

describe('shutdown', () => {
  it('closes robot sockets so close() resolves, and the robot sees the hub go away', async () => {
    const other = await startHub({ port: 0 });
    const ws = new WebSocket(`${other.url.replace('http', 'ws')}/ws`);
    await new Promise(r => ws.addEventListener('open', r, { once: true }));
    ws.send(JSON.stringify({ type: 'hello', protocol: 1, robot: { kind: 'virtual' } }));
    await until(() => other.dispatcher.robotCount === 1);
    const closed = new Promise<number>(r => ws.addEventListener('close', e => r(e.code), { once: true }));
    await other.close();
    expect(await closed).toBe(1001);
  });
});

describe('isAllowedOrigin', () => {
  it('allows local pages and non-browser clients only', () => {
    expect(isAllowedOrigin(undefined)).toBe(true);
    expect(isAllowedOrigin('http://localhost:5174')).toBe(true);
    expect(isAllowedOrigin('http://127.0.0.1:5174')).toBe(true);
    expect(isAllowedOrigin('https://evil.example')).toBe(false);
    expect(isAllowedOrigin('null')).toBe(false);
  });
});

describe('status (experimental)', () => {
  it('accepts a status with no robot, sends the combined one on connect and on changes, and clears alerts when seen', async () => {
    expect(await (await post('/status', { source: 'claude-code', state: 'thinking' })).json()).toEqual({ state: 'thinking' });
    const robot = await connectRobot();
    await until(() => robot.statuses.length > 0);
    expect(robot.statuses).toEqual(['thinking']);
    await post('/status', { source: 'mail', state: 'alert' });
    await until(() => robot.statuses.length > 1);
    robot.seen();
    await until(() => robot.statuses.length > 2);
    await post('/status', { source: 'claude-code', state: 'answering' });
    await until(() => robot.statuses.length > 3);
    expect(robot.statuses).toEqual(['thinking', 'alert', 'thinking', 'answering']);
    expect(robot.received).toEqual([]); // not a screen message
    expect(await (await fetch(`${hub.url}/status`)).json()).toEqual({ state: 'idle' });
  });

  it('rejects an unknown state', async () => {
    expect((await post('/status', { state: 'sleeping' })).status).toBe(400);
  });
});
