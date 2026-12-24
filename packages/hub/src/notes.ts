// EXPERIMENTAL. What the person asks Fredo to remember: notes, and reminders for a
// day and time. The agent only turns their words into an order (`Memo`); this keeps
// them on this computer, and nothing goes back to the agent, so listing and deleting
// happen here too. A reminder waits in the mailbox as a question, which turns the
// robot's screen on, and stays saved until the person taps that they read it; "Posponer" brings it back in 10 minutes.

import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { RobotCommand } from '@fredo/protocol';
import type { Inbox } from './inbox.ts';

const TICK_MS = 1000;
const SNOOZE_MS = 10 * 60_000;
/** The agent takes a moment: "in one minute" may be over when its answer comes. */
const LATE_MS = 5 * 60_000;
const MAX = 500;
/** What a board keeps in its settings memory, which is small: the next ones, up to this many bytes. */
const BOARD_BYTES = 4000;
const BOARD_TITLE = 120;

const text = z.string().trim().min(1).max(500);
/** What the agent makes of their words. `when` is local time, without a zone. */
export const Memo = z.discriminatedUnion('do', [
  z.object({ do: z.literal('note'), text }),
  z.object({ do: z.literal('remind'), text, when: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/) }),
  z.object({ do: z.literal('list') }),
  z.object({ do: z.literal('forget'), text }),
]);
export type Memo = z.output<typeof Memo>;

const Note = z.object({
  id: z.string(),
  text: z.string(),
  at: z.iso.datetime(),
  /** Only a reminder has it. */
  due: z.iso.datetime().optional(),
  lang: z.string(),
});
export type Note = z.output<typeof Note>;

export type Outcome =
  | { did: 'saved' | 'forgot'; note: Note }
  | { did: 'list' | 'which'; notes: Note[] }
  | { did: 'past' | 'none' | 'full' };

const WORDS: Record<string, { source: string; done: string; later: string }> = {
  es: { source: 'Recordatorio', done: 'Leído', later: 'Posponer' },
  en: { source: 'Reminder', done: 'Read', later: 'Snooze' },
  pt: { source: 'Lembrete', done: 'Lido', later: 'Adiar' },
};
/** Its question in the mailbox; watch.ts tells it from an agent's. */
export const REMINDER = 'reminder-';

const words = (said: string) => said.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Local time as a date. Undefined if that day or hour does not exist. */
function moment(when: string): Date | undefined {
  const [year, month, day, hour, minute, second = 0] = when.split(/\D/).map(Number) as [number, number, number, number, number, number?];
  const date = new Date(year, month - 1, day, hour, minute, second);
  return date.getMonth() === month - 1 && date.getDate() === day && hour < 24 && minute < 60 && second < 60 ? date : undefined;
}

export interface NotesOptions {
  /** Where they are kept (JSON). Default: memory only. */
  file?: string;
  /** For tests. */
  now?: () => number;
}

export class Notes {
  private notes: Note[] = [];
  /** Reminders that wait in the mailbox now. */
  private readonly waiting = new Set<string>();
  private readonly inbox: Inbox;
  /** They changed: for the boards. */
  changed: () => void = () => {};
  private readonly file: string | undefined;
  private readonly now: () => number;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(inbox: Inbox, { file, now = Date.now }: NotesOptions = {}) {
    this.inbox = inbox;
    this.file = file;
    this.now = now;
    this.load();
    // One for each reminder would stand still while the computer sleeps.
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref();
  }

  /** The next reminders first, then the newest notes. */
  list(): Note[] {
    return [...this.notes].sort((a, b) =>
      a.due && b.due ? a.due.localeCompare(b.due) : a.due ? -1 : b.due ? 1 : b.at.localeCompare(a.at));
  }

