import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { RobotCommand, RobotEvent } from '@fredo/protocol';
import WebSocket from 'ws';
import { Backup, type Carrier, MOST } from '../src/backup.ts';
import { Inbox } from '../src/inbox.ts';
import { Memory } from '../src/memory.ts';
import { Notes } from '../src/notes.ts';
import { startHub } from '../src/server.ts';
import { waitFor } from '../src/testing.ts';

let dir: string;
const open: { close(): void }[] = [];
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'fredo-backup-')); });
afterEach(async () => {
  for (const one of open.splice(0)) one.close();
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

/** What the board does (firmware/board/main/recorder.cpp): keeps a text, and says which one. */
class Board {
  tag = '';
  data = '';
  full = false;
  got = 0;
  reply(cmd: { give?: boolean | undefined; tag?: string | undefined; data?: string | undefined }) {
    if (cmd.tag && cmd.data) {
      this.got++;
      if (!this.full) [this.tag, this.data] = [cmd.tag, cmd.data];
    }
    return { type: 'backup' as const, tag: this.tag, ...(cmd.give && this.tag && { data: this.data }) };
  }
}
const computer = (name: string) => {
  const inbox = new Inbox(() => {}), memory = new Memory({ file: join(dir, `${name}-memory.json`) }), notes = new Notes(inbox, { file: join(dir, `${name}-notes.json`) });
  const restored = vi.fn(), backup = new Backup(memory, notes, { file: join(dir, `${name}-backup.json`), waitMs: 1, restored });
  memory.changed = notes.changed = () => backup.touch();
  open.push(memory, notes, backup);
  const meet = (board: Board) => {
    const carrier: Carrier = { send: cmd => {
      RobotCommand.parse(cmd);
      queueMicrotask(() => backup.told(carrier, RobotEvent.parse(board.reply(cmd)) as never));
    } };
    backup.join(carrier);
    return carrier;
  };
  return {
    memory, notes, backup, inbox, restored, meet,
    async visit(board: Board) { const carrier = meet(board); await new Promise(done => setTimeout(done, 15)); backup.leave(carrier); },
    knows: () => memory.facts().map(one => one.text).sort(), writes: () => notes.list().map(one => one.text).sort(),
    fact(text: string) { return (memory.apply({ do: 'remember', text }) as { id: string }).id; },
    note(text: string) { return (notes.apply({ do: 'note', text }, 'es') as { note: { id: string } }).note.id; },
  };
};

it('another computer gets all of it from the board', async () => {
  const board = new Board(), a = computer('a'), b = computer('b');
  a.fact('Toma mate');
  a.note('Comprar yerba');
  a.notes.apply({ do: 'remind', text: 'Pagar', when: '2099-01-01T10:00' }, 'es');
  expect(a.backup.at).toBe(null);
  await a.visit(board);
  expect(a.backup.at).not.toBe(null);
  await b.visit(board);
  expect(b.knows()).toEqual(['Toma mate']);
  expect(b.writes()).toEqual(['Comprar yerba', 'Pagar']);
  expect(b.restored).toHaveBeenCalledTimes(1);
  expect(a.restored).not.toHaveBeenCalled();
  const { got } = board;
  await b.visit(board);
  await a.visit(board);
  await b.visit(board);
  expect(board.got).toBe(got); // nothing changed: nothing travels
});

it('puts together two that learned apart, and what was deleted does not come back', async () => {
  const board = new Board(), a = computer('a'), b = computer('b');
  const mate = a.fact('Toma mate'), hour = a.fact('Sale a las 4'), note = a.note('Vieja');
  await a.visit(board);
  await b.visit(board);
  b.memory.apply({ do: 'forget', id: mate });
  b.notes.forget(note);
  await new Promise(done => setTimeout(done, 5));
  b.memory.apply({ do: 'change', id: hour, text: 'Sale a las 5' });
  b.note('Nueva');
  await b.visit(board);
  a.fact('Vive en Cúcuta');
  await a.visit(board);
  expect(a.knows()).toEqual(['Sale a las 5', 'Vive en Cúcuta']);
  expect(a.writes()).toEqual(['Nueva']);
  await b.visit(board);
  expect(b.knows()).toEqual(a.knows());
});

it('sends what changes while it is connected, also what is brought back', async () => {
  const board = new Board(), a = computer('a');
  a.fact('Toma mate');
  a.meet(board);
  await waitFor(() => board.got === 1);
  const id = a.note('Comprar');
  await waitFor(() => board.got === 2);
  a.notes.forget(id);
  await waitFor(() => board.got === 3);
  a.notes.restore(id);
  await waitFor(() => board.got === 4);
  const b = computer('b');
  await b.visit(board);
  expect(b.writes()).toEqual(['Comprar']);
});

it('does not insist with a board that cannot keep it', async () => {
  const board = new Board(), a = computer('a');
  board.full = true;
  a.fact('Toma mate');
  await a.visit(board);
  expect(board.got).toBe(1);
  expect(a.backup.at).toBe(null);
});

it('never writes over one from a newer Fredo, and keeps a damaged one aside', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const board = new Board(), a = computer('a');
  a.fact('Toma mate');
  [board.tag, board.data] = ['f'.repeat(16), gzipSync('{"v":2}').toString('base64')];
  await a.visit(board);
  expect(board.got).toBe(0);
  board.data = 'roto';
  await a.visit(board);
  expect(board.got).toBe(1);
  expect(a.knows()).toEqual(['Toma mate']);
  expect(await readFile(join(dir, 'a-backup.json.damaged'), 'utf8')).toBe('roto');
});

it('fits a board, however much he remembers', async () => {
  const board = new Board(), a = computer('a'), noise = () => Array.from({ length: 6 }, () => Math.random().toString(36).slice(2)).join('');
  a.memory.replace(Array.from({ length: 5000 }, (_, i) => ({ id: i.toString(16).padStart(6, '0'), text: noise(), at: new Date().toISOString(), day: '2099-01-01' })), true);
  a.fact('Toma mate');
  await a.visit(board);
  expect(board.data.length).toBeGreaterThan(MOST / 4);
  expect(board.data.length).toBeLessThanOrEqual(MOST);
  const b = computer('b');
  await b.visit(board);
  expect(b.knows()).toEqual(['Toma mate']);
});

it('goes through the hub: only a board carries it, and the app sees when', async () => {
  const start = (name: string) => startHub({ port: 0, appKey: 'k', notesFile: join(dir, `${name}-n.json`), memory: { file: join(dir, `${name}-m.json`) }, backupFile: join(dir, `${name}-b.json`),
    assistant: undefined as never });
  const connect = async (hub: { port: number }, kind: string, board: Board) => {
    const ws = new WebSocket(`ws://127.0.0.1:${hub.port}/ws`, { headers: { authorization: 'Bearer k' } }), types: string[] = [];
    ws.on('message', text => {
      const cmd = JSON.parse(String(text));
      types.push(cmd.type);
      if (cmd.type === 'backup') ws.send(JSON.stringify(board.reply(cmd)));
    });
    await new Promise(done => ws.once('open', done));
    ws.send(JSON.stringify({ type: 'hello', protocol: 1, robot: { kind } }));
    await waitFor(() => types.includes('inbox'));
    return { ws, types };
  };
  const board = new Board(), headers = { authorization: 'Bearer k', 'content-type': 'application/json' };
  const seen = async (hub: { url: string }) => (await fetch(`${hub.url}/memory`, { headers })).json();
  const a = await start('a');
  await fetch(`${a.url}/memory/add`, { method: 'POST', headers, body: '{"text":"Toma mate"}' });
  const pet = await connect(a, 'virtual', new Board());
  expect(pet.types).not.toContain('backup');
  expect((await seen(a)).copied).toBe(null);
  await connect(a, 'device', board);
  await waitFor(() => board.got === 1);
  await vi.waitFor(async () => expect((await seen(a)).copied).toMatch(/^20/));
  await a.close();
  const b = await start('b');
  await connect(b, 'device', board);
  await vi.waitFor(async () => expect((await seen(b)).facts).toMatchObject([{ text: 'Toma mate' }]));
  expect(b.inbox.list()).toMatchObject([{ title: 'Recuperé tu memoria' }]);
  await b.close();
});
