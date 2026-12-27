// EXPERIMENTAL. Meetings that a board recorded. It keeps each one until this computer has all
// of it: the sound comes in pieces, in order, and goes on where it was if the link breaks.
// Then the Mac turns it into text, without internet, and a card says that it is ready.
// Only if the person taps "Resumir", its text goes to whoever answers them (summary.ts), and
// each thing to do that has a day comes back as a card: it is a reminder if they say so.
//   ~/.fredo/meetings/2026-12-25 10.30 a1b2c3d4/  audio.ogg, transcript.txt, battery.txt, summary.txt

import { spawn } from 'node:child_process';
import {
  appendFileSync, closeSync, createReadStream, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync,
  renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { RobotCommand, RobotEvent } from '@fredo/protocol';
import { Hono } from 'hono';
import type { Inbox } from './inbox.ts';
import { length, ogg, seconds } from './ogg.ts';
import { keyCheck } from './person.ts';
import { date, hour, type Memo, moment } from './notes.ts';
import { HasTools } from './programs.ts';
import { Summary, asText, read as readSummary, request } from './summary.ts';
import { CODES, Deaf, learn, program } from './talk.ts';

type Offer = Extract<RobotEvent, { type: 'recording' }>;
type Piece = Extract<RobotEvent, { type: 'piece' }>;
type Told = Omit<Extract<RobotCommand, { type: 'recording' }>, 'id'>;

/** While it comes; then until its text is ready: Opus packets, each after its length in two bytes. */
const PART = 'audio.part', RAW = 'audio.packets', AUDIO = 'audio.ogg', TEXT = 'transcript.txt', BATTERY = 'battery.txt',
  SUMMARY = 'summary.txt', DATA = 'summary.json';
const SUMMING = 'Resumiendo…';
const UNSURE = 'La transcripción sigue guardada. Revisa quién te contesta y prueba de nuevo.';
/** A board asks again for the language's model, or for a Mac that can: not more often than this. */
const AGAIN_MS = 10 * 60_000;
/** What a card shows of a summary; all of it is in its file. */
const MOST = 1500;

const two = (n: number) => String(n).padStart(2, '0');
const size = (file: string) => { try { return statSync(file).size; } catch { return 0; } };
const lasts = (s: number) => (s < 60 ? `${Math.max(1, Math.round(s))} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min`);

/** What was said in a file of packets. It takes as long as it takes: an hour is a minute or so. */
export function transcribe(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(program(), { stdio: ['pipe', 'pipe', 'inherit'] });
    let said = '';
    child.stdout.setEncoding('utf8').on('data', (text: string) => { said += text; });
    child.stdin.on('error', () => {});
    child.on('error', (err: NodeJS.ErrnoException) => reject(err.code === 'ENOENT' ? new Deaf('missing') : err));
    child.on('close', code => {
      const why = CODES[code ?? 0];
      if (why === 'learning') learn();
      if (why) reject(new Deaf(why));
      else if (code === 0) resolve(said.trim());
      else reject(new Error(`fredo-listen ended with ${code ?? 'a signal'}`));
    });
    createReadStream(file).on('error', reject).pipe(child.stdin);
  });
}

/** One of the list in the desktop app. */
export interface Meeting {
  id: string;
  /** When it began, in local time: "2026-12-25T10:30". */
  at: string;
  seconds: number;
  /** `writing`: its text is not ready; `summing`: the agent has it. */
  state: 'writing' | 'summing' | 'ready';
  title?: string | undefined;
  summed: boolean;
  /** Why it could not be summarized. */
  failed?: string | undefined;
  /** What was found, with some words around it. */
  match?: string | undefined;
}

/** Without accents or capitals, letter by letter: a place in it is the same place in the text. */
const plain = (text: string) => Array.from({ length: text.length }, (_, i) => text[i]!.normalize('NFD')[0]!.toLowerCase()[0]!).join('');

export interface MeetingsOptions {
  dir: string;
  /** Its packets, and the same sound as `audio.ogg`. */
  transcribe?: (raw: string, audio: string) => Promise<string>;
  /** Keeps a reminder. False: it could not. */
  remind?: (memo: Memo) => boolean;
}

