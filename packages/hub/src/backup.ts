// EXPERIMENTAL. What Fredo knows goes with him: the board carries a copy of the memory and the
// notes, so another computer gets them when it is paired. This computer keeps its own; when they
// meet, whoever is behind catches up, and what was deleted on either side stays deleted. The
// board does not look inside: it keeps a text and its tag, and says which one it has. The copy is
// NOT encrypted: whoever has the board can read it (docs/plan.md).

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { BackupEvent, RobotCommand } from '@fredo/protocol';
import { z } from 'zod';
import { Item, type Memory } from './memory.ts';
import { Note, type Notes } from './notes.ts';

/** Letters of a copy: what a board takes, twice, in the room its disk always leaves. */
export const MOST = 200_000;
const RAW_BYTES = 8 * 1024 * 1024;
const WAIT_MS = 5000;
/** Copies of this computer that a board may still have, and things deleted that others may still have. */
const MINE = 50, GONE = 5000;

const Copy = z.object({ v: z.literal(1), on: z.boolean(), items: z.array(Item), notes: z.array(Note), gone: z.array(z.string()) });
type Copy = z.output<typeof Copy>;
const Saved = z.object({
  /** Tags of the copies made here, the last one at the end. */
  mine: z.array(z.string()), gone: z.array(z.string()), known: z.array(z.string()),
  /** When a board last had all of it. */
  at: z.iso.datetime().optional(),
});

/** One board that is connected. */
export interface Carrier { send: (cmd: Extract<RobotCommand, { type: 'backup' }>) => void }

export interface BackupOptions {
  /** Where what the boards have is kept (JSON). Default: memory only. */
  file?: string;
  now?: () => number;
  waitMs?: number;
  /** An empty computer got all of it from a board. */
  restored?: () => void;
}

export class Backup {
  private saved: z.output<typeof Saved> = { mine: [], gone: [], known: [] };
  /** The last copy each one was given; undefined until it says what it has. */
  private readonly boards = new Map<Carrier, string | undefined>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private seq = 0;
  private readonly memory: Memory;
  private readonly notes: Notes;
  private readonly opts: BackupOptions;

  constructor(memory: Memory, notes: Notes, opts: BackupOptions = {}) {
    this.memory = memory;
    this.notes = notes;
    this.opts = opts;
    if (opts.file) {
      try {
        this.saved = Saved.parse(JSON.parse(readFileSync(opts.file, 'utf8')));
      } catch (err) {
        // Without it they only merge once more.
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.error('backup:', (err as Error).message);
      }
    }
    this.count();
  }

  /** When a board last had all that is here now. Null: it does not. */
  get at(): string | null { return this.saved.mine.at(-1) === this.copy().tag ? this.saved.at ?? null : null; }

  join(board: Carrier): void {
    this.boards.set(board, undefined);
    this.send(board, {});
  }
  leave(board: Carrier): void { this.boards.delete(board); }

