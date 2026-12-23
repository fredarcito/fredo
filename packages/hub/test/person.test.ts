import { afterEach, beforeEach, expect, it } from 'vitest';
import { startHub, type Hub } from '../src/server.ts';
import { connectFakeRobot, waitFor, type FakeRobot } from '../src/testing.ts';

const KEY = 'only-the-app';
let hub: Hub;
let robot: FakeRobot;
beforeEach(async () => {
  hub = await startHub({ port: 0, appKey: KEY });
  robot = await connectFakeRobot(hub);
});
afterEach(async () => {
  await robot.close();
  await hub.close();
});

const post = (path: string, body: unknown, key?: string, to = hub) => fetch(`${to.url}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(key !== undefined && { authorization: `Bearer ${key}` }) },
  body: JSON.stringify(body),
});

it('answers a question with the key, and it leaves the robot', async () => {
  const asked = post('/ask', { id: 'q', title: '¿Sigo?' });
  await robot.waitInbox(items => items.length === 1);
  expect((await post('/answer', { id: 'q', approved: true }, KEY)).status).toBe(200);
  expect(await (await asked).json()).toEqual({ id: 'q', approved: true });
  await robot.waitInbox(items => items.length === 0);
  expect((await post('/answer', { id: 'q', approved: true }, KEY)).status).toBe(404);
});

it('does nothing without the key', async () => {
  const card = await (await post('/show', { title: 'Listo', source: 'ci' })).json() as { id: string };
  const asked = post('/ask', { id: 'q', title: '¿Sigo?' });
  await robot.waitInbox(items => items.length === 2);
  for (const key of [undefined, '', 'wrong']) {
    expect((await post('/answer', { id: 'q', approved: true }, key)).status).toBe(403);
    expect((await post('/dismiss', { id: card.id }, key)).status).toBe(403);
    expect((await post('/priority', { source: 'ci', on: true }, key)).status).toBe(403);
  }
  expect(hub.inbox.list()).toMatchObject([{ id: 'q' }, { id: card.id, priority: false }]);
  hub.inbox.cancel('q');
  expect(await (await asked).json()).toMatchObject({ approved: null });
});

it('lets a local robot without the key show a question, not answer it', async () => {
  const card = await (await post('/show', { title: 'Listo', source: 'ci' })).json() as { id: string };
  const asked = post('/ask', { id: 'q', title: '¿Sigo?' });
  await robot.waitInbox(items => items.length === 2);
  const before = robot.inboxes.length;
  robot.answer('q', true);
  robot.dismiss(card.id);
  robot.priority('ci', true);
  await waitFor(() => robot.inboxes.length === before + 3); // the hub puts them back
  expect(robot.inbox).toMatchObject([{ id: 'q' }, { id: card.id, priority: false }]);

  const trusted = await connectFakeRobot(hub, 'pet', KEY);
  trusted.answer('q', true);
  expect(await (await asked).json()).toEqual({ id: 'q', approved: true });
  await trusted.close();
});

it('asks for one of the options when there are some', async () => {
  const asked = post('/ask', { id: 'o', title: '¿Dónde?', options: ['Acá', 'Allá'] });
  await robot.waitInbox(items => items.length === 1);
  expect((await post('/answer', { id: 'o', approved: true }, KEY)).status).toBe(400);
  expect((await post('/answer', { id: 'o', approved: true, choice: 1 }, KEY)).status).toBe(200);
  expect(await (await asked).json()).toEqual({ id: 'o', approved: true, choice: 'Allá' });
});

it('reads a card and marks a source, but cannot read away a question', async () => {
  const card = await (await post('/show', { title: 'Listo', source: 'ci' })).json() as { id: string };
  expect((await post('/priority', { source: 'ci', on: true }, KEY)).status).toBe(200);
  expect(hub.inbox.list()).toMatchObject([{ priority: true }]);
  const asked = post('/ask', { id: 'q', title: '¿Sigo?' });
  await robot.waitInbox(items => items.length === 2);
  expect((await post('/dismiss', { id: 'q' }, KEY)).status).toBe(404);
  hub.inbox.cancel('q');
  await asked;
  expect((await post('/dismiss', { id: card.id }, KEY)).status).toBe(200);
  expect((await post('/dismiss', { id: card.id }, KEY)).status).toBe(404);
  expect((await post('/dismiss', {}, KEY)).status).toBe(400);
});

it('has no such routes in a hub without a key', async () => {
  const plain = await startHub({ port: 0 });
  try {
    expect((await post('/answer', { id: 'q', approved: true }, '', plain)).status).toBe(404);
  } finally {
    await plain.close();
  }
});
