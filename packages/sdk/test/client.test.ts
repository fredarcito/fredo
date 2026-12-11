import { startHub, type Hub } from '@fredo/hub';
import { connectFakeRobot, waitFor, type FakeRobot } from '@fredo/hub/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FredoError, createFredo, type Fredo } from '../src/index.ts';

let hub: Hub;
let fredo: Fredo;
let robot: FakeRobot | undefined;

beforeEach(async () => {
  hub = await startHub({ port: 0 });
  fredo = createFredo({ url: hub.url, source: 'sdk-test' });
});
afterEach(async () => {
  await robot?.close();
  robot = undefined;
  await hub.close();
});

const connect = async () => (robot = await connectFakeRobot(hub));

describe('@fredo/sdk', () => {
  it('reports health', async () => {
    expect(await fredo.health()).toEqual({ ok: true, protocol: 1, robots: 0 });
  });

  it('sends every message with the default source', async () => {
    const r = await connect();
    expect(await fredo.show({ title: 'Build listo' })).toMatchObject({ status: 'inbox' });
    expect((await r.waitInbox(items => items.length === 1))[0]).toMatchObject({ title: 'Build listo', source: 'sdk-test' });
    await fredo.ring({ value: 0.5 });
    await fredo.list({ title: 'Hoy', items: [{ time: '10:00', label: 'Daily' }] });
    await fredo.record({ action: 'start' });
    await fredo.focus({ seconds: 60 });
    await fredo.face({ emotion: 'happy', source: 'own' });
    await fredo.clear();
    const got = [];
    for (let i = 0; i < 6; i++) got.push(await r.next());
    expect(got.map(c => c.type)).toEqual(['ring', 'list', 'record', 'focus', 'face', 'clear']);
    expect(got.map(c => c.source)).toEqual(['sdk-test', 'sdk-test', 'sdk-test', 'sdk-test', 'own', 'sdk-test']);
  });

  it('asks and returns the answer', async () => {
    const r = await connect();
    const pending = fredo.ask({ title: '¿Aprobar?' });
    const [item] = await r.waitInbox(items => items.length === 1);
    r.answer(item!.id, false);
    expect(await pending).toEqual({ id: item!.id, approved: false });
  });

  it('returns approved: null on timeout', async () => {
    await connect();
    expect(await fredo.ask({ title: 'x', timeoutMs: 30 })).toMatchObject({ approved: null, reason: 'timeout' });
  });

  it('withdraws the ask when the signal aborts', async () => {
    const r = await connect();
    const controller = new AbortController();
    const pending = fredo.ask({ title: 'x' }, { signal: controller.signal });
    await r.waitInbox(items => items.length === 1);
    controller.abort();
    await expect(pending).rejects.toThrow();
    await r.waitInbox(items => items.length === 0);
  });

  it('cancels by id', async () => {
    const r = await connect();
    const pending = fredo.ask({ id: 'mine', title: 'x' });
    await r.waitInbox(items => items.length === 1);
    expect(await fredo.cancel('mine')).toEqual({ id: 'mine', cancelled: true });
    expect(await pending).toMatchObject({ approved: null, reason: 'cancelled' });
  });

  it('shows views and saves, lists and deletes modules (experimental)', async () => {
    const r = await connect();
    const view = { root: 't', elements: { t: { type: 'title', props: { text: 'Hola' } } } };
    await fredo.view({ view });
    expect(await r.next()).toMatchObject({ type: 'view', source: 'sdk-test', view });
    const saved = await fredo.saveModule({ name: 'Hola', monogram: 'H', view });
    expect(saved).toMatchObject({ id: 'hola', monogram: 'H' });
    expect((await fredo.modules()).map(m => m.id)).toEqual(['hola']);
    expect(await fredo.deleteModule('hola')).toEqual({ id: 'hola', deleted: true });
    await expect(fredo.deleteModule('hola')).rejects.toMatchObject({ code: 'not_found', status: 404 });
    await expect(fredo.view({ view: { root: 'x', elements: {} } })).rejects.toMatchObject({ code: 'invalid', issues: expect.any(Array) });
  });

  it('throws typed errors', async () => {
    await expect(fredo.ring({ value: 0.5 })).rejects.toMatchObject({ code: 'no_robot', status: 503 });
    await expect(fredo.ask({ title: 'x' })).rejects.toMatchObject({ code: 'no_robot', status: 503 });
    await connect();
    const invalid = await fredo.ring({ value: 2 }).catch(e => e as FredoError);
    expect(invalid).toBeInstanceOf(FredoError);
    expect(invalid).toMatchObject({ code: 'invalid', status: 400 });
    await expect(fredo.cancel('nope')).rejects.toMatchObject({ code: 'not_found' });
    const offline = createFredo({ url: 'http://127.0.0.1:1' });
    await expect(offline.health()).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('sends the status with the default source, even with no robot (experimental)', async () => {
    expect(await fredo.status('thinking')).toEqual({ state: 'thinking' });
    expect(await fredo.status({ state: 'alert', source: 'mail' })).toEqual({ state: 'alert' });
    expect(await fredo.status('idle')).toEqual({ state: 'alert' }); // mail still alerts
    const r = await connect();
    await waitFor(() => r.statuses.length > 0);
    expect(r.statuses).toEqual(['alert']);
  });
});
