import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Inbox } from '../src/inbox.ts';
import { Leaves, MAC_TITLE } from '../src/leave.ts';
import { startHub } from '../src/server.ts';

let dir: string, file: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'fredo-leave-')); file = join(dir, 'mac.json'); });
afterEach(() => rm(dir, { recursive: true, force: true }));

const music = { title: '¿Usar Music?', detail: '', mac: true as const };
const mail = { title: '¿Usar Gmail?', detail: 'To: ana@x.com' };
const still = () => new AbortController().signal;

it('asks once for all that happens on the Mac, also after it starts again', async () => {
  const inbox = new Inbox(() => {}), leaves = new Leaves(inbox, file);
  let asked = 0;
  const first = leaves.allow(music, still(), () => asked++), other = leaves.allow({ ...music, title: '¿Ejecutar?', detail: 'ls' }, still(), () => asked++);
  const [one] = inbox.list();
  expect(one).toMatchObject({ title: MAC_TITLE, label: 'CODEX' });
  expect(one!.detail).toContain('Ahora quiere: usar Music');
  inbox.answer(one!.id, true);
  expect(await Promise.all([first, other])).toEqual([true, true]); // one yes is for both tasks
  expect(inbox.list()).toEqual([]);
  for (let i = 0; i < 50; i++) expect(await leaves.allow(music, still(), () => asked++)).toBe(true);
  const later = new Leaves(inbox, file);
  expect(await later.allow(music, still(), () => asked++)).toBe(true);
  expect(asked).toBe(2);
  expect(inbox.list()).toEqual([]);
});

it('still shows each thing that goes out through a service', async () => {
  const inbox = new Inbox(() => {}), leaves = new Leaves(inbox, file);
  leaves.change(true);
  for (const answer of [true, false]) {
    const asked = leaves.allow(mail, still());
    expect(inbox.list()[0]).toMatchObject(mail);
    inbox.answer(inbox.list()[0]!.id, answer);
    expect(await asked).toBe(answer);
  }
});

it('does nothing after a no, or when the task is over, and does not keep it', async () => {
  const inbox = new Inbox(() => {}), leaves = new Leaves(inbox, file);
  const no = leaves.allow(music, still());
  inbox.answer(inbox.list()[0]!.id, false);
  expect(await no).toBe(false);
  const over = new AbortController(), gone = leaves.allow(music, over.signal);
  over.abort();
  expect(await gone).toBe(false);
  expect(leaves.look()).toEqual({ on: false });
  expect(new Leaves(inbox, file).look()).toEqual({ on: false });
});

it('is taken back in the app, and only there', async () => {
  const hub = await startHub({ port: 0, appKey: 'k', leaveFile: file });
  const call = (headers: Record<string, string>, body?: unknown) => fetch(`${hub.url}/mac/settings`, { headers: { 'content-type': 'application/json', ...headers }, ...(body !== undefined && { method: 'POST', body: JSON.stringify(body) }) });
  const key = { authorization: 'Bearer k' };
  expect((await call({}, { on: true })).status).toBe(403);
  expect((await call({})).status).toBe(403);
  expect((await call(key, { on: 'yes' })).status).toBe(400);
  expect(await (await call(key, { on: true })).json()).toEqual({ on: true });
  expect(await (await call(key, { on: false })).json()).toEqual({ on: false });
  expect(await (await call(key)).json()).toEqual({ on: false });
  await hub.close();
});
