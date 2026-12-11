import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileModuleStore } from '../src/modules.ts';
import { startHub, type Hub } from '../src/server.ts';
import { connectFakeRobot, waitFor, type FakeRobot } from '../src/testing.ts';

const view = {
  root: 'm',
  elements: { m: { type: 'center', children: ['t', 'n'] }, t: { type: 'title', props: { text: 'Bitcoin' } }, n: { type: 'number', props: { value: 97000, prefix: '$' } } },
};

let dir: string;
let hub: Hub;
const robots: FakeRobot[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fredo-modules-'));
  hub = await startHub({ port: 0, modules: new FileModuleStore(dir) });
});
afterEach(async () => {
  await Promise.all(robots.splice(0).map(r => r.close()));
  await hub.close();
  await rm(dir, { recursive: true, force: true });
});

const post = (path: string, body: unknown) =>
  fetch(`${hub.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const connect = async () => {
  const r = await connectFakeRobot(hub);
  robots.push(r);
  return r;
};

describe('views (experimental)', () => {
  it('shows a valid view on the robot', async () => {
    const robot = await connect();
    const res = await post('/view', { view, source: 'agent' });
    expect(res.status).toBe(202);
    expect(await robot.next()).toMatchObject({ type: 'view', source: 'agent', view: { root: 'm' } });
  });

  it('rejects an invalid view with the catalog issues', async () => {
    await connect();
    const res = await post('/view', { view: { root: 'm', elements: { m: { type: 'chart' } } } });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { issues: { path: string[]; message: string }[] };
    expect(body.issues[0]).toMatchObject({ path: ['view', 'elements', 'm', 'type'], message: expect.stringMatching(/Unknown type/) });
  });

  it('shows a view at once even with a question waiting in the mailbox', async () => {
    const robot = await connect();
    const pending = post('/ask', { id: 'q', title: '¿Ok?' });
    await robot.waitInbox(items => items.length === 1);
    expect((await (await post('/view', { view })).json())).toMatchObject({ status: 'shown' });
    expect(await robot.next()).toMatchObject({ type: 'view' });
    robot.answer('q', true);
    await pending;
  });
});

describe('modules (experimental)', () => {
  it('saves, lists and deletes modules as JSON files, without a robot', async () => {
    const saved = await post('/modules', { name: 'Precio de Bitcoin', icon: 'bitcoin', view });
    expect(saved.status).toBe(201);
    const module = (await saved.json()) as { id: string; createdAt: string };
    expect(module).toMatchObject({ id: 'precio-de-bitcoin', name: 'Precio de Bitcoin', icon: 'bitcoin' });
    expect(await readdir(dir)).toEqual(['precio-de-bitcoin.json']);
    expect(JSON.parse(await readFile(join(dir, 'precio-de-bitcoin.json'), 'utf8'))).toMatchObject({ view });

    const list = await (await fetch(`${hub.url}/modules`)).json();
    expect(list).toEqual({ modules: [module] });

    const del = await fetch(`${hub.url}/modules/precio-de-bitcoin`, { method: 'DELETE' });
    expect(await del.json()).toEqual({ id: 'precio-de-bitcoin', deleted: true });
    expect(await readdir(dir)).toEqual([]);
    expect((await fetch(`${hub.url}/modules/precio-de-bitcoin`, { method: 'DELETE' })).status).toBe(404);
  });

  it('replaces a module saved with the same id and keeps its creation date', async () => {
    const first = (await (await post('/modules', { id: 'btc', name: 'BTC', view })).json()) as { createdAt: string };
    await new Promise(r => setTimeout(r, 5));
    const second = (await (await post('/modules', { id: 'btc', name: 'Bitcoin', monogram: 'B', view })).json()) as { createdAt: string; updatedAt: string; name: string };
    expect(second).toMatchObject({ name: 'Bitcoin', createdAt: first.createdAt });
    expect(second.updatedAt > second.createdAt).toBe(true);
    expect(((await (await fetch(`${hub.url}/modules`)).json()) as { modules: unknown[] }).modules).toHaveLength(1);
  });

  it('rejects invalid modules', async () => {
    expect((await post('/modules', { name: 'x', view: { root: 'a', elements: {} } })).status).toBe(400);
    expect((await post('/modules', { name: 'x', icon: 'nope', view })).status).toBe(400);
    expect((await fetch(`${hub.url}/modules/..%2Fetc`, { method: 'DELETE' })).status).toBe(404);
  });

  it('sends the list to robots on connect and on every change', async () => {
    await post('/modules', { name: 'Uno', view });
    const robot = await connect();
    expect(robot.modules[0]!.map(m => m.id)).toEqual(['uno']);
    await post('/modules', { name: 'Dos', view });
    await waitFor(() => robot.modules.length === 2);
    expect(robot.modules[1]!.map(m => m.id)).toEqual(['uno', 'dos']);
    await fetch(`${hub.url}/modules/uno`, { method: 'DELETE' });
    await waitFor(() => robot.modules.length === 3);
    expect(robot.modules[2]!.map(m => m.id)).toEqual(['dos']);
    expect(robot.received).toEqual([]);
  });

  it('skips module files that no longer validate', async () => {
    await post('/modules', { name: 'Bien', view });
    await writeFile(join(dir, 'roto.json'), '{"id":"roto"}');
    const list = (await (await fetch(`${hub.url}/modules`)).json()) as { modules: { id: string }[] };
    expect(list.modules.map(m => m.id)).toEqual(['bien']);
  });
});
