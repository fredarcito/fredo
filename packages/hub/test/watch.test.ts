import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { sipAddress, type Outcome } from '../src/call.ts';
import { startHub, type Hub } from '../src/server.ts';
import { connectFakeRobot, waitFor, type FakeRobot } from '../src/testing.ts';

const MIN = 60_000;
let hub: Hub;
let robot: FakeRobot;
afterEach(async () => {
  await robot.close();
  await hub.close();
});
const post = (path: string, body: unknown, key?: string) => fetch(`${hub.url}${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) }, body: JSON.stringify(body),
});
async function start(call: (to: string, text: string, signal: AbortSignal) => Promise<Outcome>, on = true) {
  const fake = vi.fn(call);
  const file = join(mkdtempSync(join(tmpdir(), 'fredo-watch-')), 'call.json');
  hub = await startHub({ port: 0, appKey: 'k', watch: { file, call: fake, available: () => true } });
  robot = await connectFakeRobot(hub);
  if (on) expect((await post('/call/settings', { on: true, to: 'ana' }, 'k')).status).toBe(200);
  return { fake, file };
}
const ask = async (id: string) => {
  const done = post('/ask', { id, title: '¿Sigo?', detail: 'rm secreto', source: 'claude-code:1' });
  await robot.waitInbox(items => items.some(i => i.id === id));
  hub.watch.tick(0);
  return done;
};

it('calls once for a question nobody answers, and says only who waits', async () => {
  const { fake } = await start(async () => 'answered');
  const done = ask('q');
  await robot.waitInbox(items => items.length === 1);
  await new Promise(r => setTimeout(r, 20));
  hub.watch.tick(9 * MIN);
  expect(fake).not.toHaveBeenCalled();
  hub.watch.tick(MIN);
  expect(fake).toHaveBeenCalledWith('sip:ana@sip.linphone.org', 'Hola, soy Fredo. Claude te está esperando en la computadora.', expect.anything(), undefined);
  await new Promise(r => setTimeout(r, 20));
  hub.watch.tick(60 * MIN);
  expect(fake).toHaveBeenCalledOnce();
  hub.inbox.cancel('q');
  await done;
});

it('does not call when it is off, or when the person answered', async () => {
  const { fake } = await start(async () => 'answered', false);
  const done = ask('q');
  await robot.waitInbox(items => items.length === 1);
  await new Promise(r => setTimeout(r, 20));
  hub.watch.tick(20 * MIN);
  hub.inbox.answer('q', true);
  await done;
  await post('/call/settings', { on: true, to: 'ana' }, 'k');
  hub.watch.tick(20 * MIN);
  expect(fake).not.toHaveBeenCalled();
});

it('stops ringing when the person answers on Fredo', async () => {
  let hungUp = false;
  const { fake } = await start((_to, _text, signal) => new Promise(resolve => signal.addEventListener('abort', () => { hungUp = true; resolve('rang'); })));
  const done = ask('q');
  await robot.waitInbox(items => items.length === 1);
  await new Promise(r => setTimeout(r, 20));
  hub.watch.tick(10 * MIN);
  expect(fake).toHaveBeenCalledOnce();
  hub.inbox.answer('q', true);
  hub.watch.tick(5000);
  expect(hungUp).toBe(true);
  await done;
});

it('tries again, up to three times, when the phone was not reached', async () => {
  const { fake } = await start(async () => 'unreached');
  const done = ask('q');
  await robot.waitInbox(items => items.length === 1);
  await new Promise(r => setTimeout(r, 20));
  for (let i = 0; i < 6; i++) {
    hub.watch.tick(i ? MIN : 10 * MIN);
    await new Promise(r => setTimeout(r, 10));
  }
  expect(fake).toHaveBeenCalledTimes(3);
  hub.inbox.cancel('q');
  await done;
});

it('puts up a card for a command that does not end, then calls; its end takes the card away', async () => {
  const { fake } = await start(async () => 'answered');
  await post('/busy', { source: 'claude-code:1', id: 'c1', on: true });
  hub.watch.tick(4 * MIN);
  expect(hub.inbox.list()).toEqual([]);
  hub.watch.tick(MIN);
  expect(hub.inbox.list()).toMatchObject([{ kind: 'show', title: 'Un comando no termina', source: 'claude-code:1' }]);
  hub.watch.tick(10 * MIN);
  expect(fake).toHaveBeenCalledOnce();
  await post('/busy', { source: 'claude-code:1', id: 'c1', on: false });
  expect(hub.inbox.list()).toEqual([]);
});

it('does not call once the card was read, nor for a command that ended first or with its turn', async () => {
  const { fake } = await start(async () => 'answered');
  await post('/busy', { source: 's', id: 'late', on: false });
  await post('/busy', { source: 's', id: 'late', on: true });
  await post('/busy', { source: 's', id: 'turn', on: true });
  await post('/busy', { source: 's', on: false });
  hub.watch.tick(5 * MIN);
  expect(hub.inbox.list()).toEqual([]);
  await post('/busy', { source: 's', id: 'c', on: true });
  hub.watch.tick(5 * MIN);
  hub.inbox.dismiss(hub.inbox.list()[0]!.id);
  hub.watch.tick(30 * MIN);
  expect(fake).not.toHaveBeenCalled();
});

it('keeps who to call for the person only', async () => {
  const { fake, file } = await start(async () => 'answered');
  expect((await post('/call/settings', { on: true, to: 'eve' })).status).toBe(403);
  expect((await post('/call/now', {})).status).toBe(403);
  expect((await fetch(`${hub.url}/call/settings`)).status).toBe(403);
  expect((await post('/call/settings', { on: true, to: '--null-audio' }, 'k')).status).toBe(400);
  expect((await post('/call/now', {}, 'k')).status).toBe(202);
  expect(fake).toHaveBeenCalledOnce();
  await robot.close();
  await hub.close();
  hub = await startHub({ port: 0, appKey: 'k', watch: { file, available: () => true } });
  robot = await connectFakeRobot(hub);
  const kept = await fetch(`${hub.url}/call/settings`, { headers: { authorization: 'Bearer k' } });
  expect(await kept.json()).toEqual({ on: true, to: 'ana', minutes: 10, available: true });
});

it('waits as long as the person chose', async () => {
  const { fake } = await start(async () => 'answered');
  expect((await post('/call/settings', { on: true, to: 'ana', minutes: 0 }, 'k')).status).toBe(400);
  expect((await post('/call/settings', { on: true, to: 'ana', minutes: 30 }, 'k')).status).toBe(200);
  const done = ask('q');
  await robot.waitInbox(items => items.length === 1);
  await new Promise(r => setTimeout(r, 20));
  hub.watch.tick(29 * MIN);
  expect(fake).not.toHaveBeenCalled();
  hub.watch.tick(MIN);
  expect(fake).toHaveBeenCalledOnce();
  hub.inbox.cancel('q');
  await done;
});

it('reads a Linphone user or address, and nothing else', async () => {
  await start(async () => 'answered', false);
  await waitFor(() => true);
  expect(sipAddress(' ana ')).toBe('sip:ana@sip.linphone.org');
  expect(sipAddress('sip:ana@example.org')).toBe('sip:ana@example.org');
  for (const bad of ['', '--log-file=x', 'ana bob', 'ana;x', 'a@b@c', 'ana@-x']) expect(sipAddress(bad)).toBeNull();
});

it('rings their phone when they ask, also with the waiting calls off, and tells if it did not get there', async () => {
  let end!: (outcome: Outcome) => void;
  const { fake } = await start(() => new Promise(resolve => { end = resolve; }), false);
  const lost = vi.fn();
  expect(hub.watch.ring('Hola', lost)).toBe('unset');
  await post('/call/settings', { on: false, to: 'ana' }, 'k');
  expect(hub.watch.ring('Hola', lost)).toBe('calling');
  expect(hub.watch.ring('Hola', lost)).toBe('busy');
  expect(fake).toHaveBeenCalledOnce();
  expect(fake.mock.calls[0]!.slice(0, 2)).toEqual(['sip:ana@sip.linphone.org', 'Hola']);
  end('rang');
  await new Promise(r => setTimeout(r, 10));
  expect(lost).not.toHaveBeenCalled();
  expect(hub.watch.ring('Hola', lost)).toBe('calling');
  end('unreached');
  await waitFor(() => lost.mock.calls.length === 1);
});
