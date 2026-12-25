// EXPERIMENTAL. Meetings that a board recorded. It keeps each one until this computer has all
// of it: the sound comes in pieces, in order, and goes on where it was if the link breaks.
// Then the Mac turns it into text, without internet, and a card says that it is ready.
//   ~/.fredo/meetings/2026-12-25 10.30 a1b2c3d4/  audio.ogg, transcript.txt, battery.txt

import { spawn } from 'node:child_process';
import {
  appendFileSync, closeSync, createReadStream, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync,
  renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { RobotCommand, RobotEvent } from '@fredo/protocol';
import type { Inbox } from './inbox.ts';
import { ogg, seconds } from './ogg.ts';
import { CODES, Deaf, learn, program } from './talk.ts';

type Offer = Extract<RobotEvent, { type: 'recording' }>;
type Piece = Extract<RobotEvent, { type: 'piece' }>;
type Told = Omit<Extract<RobotCommand, { type: 'recording' }>, 'id'>;

/** While it comes; then until its text is ready: Opus packets, each after its length in two bytes. */
const PART = 'audio.part', RAW = 'audio.packets', AUDIO = 'audio.ogg', TEXT = 'transcript.txt', BATTERY = 'battery.txt';
/** A board asks again for the language's model, or for a Mac that can: not more often than this. */
const AGAIN_MS = 10 * 60_000;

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

export interface MeetingsOptions {
  dir: string;
  transcribe?: (file: string) => Promise<string>;
}

export class Meetings {
  private readonly opts: MeetingsOptions;
  private readonly inbox: Inbox;
  /** What each one will measure, as its board said. */
  private readonly expected = new Map<string, number>();
  private queue: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  constructor(inbox: Inbox, opts: MeetingsOptions) {
    this.inbox = inbox;
    this.opts = opts;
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
      const text = await (this.opts.transcribe ?? transcribe)(raw);
      writeFileSync(join(folder, TEXT), `${text}\n`, { mode: 0o600 });
      rmSync(raw); // the other one has the same sound
      this.inbox.addCard({
        source: 'Fredo', title: 'Reunión lista',
        subtitle: `${long}. ${text ? 'La transcripción está' : 'No escuché palabras. El audio está'} en ${folder.replace(process.env.HOME ?? '\0', '~')}`,
      });
    } catch (err) {
      if (this.closed) return;
      console.error('meetings:', (err as Error).message); // the sound is safe: only its text waits
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.catchUp(), AGAIN_MS);
      this.timer.unref();
    }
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