  /** Throws if it could not be saved: then nothing changed. */
  apply(memo: Memo, lang: string): Outcome {
    if (memo.do === 'list') return { did: 'list', notes: this.list() };
    if (memo.do === 'forget') {
      const wanted = words(memo.text);
      const found = this.list().filter(note => {
        const has = new Set(words(note.text));
        return wanted.length > 0 && wanted.every(word => has.has(word));
      });
      if (found.length > 1) return { did: 'which', notes: found };
      if (!found[0]) return { did: 'none' };
      this.remove(found[0].id);
      return { did: 'forgot', note: found[0] };
    }
    if (this.notes.length >= MAX) return { did: 'full' };
    const due = memo.do === 'remind' ? moment(memo.when) : undefined;
    if (memo.do === 'remind' && (!due || due.getTime() < this.now() - LATE_MS)) return { did: 'past' };
    const note: Note = {
      id: randomUUID(), text: memo.text, at: new Date(this.now()).toISOString(), lang, ...(due && { due: due.toISOString() }),
    };
    this.save([...this.notes, note]);
    return { did: 'saved', note };
  }

  /** Puts in the mailbox the reminders whose time came. */
  tick(): void {
    const now = new Date(this.now()).toISOString();
    for (const note of this.list()) {
      if (!note.due || note.due > now || this.waiting.has(note.id)) continue;
      this.waiting.add(note.id);
      void this.remind(note);
    }
  }

  /** For the boards, which ring by themselves. */
  next(): Extract<RobotCommand, { type: 'reminders' }>['items'] {
    const items = [];
    let bytes = 0;
    for (const { id, text, due, lang } of this.list()) {
      if (!due) break; // the notes come after
      const say = WORDS[lang] ?? WORDS.en!;
      const title = [...text];
      const item = {
        id: REMINDER + id, source: say.source, title: title.length > BOARD_TITLE ? `${title.slice(0, BOARD_TITLE - 1).join('')}…` : text,
        options: [say.later, say.done], due: Math.floor(Date.parse(due) / 1000),
      };
      bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
      if (bytes > BOARD_BYTES) break;
      items.push(item);
    }
    return items;
  }

  /** Answered on a board: put off until `due`, in seconds, or read. */
  settle(id: string, due: number | null): void {
    const note = this.notes.find(one => one.due && REMINDER + one.id === id);
    if (!note) return;
    if (due === null) return this.remove(note.id);
    const later = new Date(due * 1000).toISOString();
    if (note.due === later) return;
    this.save(this.notes.map(one => (one === note ? { ...one, due: later } : one)));
    this.inbox.cancel(id);
  }

  close(): void {
    clearInterval(this.timer);
  }

  private async remind({ id, text, lang }: Note): Promise<void> {
    const say = WORDS[lang] ?? WORDS.en!;
    try {
      const { result } = this.inbox.ask({ id: REMINDER + id, source: say.source, title: text, options: [say.later, say.done] });
      const { choice } = await result;
      // Not answered: the hub closes, and it comes back with the next one.
      if (choice === say.done) this.remove(id);
      else if (choice === say.later) {
        const due = new Date(this.now() + SNOOZE_MS).toISOString();
        this.save(this.notes.map(note => (note.id === id ? { ...note, due } : note)));
      }
    } catch (err) {
      console.error('notes:', (err as Error).message);
    } finally {
      this.waiting.delete(id);
    }
  }

  private remove(id: string): void {
    this.save(this.notes.filter(note => note.id !== id));
    this.inbox.cancel(REMINDER + id);
  }

  private load(): void {
    if (!this.file) return;
    let saved: string;
    try {
      saved = readFileSync(this.file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    try {
      this.notes = Note.array().parse(JSON.parse(saved));
    } catch {
      // Kept aside: the next note would write over it.
      renameSync(this.file, `${this.file}.${this.now()}.damaged`);
      console.error('notes: the file was damaged, starting a new one');
    }
  }

  private save(next: Note[]): void {
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
      renameSync(tmp, this.file);
    }
    this.notes = next;
    this.changed();
  }
}

/** Goes with each question: the agent has no other way to know what "tomorrow at 9" is. */
export function clock(at = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const day = at.toLocaleDateString('en', { weekday: 'long' });
  return `[Local time: ${day} ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}]`;
}

/** "vie, 25 dic, 15:00", with the year only if it is another one. */
export function when(due: string, lang: string, now = new Date()): string {
  const date = new Date(due);
  return date.toLocaleString(lang, {
    weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  });
}