export class Meetings {
  private readonly opts: MeetingsOptions;
  private readonly inbox: Inbox;
  /** What each one will measure, as its board said. */
  private readonly expected = new Map<string, number>();
  /** The ones that the agent has now, and why the last try of the others failed. */
  private readonly making = new Map<string, Promise<Summary>>();
  private readonly why = new Map<string, string>();
  private queue: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  /** Asks whoever answers the person. Undefined: nobody does. */
  summarize: ((prompt: string) => Promise<string>) | undefined;

  constructor(inbox: Inbox, opts: MeetingsOptions) {
    this.inbox = inbox;
    this.opts = opts;
    inbox.acted = id => this.act(id);
    // The hub closed before the summary came.
    for (const { id, title } of inbox.list()) if (id.startsWith('meeting-') && title === SUMMING) this.failed(id);
    this.catchUp();
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
  }

  /** A board has one: from where it goes on, or that it is already here. */
  offer({ name, at, bytes, battery }: Offer): Told {
    const folder = this.folder(name) ?? this.create(name, at);
    if (battery) writeFileSync(join(folder, BATTERY), battery, { mode: 0o600 });
    if (this.whole(folder)) return this.told(name, bytes, true);
    this.expected.set(name, bytes);
    const part = join(folder, PART);
    if (size(part) > bytes) rmSync(part);
    return size(part) === bytes ? this.finish(name, folder) : this.told(name, size(part));
  }

  /** The next piece. Any other is ignored, and the answer says which one it waits for. */
  piece({ name, from, data }: Piece): Told | null {
    const folder = this.folder(name), bytes = this.expected.get(name);
    if (!folder || bytes === undefined) return null; // it has to offer it first
    const part = join(folder, PART), have = size(part), sound = Buffer.from(data, 'base64');
    if (from !== have || !sound.length || have + sound.length > bytes) return this.told(name, have);
    appendFileSync(part, sound, { mode: 0o600 });
    return have + sound.length === bytes ? this.finish(name, folder) : this.told(name, have + sound.length);
  }

  /** The board deletes its copy after this: it has to be on this disk, not on its way. */
  private finish(name: string, folder: string): Told {
    const part = join(folder, PART), file = openSync(part, 'r+');
    fsyncSync(file);
    closeSync(file);
    renameSync(part, join(folder, RAW));
    this.expected.delete(name);
    this.queue = this.queue.then(() => this.read(folder));
    return this.told(name, size(join(folder, RAW)), true);
  }

