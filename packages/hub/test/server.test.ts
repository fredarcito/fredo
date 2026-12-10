import type { RobotCommand } from '@fredo/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isAllowedOrigin, startHub, type Hub } from '../src/server.ts';

let hub: Hub;
const sockets: WebSocket[] = [];

beforeEach(async () => {
  hub = await startHub({ port: 0 });
});
afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  await hub.close();
});

const post = (path: string, body: unknown, init: RequestInit = {}) =>
  fetch(`${hub.url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...init,
  });

/** A robot over a real WebSocket that records what it receives. */
async function connectRobot() {
  const ws = new WebSocket(`${hub.url.replace('http', 'ws')}/ws`);
  sockets.push(ws);
  const received: RobotCommand[] = [];
  const waiters: Array<() => void> = [];
  ws.addEventListener('message', e => {
    received.push(JSON.parse(String(e.data)));
    waiters.splice(0).forEach(w => w());
  });
  await new Promise(r => ws.addEventListener('open', r, { once: true }));
  ws.send(JSON.stringify({ type: 'hello', protocol: 1, robot: { kind: 'virtual', name: 'test' } }));
  await until(() => hub.dispatcher.robotCount > 0);
  let cursor = 0;
  /** The next command received, in order. */
  const next = async () => {
    while (received.length <= cursor) await new Promise<void>(r => waiters.push(r));
    return received[cursor++]!;
  };
  return { ws, received, next, answer: (id: string, approved: boolean) => ws.send(JSON.stringify({ type: 'answer', id, approved })) };
}

async function until(cond: () => boolean) {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise(r => setTimeout(r, 5));
  expect(cond()).toBe(true);
}

describe('hub HTTP + WebSocket', () => {
  it('reports health', async () => {
    const res = await fetch(`${hub.url}/health`);
    expect(await res.json()).toEqual({ ok: true, protocol: 1, robots: 0 });
  });

  it('answers 503 without robots, 415 without JSON and 400 on invalid bodies', async () => {
    expect((await post('/show', { title: 'x' })).status).toBe(503);
    expect((await post('/ask', { title: 'x' })).status).toBe(503);
    const plain = await fetch(`${hub.url}/show`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' });
    expect(plain.status).toBe(415);
    await connectRobot();
    const bad = await post('/ring', { value: 2 });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: 'invalid' });
  });

  it('delivers a show to the robot and lists it', async () => {
    const robot = await connectRobot();
    const res = await post('/show', { title: 'Build listo' });
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ status: 'shown' });
    expect(await robot.next()).toMatchObject({ type: 'show', title: 'Build listo', duration: 8000 });
    const { robots } = (await (await fetch(`${hub.url}/robots`)).json()) as { robots: unknown[] };
    expect(robots).toEqual([expect.objectContaining({ kind: 'virtual', name: 'test' })]);
  });

  it('blocks POST /ask until the robot answers', async () => {
    const robot = await connectRobot();
    const pending = post('/ask', { title: '¿Aprobar?', detail: 'npm run deploy' });
    const cmd = await robot.next();
    expect(cmd).toMatchObject({ type: 'ask', title: '¿Aprobar?', timeoutMs: 120_000 });
    robot.answer(cmd.id, true);
    const res = await pending;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: cmd.id, approved: true });
  });

  it('returns approved: null on timeout', async () => {
    const robot = await connectRobot();
    const res = await post('/ask', { title: 'x', timeoutMs: 50 });
    expect(await res.json()).toMatchObject({ approved: null, reason: 'timeout' });
    expect(robot.received.map(c => c.type)).toEqual(['ask', 'cancel']);
  });

  it('cancels by id, and withdraws the ask when the caller hangs up', async () => {
    const robot = await connectRobot();
    const pending = post('/ask', { id: 'mine', title: 'x' });
    await robot.next();
    expect(await (await post('/cancel', { id: 'mine' })).json()).toEqual({ id: 'mine', cancelled: true });
    expect(await (await pending).json()).toMatchObject({ approved: null, reason: 'cancelled' });
    expect((await post('/cancel', { id: 'mine' })).status).toBe(404);

    const controller = new AbortController();
    const hungUp = post('/ask', { id: 'gone', title: 'y' }, { signal: controller.signal }).catch(() => null);
    expect(await robot.next()).toEqual({ type: 'cancel', id: 'mine' });
    expect(await robot.next()).toMatchObject({ type: 'ask', id: 'gone' });
    controller.abort();
    await hungUp;
    await until(() => hub.dispatcher.pendingAsk === null);
    expect(await robot.next()).toEqual({ type: 'cancel', id: 'gone' });
  });

  it('rejects a duplicate ask id with 409', async () => {
    const robot = await connectRobot();
    void post('/ask', { id: 'dup', title: 'x' }).catch(() => null);
    await robot.next();
    expect((await post('/ask', { id: 'dup', title: 'x' })).status).toBe(409);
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
