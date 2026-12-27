// EXPERIMENTAL. What the person asks Fredo to remember: notes, and reminders for a
// day and time. The agent only turns their words into an order (`Memo`); this keeps
// them on this computer, and lists and deletes them too. Whoever answers the person gets
// them along with the question (memory.ts), without the ones that look like a password. A reminder waits in the mailbox as a question, which turns the
// robot's screen on, and stays saved until the person taps that they read it; "Posponer" brings it back in 10 minutes.

import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Module, RobotCommand } from '@fredo/protocol';
import type { Inbox } from './inbox.ts';
import { keyCheck } from './person.ts';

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

export const Note = z.object({
  id: z.string(),
  text: z.string(),
  at: z.iso.datetime(),
  /** Only a reminder has it. */
  due: z.iso.datetime().optional(),
  /** It rang on a board and nobody came: it waits for them since then, also until it rings again. */
  missed: z.boolean().optional(),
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
export function moment(when: string): Date | undefined {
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
  private dropped: Note | undefined;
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

  /** Deleted in the notes app. */
  forget(id: string): void {
    this.dropped = this.notes.find(note => note.id === id) ?? this.dropped;
    if (this.notes.some(note => note.id === id)) this.remove(id);
  }

  /** The last one deleted there, back as it was. False: it is another one, or it is here. */
  restore(id: string): boolean {
    const note = this.dropped;
    if (note?.id !== id || this.notes.some(one => one.id === id)) return false;
    this.save([...this.notes, note]);
    this.dropped = undefined;
    return true;
  }

  /** What the desktop app shows and changes. Only for who has the key: an agent must not read them. */
  routes(key: string): Hono {
    const app = new Hono(), allowed = keyCheck(key);
    app.use('/notes/*', async (c, next) => (allowed(c.req.header('authorization')) ? next() : c.json({ error: 'forbidden' }, 403)));
    app.get('/notes', c => c.json({ notes: this.list().map(({ id, text, due }) => ({ id, text, due })) }));
    app.post('/notes/add', async c => {
      const body = await c.req.json().catch(() => undefined) as { text?: unknown; when?: unknown } | undefined;
      const memo = Memo.safeParse({ ...body, do: body?.when === undefined ? 'note' : 'remind' });
      if (!memo.success) return c.json({ error: 'invalid' }, 400);
      const { did } = this.apply(memo.data, 'es');
      return did === 'saved' ? c.json({ ok: true }) : c.json({ error: did }, did === 'full' ? 413 : 409);
    });
    app.post('/notes/:act{forget|restore}', async c => {
      const { id } = await c.req.json().catch(() => ({})) as { id?: unknown };
      if (typeof id !== 'string') return c.json({ error: 'invalid' }, 400);
      if (c.req.param('act') === 'forget') this.forget(id);
      else if (!this.restore(id)) return c.json({ error: 'gone' }, 409);
      return c.json({ ok: true });
    });
    return app;
  }

  /** All of them at once: this computer and a board put theirs together. */
  replace(next: Note[]): void {
    const before = this.notes;
    if (JSON.stringify(next) === JSON.stringify(this.list())) return;
    this.save(next);
    for (const old of before) if (old.due !== next.find(note => note.id === old.id)?.due) this.inbox.cancel(REMINDER + old.id);
  }

  /** In the mailbox or not, these still wait for the person. */
  missed(): string[] {
    return this.notes.filter(note => note.due && note.missed).map(note => REMINDER + note.id);
  }

  /** Answered on a board: put off until `due`, in seconds, or read. `missed`: nobody answered. */
  settle(id: string, due: number | null, missed = false): void {
    const note = this.notes.find(one => one.due && REMINDER + one.id === id);
    if (!note) return;
    if (due === null) return this.remove(note.id);
    const later = new Date(due * 1000).toISOString();
    if (note.due === later) return;
    this.save(this.notes.map(one => (one === note ? { ...one, due: later, missed } : one)));
    this.inbox.cancel(id);
  }

  close(): void {
    clearInterval(this.timer);
  }

  private async remind({ id, text, lang, due }: Note): Promise<void> {
    const say = WORDS[lang] ?? WORDS.en!;
    try {
      const { result } = this.inbox.ask({ id: REMINDER + id, source: say.source, title: text, detail: hour(due!), options: [say.later, say.done] });
      const { choice } = await result;
      // Not answered: the hub closes, and it comes back with the next one.
      if (choice === say.done) this.remove(id);
      else if (choice === say.later) {
        const due = new Date(this.now() + SNOOZE_MS).toISOString();
        this.save(this.notes.map(note => (note.id === id ? { ...note, due, missed: false } : note)));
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

/** What a robot takes in one view, with room for the rest of it. */
export const VIEW_BYTES = 7000;
export const short = (s: string, max: number) => ([...s].length > max ? `${[...s].slice(0, max - 1).join('')}…` : s);

/** The rows of a list of notes, as a timeline: the reminders at their hour, then the notes. `press`: a tap opens it in the notes app. */
export function rows(all: Note[], lang: string, press: boolean) {
  const build = (count: number, most: number) => {
    const shown = all.slice(0, all.length > count ? count - 1 : count);
    const list: [string, { type: 'row'; props: Record<string, unknown>; children: never[] }][] = shown.map(({ id, text, due }) => [id, {
      type: 'row', children: [], props: {
        rail: true, title: short(text, 40), detail: short(due && !press ? `${when(due, lang)}\n${text}` : text, most),
        subtitle: due ? date(due, lang) : lang === 'en' ? 'Note' : 'Nota',
        ...(due ? { time: hour(due) } : { icon: 'pencil-line', tone: 'warm' }), ...(press && { press }),
      },
    }]);
    if (all.length > shown.length) list.push(['more', { type: 'row', children: [], props: { rail: true, title: `+${all.length - shown.length}` } }]);
    return Object.fromEntries(list);
  };
  // With many long ones, less of each; then fewer.
  for (const [count, most] of [[24, 500], [24, 200], [24, 100], [16, 100]] as const) {
    const made = build(count, most);
    if (Buffer.byteLength(JSON.stringify(made)) <= VIEW_BYTES) return made;
  }
  return build(12, 60);
}

/** The app in the robot's menu. Its id is also in the firmware (robot.cpp), which opens each note. */
export function notesApp(notes: Note[]): Module {
  const elements: Module['view']['elements'] = notes.length
    ? { root: { type: 'center', props: {}, children: ['list'] }, list: { type: 'list', props: { scrollable: true }, children: [] } }
    : {
        root: { type: 'center', props: { align: 'center' }, children: ['icon', 'title', 'text'] },
        icon: { type: 'icon', props: { name: 'pencil-line', tone: 'warm' }, children: [] },
        title: { type: 'title', props: { text: 'Sin notas' }, children: [] },
        text: { type: 'text', props: { text: 'Dime «anota que…» o «recuérdame mañana a las 9…»', lines: 3 }, children: [] },
      };
  if (notes.length) {
    const list = rows(notes, 'es', true);
    elements.list!.children = Object.keys(list);
    Object.assign(elements, list);
  }
  return { id: 'fredo-notas', name: 'Notas', icon: 'notebook-pen', view: { root: 'root', elements }, createdAt: '', updatedAt: '' };
}

/** Goes with each question: the agent has no other way to know what "tomorrow at 9" is. */
export function clock(at = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const day = at.toLocaleDateString('en', { weekday: 'long' });
  return `[Local time: ${day} ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}]`;
}

/** "15:00", as the clock on the screen takes it. */
export const hour = (due: string): string =>
  new Date(due).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** "vie, 25 dic", with the year only if it is another one. */
export function date(due: string, lang: string, now = new Date()): string {
  const at = new Date(due);
  return new Intl.DateTimeFormat(lang, {
    weekday: 'short', day: 'numeric', month: 'short', ...(at.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  }).format(at);
}

/** "Mañana, vie, 25 dic": today and tomorrow by their name. Only for what is shown right away: tomorrow it is another day. */
export function day(due: string, lang: string, now = new Date()): string {
  const parts = date(due, lang, now);
  const away = Math.round((new Date(due).setHours(12, 0, 0, 0) - new Date(now).setHours(12, 0, 0, 0)) / 86_400_000);
  if (away !== 0 && away !== 1) return parts;
  const name = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(away, 'day');
  return `${name[0]!.toUpperCase()}${name.slice(1)}, ${parts}`;
}

/** "vie, 25 dic, 15:00", with the year only if it is another one. */
export function when(due: string, lang: string, now = new Date()): string {
  const date = new Date(due);
  return date.toLocaleString(lang, {
    weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  });
}