  /** Its text, and a sound that any player opens. */
  private async read(folder: string): Promise<void> {
    if (this.closed) return;
    const raw = join(folder, RAW), audio = join(folder, AUDIO);
    try {
      const packets = readFileSync(raw), long = lasts(seconds(packets));
      if (!existsSync(audio)) writeFileSync(audio, ogg(packets), { mode: 0o600 });
      const text = await (this.opts.transcribe ?? transcribe)(raw, audio);
      writeFileSync(join(folder, TEXT), `${text}\n`, { mode: 0o600 });
      rmSync(raw); // the other one has the same sound
      const asks = text && this.summarize;
      this.inbox.addCard({
        source: 'Fredo', title: 'Reunión lista',
        subtitle: `${long}. ${asks ? '«Resumir» le pasa el texto a quien te contesta. ' : ''}${text ? 'La transcripción está' : 'No escuché palabras. El audio está'} en la app de la Mac, en Reuniones.`,
      }, { id: `meeting-${folder.slice(-8)}`, ...(asks && { action: 'Resumir' }) });
    } catch (err) {
      if (this.closed || !existsSync(folder)) return; // or deleted meanwhile
      console.error('meetings:', (err as Error).message); // the sound is safe: only its text waits
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.catchUp(), AGAIN_MS);
      this.timer.unref();
    }
  }

  /** They tapped the button of one of these cards. */
  private act(id: string): void {
    const [, kind, meeting, n] = /^(meeting|task)-([0-9a-f]{8})(?:-(\d))?$/.exec(id) ?? [];
    const folder = meeting && this.folders().find(each => each.endsWith(` ${meeting}`));
    if (!folder) return void this.inbox.dismiss(id); // they deleted that meeting
    if (kind === 'meeting') return void this.sum(id, folder);
    if (this.keep(folder, Number(n))) return;
    this.inbox.addCard({ source: 'Fredo', title: 'No pude guardarlo', subtitle: 'Puede que esa hora ya haya pasado.' }, { id });
  }

  /** Makes a reminder of one of the things to do, once. */
  private keep(folder: string, n: number): boolean {
    try {
      const made = this.data(folder), task = made?.tasks[n];
      if (!made || !task?.when) return false;
      if (!task.kept) {
        if (!this.opts.remind?.({ do: 'remind', text: task.text, when: task.when })) return false;
        task.kept = true;
        writeFileSync(join(folder, DATA), `${JSON.stringify(made, null, 2)}\n`, { mode: 0o600 });
      }
      this.inbox.dismiss(`task-${folder.slice(-8)}-${n}`);
      return true;
    } catch (err) {
      console.error('meetings:', (err as Error).message);
      return false;
    }
  }

  private data(folder: string): Summary | undefined {
    try {
      return Summary.parse(JSON.parse(readFileSync(join(folder, DATA), 'utf8')));
    } catch {
      return undefined;
    }
  }
  private text(folder: string): string {
    try {
      return readFileSync(join(folder, TEXT), 'utf8').trim();
    } catch {
      return '';
    }
  }

  /** Its summary, on the disk. The board and the app may ask at once: it is made once. */
  private make(folder: string): Promise<Summary> {
    const going = this.making.get(folder);
    if (going) return going;
    this.why.delete(folder);
    const made = (async () => {
      if (!this.summarize) throw new Error('nobody answers');
      const made = readSummary(await this.summarize(request(readFileSync(join(folder, TEXT), 'utf8'), folder.split('/').pop()!.slice(0, 16))));
      if (this.closed) throw new Error('closed');
      writeFileSync(join(folder, SUMMARY), `${asText(made)}\n`, { mode: 0o600 });
      writeFileSync(join(folder, DATA), `${JSON.stringify(made, null, 2)}\n`, { mode: 0o600 });
      return made;
    })();
    this.making.set(folder, made);
    return made.catch(err => {
      this.why.set(folder, err instanceof HasTools ? 'Hermes no puede hacerlo sin sus herramientas. Elige a Claude Code o a Codex y prueba de nuevo.' : UNSURE);
      throw err;
    }).finally(() => this.making.delete(folder));
  }

  /** The newest first. With words, only the ones where they were said or written. */
  list(words = ''): Meeting[] {
    const wanted = plain(words.trim());
    return this.folders().filter(folder => /^\d{4}-\d\d-\d\d \d\d\.\d\d [0-9a-f]{8}$/.test(folder.split('/').pop()!) && this.whole(folder)).sort().reverse().flatMap(folder => {
      const name = folder.split('/').pop()!, made = this.data(folder), ready = existsSync(join(folder, TEXT));
      const meeting: Meeting = {
        id: name.slice(-8), at: `${name.slice(0, 10)}T${name.slice(11, 13)}:${name.slice(14, 16)}`, seconds: this.long(folder),
        state: !ready ? 'writing' : this.making.has(folder) ? 'summing' : 'ready', title: made?.title, summed: !!made, failed: this.why.get(folder),
      };
      if (!wanted) return [meeting];
      if (made?.title && plain(made.title).includes(wanted)) return [meeting];
      for (const text of [made ? asText(made) : '', this.text(folder)]) {
        const at = plain(text).indexOf(wanted);
        if (at < 0) continue;
        const from = Math.max(0, at - 16);
        return [{ ...meeting, match: `${from ? '…' : ''}${text.slice(from, at + wanted.length + 40).replace(/\s+/g, ' ')}` }];
      }
      return [];
    });
  }

  private readonly lengths = new Map<string, number>();
  private long(folder: string): number {
    let long = this.lengths.get(folder);
    if (long === undefined) {
      try {
        long = length(readFileSync(join(folder, AUDIO)));
      } catch {
        return 0; // not yet
      }
      this.lengths.set(folder, long);
    }
    return long;
  }

  /** What the desktop app shows and does. Only for who has the key: an agent must not read them. */
  routes(key: string): Hono {
    const app = new Hono(), allowed = keyCheck(key);
    app.use('/meetings/*', async (c, next) => (allowed(c.req.header('authorization')) ? next() : c.json({ error: 'forbidden' }, 403)));
    app.get('/meetings/list', c => c.json({ meetings: this.list(c.req.query('words')), asks: !!this.summarize }));
    const find = (id: unknown) => (typeof id === 'string' && /^[0-9a-f]{8}$/.test(id) ? this.folder(id) : undefined);
    app.get('/meetings/one/:id', c => {
      const folder = find(c.req.param('id')), id = c.req.param('id');
      const meeting = folder && this.list().find(one => one.id === id);
      if (!meeting) return c.json({ error: 'not_found' }, 404);
      return c.json({ ...meeting, text: this.text(folder), made: this.data(folder) });
    });
    app.get('/meetings/audio/:id', c => {
      const folder = find(c.req.param('id')), file = folder && join(folder, AUDIO);
      if (!file || !existsSync(file)) return c.json({ error: 'not_found' }, 404);
      return c.body(new Uint8Array(readFileSync(file)), 200, { 'content-type': 'audio/ogg' });
    });
    app.post('/meetings/:act{summarize|delete|remind}', async c => {
      const { id, task } = await c.req.json().catch(() => ({})) as { id?: unknown; task?: unknown };
      const folder = find(id);
      if (!folder) return c.json({ error: 'not_found' }, 404);
      const act = c.req.param('act');
      if (act === 'remind') return this.keep(folder, Number(task)) ? c.json({ ok: true }) : c.json({ error: 'past' }, 409);
      if (act === 'summarize') {
        if (!existsSync(join(folder, TEXT))) return c.json({ error: 'not_yet' }, 409);
        // They see it here: its card has nothing else to say. One that the robot asked for goes on there.
        if (!this.making.has(folder)) this.make(folder).then(() => {
          if (this.inbox.list().some(card => card.id === `meeting-${id}` && card.action)) this.inbox.dismiss(`meeting-${id}`);
        }, err => console.error('meetings:', (err as Error).message));
        return c.json({ ok: true }, 202);
      }
      rmSync(folder, { recursive: true, force: true });
      this.lengths.delete(folder);
      this.why.delete(folder);
      for (const card of this.inbox.list()) if (card.id === `meeting-${id}` || card.id.startsWith(`task-${id}-`)) this.inbox.dismiss(card.id);
      return c.json({ ok: true });
    });
    return app;
  }

  private async sum(id: string, folder: string): Promise<void> {
    this.inbox.addCard({ source: 'Fredo', title: SUMMING, subtitle: 'Tarda un momento. Te aviso aquí.' }, { id });
    try {
      const made = await this.make(folder), text = asText(made);
      if (this.closed) return;
      made.tasks.forEach(({ text, when }, n) => {
        const due = when && moment(when);
        if (!due || due.getTime() <= Date.now()) return;
        const at = due.toISOString();
        this.inbox.addCard({ source: 'Fredo', title: '¿Te lo recuerdo?', subtitle: `${date(at, 'es')}, ${hour(at)}: ${text}` }, { id: `task-${id.slice(-8)}-${n}`, action: 'Recordar' });
      });
      // The last one is the first that they see.
      this.inbox.addCard({ source: 'Fredo', title: 'Resumen', subtitle: text.length > MOST ? `${text.slice(0, MOST)}…` : text }, { id });
    } catch (err) {
      if (this.closed) return;
      console.error('meetings:', (err as Error).message);
      if (existsSync(folder)) this.failed(id, this.why.get(folder));
    }
  }
  private failed(id: string, why = UNSURE): void {
    this.inbox.addCard({ source: 'Fredo', title: 'No pude resumirla', subtitle: why }, { id, action: 'Resumir' });
  }

  /** The ones that wait for their text, perhaps since the last time. */
  private catchUp(): void {
    for (const folder of this.folders()) {
      if (existsSync(join(folder, RAW))) this.queue = this.queue.then(() => this.read(folder));
    }
  }

  private folders(): string[] {
    try {
      return readdirSync(this.opts.dir).map(each => join(this.opts.dir, each));
    } catch {
      return []; // none yet
    }
  }
  private folder(name: string): string | undefined {
    return this.folders().find(each => each.endsWith(` ${idOf(name)}`));
  }
  private whole(folder: string): boolean {
    return existsSync(join(folder, RAW)) || existsSync(join(folder, TEXT));
  }
  private create(name: string, at: number): string {
    const d = at ? new Date(at * 1000) : new Date(); // a board without a clock
    const folder = join(this.opts.dir, `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())} ${idOf(name)}`);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return folder;
  }
  private told(name: string, have: number, kept = false): Told {
    return { type: 'recording', name, have, ...(kept && { kept }) };
  }
}

/** The board's name is when it began and this: "1798200000-a1b2c3d4". */
const idOf = (name: string) => name.slice(name.lastIndexOf('-') + 1);