  /** The memory or the notes changed. */
  touch(): void {
    this.count();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      for (const [board, given] of this.boards) if (given !== undefined) this.give(board);
    }, this.opts.waitMs ?? WAIT_MS);
    this.timer.unref();
  }

  /** What a board says it has. */
  told(board: Carrier, { tag, data }: BackupEvent): void {
    if (!this.boards.has(board)) return;
    if (data !== undefined && !this.merge(data)) return;
    const { tag: current } = this.copy();
    if (data === undefined && tag === current) {
      this.boards.set(board, tag);
      return this.save({ mine: [...this.saved.mine.filter(one => one !== tag), tag].slice(-MINE), at: new Date(this.opts.now?.() ?? Date.now()).toISOString() });
    }
    // One made by another computer: first, what it has.
    if (data === undefined && tag && !this.saved.mine.includes(tag)) return this.send(board, { give: true });
    this.give(board);
  }

  close(): void { clearTimeout(this.timer); }

  private give(board: Carrier): void {
    const { tag, data } = this.copy();
    // It could not keep it: not again until something changes, or it comes back.
    if (this.boards.get(board) === tag) return;
    this.boards.set(board, tag);
    this.save({ mine: [...this.saved.mine.filter(one => one !== tag), tag].slice(-MINE) });
    this.send(board, { tag, data });
  }

  private send(board: Carrier, rest: { give?: true; tag?: string; data?: string }): void {
    board.send({ type: 'backup', id: `backup-${Date.now().toString(36)}-${++this.seq}`, ...rest });
  }

  /** All of it, as a text. The oldest days stay out if it is too long. */
  private copy(): { tag: string; data: string } {
    const facts = this.memory.facts(), diary = this.memory.diary();
    for (let days = diary.length; ; days = Math.floor(days / 2)) {
      const byId = (x: { id: string }, y: { id: string }) => (x.id < y.id ? -1 : 1);
      // The same things give the same text, in whatever order each computer has them.
      const raw = JSON.stringify(Copy.parse({
        v: 1, on: this.memory.on, items: [...facts, ...diary.slice(0, days)].sort(byId), notes: this.notes.list().sort(byId), gone: [...this.saved.gone].sort(),
      })), data = gzipSync(raw).toString('base64');
      if (data.length <= MOST || !days) return { tag: createHash('sha256').update(raw).digest('hex').slice(0, 16), data };
    }
  }

  /** False: it is from a newer Fredo, and it stays as it is. */
  private merge(data: string): boolean {
    let theirs: Copy;
    try {
      const read: unknown = JSON.parse(gunzipSync(Buffer.from(data, 'base64'), { maxOutputLength: RAW_BYTES }).toString());
      if (Number((read as { v?: unknown } | null)?.v) > 1) {
        console.error('backup: the copy on the board is from a newer Fredo');
        return false;
      }
      theirs = Copy.parse(read);
    } catch (err) {
      console.error('backup: the copy on the board is damaged:', (err as Error).message.slice(0, 200));
      if (this.opts.file) this.write(`${this.opts.file}.damaged`, data);
      return true;
    }
    const mine = [...this.memory.facts(), ...this.memory.diary()], notes = this.notes.list();
    const empty = !mine.length && !notes.length;
    // Nothing changed here since a board got it: the other computer is ahead.
    const behind = empty || this.saved.mine.includes(this.copy().tag);
    const gone = new Set([...this.saved.gone, ...theirs.gone]);
    const all = <T extends { id: string }>(ours: T[], others: T[], newer: (other: T, own: T) => boolean): T[] => {
      const found = new Map(ours.map(one => [one.id, one]));
      for (const one of others) {
        const own = found.get(one.id);
        if (!own || newer(one, own)) found.set(one.id, one);
      }
      return [...found.values()].filter(one => !gone.has(one.id));
    };
    // First what is deleted there: if this stops halfway, nothing comes back.
    this.save({ gone: [...gone].slice(-GONE) });
    this.memory.replace(all(mine, theirs.items, (other, own) => other.at > own.at), behind ? theirs.on : this.memory.on);
    this.notes.replace(all(notes, theirs.notes, () => behind));
    if (empty && theirs.items.length + theirs.notes.length) this.opts.restored?.();
    return true;
  }

  /** What is not here any more was deleted; what came back was not. */
  private count(): void {
    const known = [...this.memory.facts(), ...this.memory.diary(), ...this.notes.list()].map(one => one.id), here = new Set(known);
    const gone = [...new Set([...this.saved.gone, ...this.saved.known])].filter(id => !here.has(id)).slice(-GONE);
    if (JSON.stringify([known, gone]) !== JSON.stringify([this.saved.known, this.saved.gone])) this.save({ known, gone });
  }

  private save(changes: Partial<z.output<typeof Saved>>): void {
    this.saved = { ...this.saved, ...changes };
    if (!this.opts.file) return;
    try {
      this.write(this.opts.file, JSON.stringify(this.saved));
    } catch (err) {
      console.error('backup:', (err as Error).message);
    }
  }
  private write(file: string, text: string): void {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.${process.pid}`, text, { mode: 0o600 });
    renameSync(`${file}.${process.pid}`, file);
  }
}
