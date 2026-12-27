import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RobotCommand } from '@fredo/protocol';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Inbox } from '../src/inbox.ts';
import { type Board, type Build, Updates, isNewer, readImage, zone } from '../src/updates.ts';

let dir: string, inbox: Inbox, updates: Updates;
const OLD = 'aaaaaaaaaaaaaaaa', NEW = 'bbbbbbbbbbbbbbbb';

/** An image like the ones ESP-IDF makes. */
function image(version: string, build: string, size = 60_000, name = 'fredo'): Buffer {
  const bytes = Buffer.alloc(size, 7);
  bytes[0] = 0xe9;
  bytes.fill(0, 32, 32 + 256);
  bytes.writeUInt32LE(0xabcd5432, 32);
  bytes.write(version, 32 + 16);
  bytes.write(name, 32 + 48);
  bytes.write(build, 32 + 144, 'hex');
  return bytes;
}
function board(has: Build | undefined, busy = false) {
  const sent: RobotCommand[] = [];
  const it: Board = { send: cmd => sent.push(cmd), busy: () => busy, who: 'fredo-1', has };
  return Object.assign(it, { sent });
}
const cards = () => inbox.list().map(({ title, action }) => action ? `${title} [${action}]` : title);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fredo-updates-'));
  await writeFile(join(dir, 'fredo.bin'), image('0.2.0', NEW));
  inbox = new Inbox(() => {});
  updates = new Updates(inbox, { image: join(dir, 'fredo.bin'), file: join(dir, 'updates.json') });
  inbox.acted = id => void updates.acted(id);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  updates.close();
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

it('knows an image and never goes back to an older one', () => {
  expect(readImage(image('0.2.0', NEW))).toMatchObject({ version: '0.2.0', build: NEW });
  expect(readImage(image('0.2.0', NEW, 60_000, 'other'))).toBeUndefined();
  expect(readImage(Buffer.from('no'))).toBeUndefined();
  const next = (version: string, build = NEW) => isNewer({ version, build }, { version: '0.9.0', build: OLD });
  expect([next('0.10.0'), next('1.0.0'), next('0.9.0'), next('0.9.0', OLD), next('0.8.9')]).toEqual([true, true, true, false, false]);
});

it('offers it once, sends the pieces the board asks for, and tells when it is back', () => {
  const before = board({ version: '0.1.0', build: OLD });
  updates.join(before);
  expect(cards()).toEqual(['Hay una versión nueva [Actualizar]']);
  expect(updates.look()).toMatchObject({ state: 'new', has: '0.1.0', next: '0.2.0' });
  inbox.answer('fredo-update', true);
  expect(cards()).toEqual([]);
  expect(before.sent).toMatchObject([{ type: 'update', bytes: 60_000 }]);
  const got: Buffer[] = [];
  for (let from = 0; from < 60_000; from = Buffer.concat(got).length) {
    updates.told(before, { type: 'update', state: 'more', from });
    const piece = before.sent.filter(c => c.type === 'update').at(-1)!;
    expect(piece.from).toBe(from);
    got.push(Buffer.from(piece.data!, 'base64'));
  }
  expect(Buffer.concat(got).equals(image('0.2.0', NEW))).toBe(true);
  expect(updates.look().state).toBe('going');
  updates.told(before, { type: 'update', state: 'done' });
  expect(before.sent.at(-1)).toMatchObject({ type: 'ring', value: 1, label: 'Reiniciando' });
  updates.leave(before);
  updates.join(board({ version: '0.2.0', build: NEW }));
  expect(cards()).toEqual(['Ya me actualicé']);
  expect(updates.look().state).toBe('ready');
});

it('says why it did not, and may be tried again', () => {
  const has = { version: '0.1.0', build: OLD };
  updates.join(board(has, true));
  updates.start();
  expect(updates.look()).toMatchObject({ state: 'new', trouble: expect.stringContaining('me pediste') });
  // Without battery.
  updates = new Updates(inbox, { image: join(dir, 'fredo.bin') });
  const one = board(has);
  updates.join(one);
  updates.start();
  updates.told(one, { type: 'update', state: 'no', why: 'battery' });
  expect(cards()).toEqual(['No me actualicé [Actualizar]']);
  expect(inbox.list()[0]!.subtitle).toContain('Enchúfame');
  expect(one.sent.at(-1)!.type).toBe('clear');
  // The link goes in the middle.
  updates.start();
  updates.leave(one);
  expect(updates.look().state).toBe('none');
  expect(inbox.list()[0]!.subtitle).toContain('Se cortó');
  // It started again with what it had.
  const two = board(has);
  updates.join(two);
  updates.start();
  updates.told(two, { type: 'update', state: 'done' });
  updates.leave(two);
  updates.join(board(has));
  expect(inbox.list()[0]!.subtitle).toContain('volví a la anterior');
});

it('goes on by itself when the board had to start again to make room, but only once', () => {
  const has = { version: '0.1.0', build: OLD };
  const first = board(has), second = board(has), third = board(has);
  updates.join(first);
  inbox.answer('fredo-update', true);
  updates.told(first, { type: 'update', state: 'no', why: 'room' });
  updates.leave(first);
  expect(cards()).toEqual([]);
  updates.join(second);
  expect(second.sent).toMatchObject([{ type: 'update', bytes: 60_000 }]);
  expect(updates.look().state).toBe('going');
  updates.told(second, { type: 'update', state: 'no', why: 'room' });
  expect(cards()).toEqual(['No me actualicé [Actualizar]']);
  updates.leave(second);
  updates.join(third);
  expect(third.sent).toEqual([]);
  // Another yes, another try.
  inbox.answer('fredo-update', true);
  updates.told(third, { type: 'update', state: 'no', why: 'room' });
  updates.leave(third);
  expect(cards()).toEqual([]);
});

it('gives up on a board that goes silent', async () => {
  updates = new Updates(inbox, { image: join(dir, 'fredo.bin'), silenceMs: 20 });
  const one = board({ version: '0.1.0', build: OLD });
  updates.join(one);
  updates.start();
  await vi.waitFor(() => expect(updates.look().state).toBe('new'));
  expect(one.sent.at(-1)!.type).toBe('clear');
});

it('does not insist, and leaves alone a board that cannot', () => {
  updates.join(board({ version: '0.1.0', build: OLD }));
  inbox.dismiss('fredo-update');
  const later = new Updates(inbox, { image: join(dir, 'fredo.bin'), file: join(dir, 'updates.json') });
  later.join(board({ version: '0.1.0', build: OLD }));
  expect(cards()).toEqual([]);
  expect(later.look().state).toBe('new');
  const old = new Updates(inbox, { image: join(dir, 'fredo.bin') });
  old.join(board(undefined));
  expect(old.look().state).toBe('cable');
  expect(old.start()).toBe(false);
  expect(new Updates(inbox).look().state).toBe('none');
});

it('reads the time zone of this computer', async () => {
  await writeFile(join(dir, 'zone'), 'TZif2\0\0\n<-05>5\n');
  expect(zone(join(dir, 'zone'))).toBe('<-05>5');
  expect(zone(join(dir, 'none'))).toBeUndefined();
});
