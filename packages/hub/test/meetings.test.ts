import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Inbox } from '../src/inbox.ts';
import { Meetings } from '../src/meetings.ts';
import { ogg, seconds } from '../src/ogg.ts';
import { startHub } from '../src/server.ts';
import { waitFor } from '../src/testing.ts';

const name = '1798200000-a1b2c3d4';
/** 100 packets of 120 bytes: 6 seconds. */
const sound = Buffer.concat(Array.from({ length: 100 }, (_, i) => Buffer.concat([Buffer.from([120, 0]), Buffer.alloc(120, i + 1)])));
const offer = { type: 'recording', name, at: 1798200000, bytes: sound.length, battery: '0 81 0\n6 80 0\n' } as const;
const piece = (from: number, to: number) => ({ type: 'piece', name, from, data: sound.subarray(from, to).toString('base64') }) as const;

let dir: string, inbox: Inbox, said: () => Promise<string>, heard: Buffer[];
const open: { close(): unknown }[] = [];
const options = () => ({ dir, transcribe: async (file: string) => { heard.push(await readFile(file)); return said(); } });
const start = () => { const all = new Meetings(inbox, options()); open.push(all); return all; };
const only = async () => join(dir, (await readdir(dir))[0]!);
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fredo-meetings-'));
  inbox = new Inbox(() => {});
  said = async () => 'Hola a todos.';
  heard = [];
});
afterEach(async () => {
  for (const o of open.splice(0)) await o.close();
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

it('puts the pieces together, turns them into text and says so', async () => {
  const all = start();
  expect(all.offer(offer)).toEqual({ type: 'recording', name, have: 0 });
  expect(all.piece(piece(0, 5000))).toEqual({ type: 'recording', name, have: 5000 });
  expect(all.piece(piece(5000, sound.length))).toEqual({ type: 'recording', name, have: sound.length, kept: true });
  await waitFor(() => inbox.list().length === 1);
  expect(heard).toEqual([sound]);
  const folder = await only();
  expect((await readdir(folder)).sort()).toEqual(['audio.ogg', 'battery.txt', 'transcript.txt']);
  expect(await readFile(join(folder, 'transcript.txt'), 'utf8')).toBe('Hola a todos.\n');
  expect((await stat(join(folder, 'transcript.txt'))).mode & 0o777).toBe(0o600);
  // What was said does not go to every robot: only that it is ready.
  expect(JSON.stringify(inbox.list())).toContain('6 s');
  expect(JSON.stringify(inbox.list())).not.toContain('Hola a todos');
  expect(all.offer(offer)).toMatchObject({ kept: true });
});

it('goes on where it was, also after a restart, and takes nothing out of order', () => {
  const first = start();
  expect(first.piece(piece(0, 100))).toBeNull(); // not offered
  first.offer(offer);
  first.piece(piece(0, 3000));
  expect(first.piece(piece(0, 3000))).toMatchObject({ have: 3000 }); // twice
  expect(first.piece(piece(6000, 9000))).toMatchObject({ have: 3000 }); // one is missing
  const again = start();
  expect(again.offer(offer)).toEqual({ type: 'recording', name, have: 3000 });
  expect(again.piece(piece(3000, sound.length))).toMatchObject({ kept: true });
});

it('keeps the sound when there is no text, and tries again', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  said = async () => { throw new Error('no model'); };
  const all = start();
  all.offer(offer);
  expect(all.piece(piece(0, sound.length))).toMatchObject({ kept: true });
  await waitFor(() => heard.length === 1);
  await new Promise(r => setTimeout(r, 20));
  expect((await readdir(await only())).sort()).toEqual(['audio.ogg', 'audio.packets', 'battery.txt']);
  expect(inbox.list()).toEqual([]);
  said = async () => 'Ahora sí.';
  start();
  await waitFor(() => inbox.list().length === 1);
  expect(await readFile(join(await only(), 'transcript.txt'), 'utf8')).toBe('Ahora sí.\n');
});

it('is a sound that players open', () => {
  expect(seconds(sound)).toBe(6);
  expect(seconds(sound.subarray(0, 200))).toBeCloseTo(.06); // the last one was cut
  const file = ogg(sound);
  expect(file.toString('latin1').match(/OggS/g)).toHaveLength(2 + 7);
  expect(file.indexOf('OpusHead')).toBe(28);
});

it('takes them from a robot over its link, never with a path for a name', async () => {
  const hub = await startHub({ port: 0, meetings: options() });
  open.push(hub);
  const received: { type: string }[] = [];
  const robot = new WebSocket(`${hub.url.replace('http', 'ws')}/ws`);
  open.push(robot);
  robot.addEventListener('message', e => received.push(JSON.parse(String(e.data))));
  await new Promise(resolve => robot.addEventListener('open', resolve));
  const send = (message: object) => robot.send(JSON.stringify(message));
  const told = () => received.filter(m => m.type === 'recording');
  send({ type: 'hello', protocol: 1, robot: { kind: 'device' } });
  send({ ...offer, name: '../../etc-a1b2c3d4' });
  send(offer);
  await waitFor(() => told().length === 1);
  expect(told()[0]).toMatchObject({ name, have: 0 });
  send(piece(0, sound.length));
  await waitFor(() => told().length === 2);
  expect(told()[1]).toMatchObject({ kept: true });
  await waitFor(() => received.some(m => m.type === 'inbox' && JSON.stringify(m).includes('Reunión lista')));
  expect(await readdir(dir)).toHaveLength(1);
});
