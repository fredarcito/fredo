// EXPERIMENTAL. Fredo's own voice, for the answers to what someone asks him by talking and for
// the call to their phone. It is made on this computer: what he says goes nowhere else. It comes
// down once (local.ts), when the person asks for it. It is off until then.

import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { TALK_PACKET_MS } from '@fredo/protocol';
import { Hono } from 'hono';
import { z } from 'zod';
import { aloud } from './aloud.ts';
import { ARGS, environment, LocalModel, type Files } from './local.ts';
import { keyCheck } from './person.ts';
import { SPEAKER, VOICE_MODEL, VOICE_REQUIREMENTS, VOICE_TONES, VOICE_URL, VOICES } from './voice-files.ts';

const run = promisify(execFile);
/** What the program gives: 16-bit mono. */
const RATE = 44_100;
/** Its memory goes back to the computer after this long in silence. */
const IDLE_MS = 2 * 60_000;
/** Between two sentences. */
const PAUSE = Buffer.alloc(2 * Math.round(RATE * 0.2));
/** How long the room lasts after each sentence, in seconds (`tail` in voice-files.ts). */
const TAILS: Partial<Record<Tone, number>> = { light: 0.6, echo: 0.9 };
/** What he reads aloud: all that fits on the screen (2000 letters), with its symbols in words. The board keeps up to five minutes of it. */
const MOST = 2600;

const Settings = z.object({ on: z.boolean().default(false), voice: z.enum(VOICES).default('rodrigo'), tone: z.enum(VOICE_TONES).default('today') });
type Settings = z.output<typeof Settings>;
export type Tone = Settings['tone'];
/** What he says to compare them. */
const SAMPLE: Speech = { lang: 'es', text: 'Hola, soy Fredo. Tu reunión empieza a las tres, y ya terminé los cambios que me pediste. ¿Quieres que te los lea?' };
/** `pieces`: what `sentences` gives of it, if it is still being written. */
export interface Speech { text: string; lang: string; pieces?: AsyncIterable<string> }

const REST: Record<string, string> = {
  es: 'Es muy largo: te lo leo hasta aquí.', en: 'It is very long: I will stop reading here.', pt: 'É muito longo: leio até aqui.',
};
const split = (text: string) => text.split(/(?<=[.!?…])\s+|\n+/).map(s => s.trim()).filter(Boolean);

/** An answer as someone would say it, in pieces to make one at a time: no code, links or tables,
 *  and with its symbols in words (aloud.ts). */
export function sentences({ text, lang }: Speech): string[] {
  const plain = aloud(text
    .replace(/```[\s\S]*?(```|$)/g, '\n')
    .replace(/^\s*\|.*$/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\bhttps?:\/\/\S+/g, '')
    .replace(/^\s*(?:#{1,6}|[-*•]|>)\s+/gm, '')
    .replace(/\*\*|__|`/g, ''), lang);
  const said: string[] = [];
  let length = 0, more = false;
  for (const sentence of split(plain)) {
    if (!/[\p{L}\p{N}]/u.test(sentence)) continue;
    if (length + sentence.length > MOST && said.length) { more = true; break; }
    const cut = sentence.length > MOST ? sentence.slice(0, sentence.lastIndexOf(' ', MOST) + 1 || MOST).trim() : sentence;
    more = cut !== sentence;
    length += cut.length;
    // A very short one sounds better with the one before; the first goes alone, to start sooner.
    if (said.length > 1 && cut.length < 25) said[said.length - 1] += ` ${cut}`;
    else said.push(cut);
    if (more) break;
  }
  const rest = REST[lang];
  return more && rest ? [...said, rest] : said;
}

export interface VoiceOptions {
  /** Where the person's choice is kept (JSON). Default: memory only. */
  file?: string;
  /** Where the model goes. */
  dir: string;
  /** The folder with `fredo-pack`. Default: the Mac app's. */
  program?: string | undefined;
  /** For tests. */
  files?: Files;
  url?: string;
  supported?: boolean;
  runtime?: (dir: string, signal: AbortSignal) => Promise<void>;
  changed?: () => void;
}

/**
 * His voice, a little at a time: four times as fast as he says it. Made all at once, hundreds
 * of small packets filled what the board has to receive, and with one lost it went deaf.
 */
export function paced(send: (packet: Uint8Array) => void, signal: AbortSignal, each = 4, everyMs = TALK_PACKET_MS) {
  const queue: Uint8Array[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined, empty: (() => void) | undefined;
  const next = () => {
    timer = undefined;
    if (signal.aborted) queue.length = 0;
    for (const packet of queue.splice(0, each)) send(packet);
    if (queue.length) timer = setTimeout(next, everyMs);
    else empty?.();
  };
  return {
    push: (packet: Uint8Array): void => { queue.push(packet); timer ??= setTimeout(next, queue.length > 1 ? everyMs : 0); },
    /** All of it went out, or nobody listens any more. */
    done: (): Promise<void> => new Promise(resolve => { if (timer) empty = resolve; else resolve(); }),
  };
}

/** Two sounds at once, 16-bit, from their start. */
export function together(a: Buffer, b: Buffer): Buffer<ArrayBuffer> {
  const [long, short] = a.length > b.length ? [a, b] : [b, a], both = Buffer.from(long);
  for (let i = 0; i + 1 < short.length; i += 2) both.writeInt16LE(Math.max(-32768, Math.min(32767, long.readInt16LE(i) + short.readInt16LE(i))), i);
  return both;
}

export class Voice {
  private readonly opts: VoiceOptions;
  private readonly model: LocalModel;
  private settings: Settings = Settings.parse({});
  private child: ChildProcessWithoutNullStreams | undefined;
  private idle: ReturnType<typeof setTimeout> | undefined;
  /** One sentence at a time. */
  private turn: Promise<unknown> = Promise.resolve();

  constructor(opts: VoiceOptions) {
    this.opts = opts;
    this.model = new LocalModel({ name: 'voice', files: VOICE_MODEL, url: VOICE_URL, requirements: VOICE_REQUIREMENTS, check: SPEAKER, ...opts });
    try {
      this.settings = Settings.extend({ voice: Settings.shape.voice.catch('rodrigo'), tone: Settings.shape.tone.catch('today') }) // it had others before
        .parse(JSON.parse(readFileSync(opts.file ?? '', 'utf8')));
    } catch { /* not chosen yet */ }
  }

  private get program(): string | undefined {
    const dir = this.opts.program ?? process.env.FREDO_VOICE;
    return dir && existsSync(join(dir, 'fredo-pack')) ? dir : undefined;
  }

  look() {
    const { shared: _, ...model } = this.model.look();
    return { ...this.settings, voices: VOICES, ...model, ...(!this.program && { state: 'unavailable' as const }) };
  }
  /** He can speak, whether or not the person wants it for the answers. */
  get ready(): boolean {
    return this.look().state === 'ready';
  }
  get on(): boolean {
    return this.settings.on && this.ready;
  }

  change(next: Partial<Settings>): void {
    this.settings = { ...this.settings, ...next };
    if (this.opts.file) {
      mkdirSync(dirname(this.opts.file), { recursive: true });
      writeFileSync(this.opts.file, `${JSON.stringify(this.settings)}\n`, { mode: 0o600 });
    }
    this.opts.changed?.();
  }

  download(): Promise<void> {
    return this.look().state === 'missing' ? this.model.download() : Promise.resolve();
  }

  /** The model takes seconds to load: while they talk, before there is anything to say. */
  warm(): void {
    if (!this.on) return;
    this.start();
    this.rest();
  }
  private rest(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.child?.kill(), IDLE_MS);
    this.idle.unref();
  }

  private start(): ChildProcessWithoutNullStreams {
    if (this.child) return this.child;
    const child = this.child = spawn(join(this.opts.dir, 'venv/bin/python'), [...ARGS, SPEAKER, join(this.opts.dir, 'model')], { cwd: this.opts.dir, env: environment() });
    child.stderr.pipe(process.stderr, { end: false });
    child.stdin.on('error', () => {});
    const over = () => { if (this.child === child) this.child = undefined; };
    child.on('error', over).on('exit', over);
    return child;
  }

  /** One sentence, as sound. */
  private make(text: string, lang: string, tone: Tone): Promise<Buffer> {
    const { voice } = this.settings;
    const next = this.turn.then(() => new Promise<Buffer>((resolve, reject) => {
      clearTimeout(this.idle);
      const child = this.start();
      const parts: Buffer[] = [];
      let got = 0;
      const done = (end: () => void) => {
        clearTimeout(slow);
        child.stdout.off('data', take);
        child.off('close', gone).off('error', gone);
        this.rest();
        end();
      };
      const gone = () => done(() => reject(new Error('the voice program ended')));
      const slow = setTimeout(() => { child.kill(); gone(); }, 30_000);
      const take = (data: Buffer) => {
        parts.push(data);
        got += data.length;
        if (got < 4) return;
        const all = parts.length > 1 ? Buffer.concat(parts) : data;
        parts.splice(0, parts.length, all);
        const size = all.readUInt32LE(0);
        if (got >= 4 + size) done(() => (size ? resolve(all.subarray(4, 4 + size)) : reject(new Error('no sound'))));
      };
      child.stdout.on('data', take);
      child.on('close', gone).on('error', gone);
      child.stdin.write(`${JSON.stringify({ text, voice, lang, tone })}\n`);
    }));
    this.turn = next.catch(() => {});
    return next;
  }

  /** What to send a robot, as it is made: Opus packets of TALK_PACKET_MS. */
  async speak(speech: Speech, packet: (data: Uint8Array) => void, signal: AbortSignal, tone = this.settings.tone): Promise<void> {
    const pack = spawn(join(this.program!, 'fredo-pack'), { stdio: ['pipe', 'pipe', 'inherit'] });
    const over = new Promise<void>((resolve, reject) => pack.on('error', reject).on('close', () => resolve()));
    over.catch(() => {});
    pack.stdin.on('error', () => {});
    let rest = Buffer.alloc(0);
    pack.stdout.on('data', (data: Buffer) => {
      rest = Buffer.concat([rest, data]);
      for (let size; rest.length >= 2 && rest.length >= 2 + (size = rest.readUInt16LE(0)); rest = rest.subarray(2 + size)) {
        if (!signal.aborted) packet(new Uint8Array(rest.subarray(2, 2 + size)));
      }
    });
    let left = Buffer.alloc(0);
    try {
      for await (const sentence of speech.pieces ?? sentences(speech)) {
        if (signal.aborted) break;
        const sound = await this.make(sentence, speech.lang, tone);
        if (!TAILS[tone]) {
          pack.stdin.write(sound);
          pack.stdin.write(PAUSE);
          continue;
        }
        // The next one starts over what is left of its room.
        const joined = together(left, sound), keep = Math.min(joined.length, 2 * Math.round(RATE * (TAILS[tone]! - 0.25)));
        pack.stdin.write(joined.subarray(0, joined.length - keep));
        left = joined.subarray(joined.length - keep);
      }
      if (!signal.aborted) pack.stdin.write(left);
    } finally {
      pack.stdin.end();
    }
    await over;
  }

  /** For the phone: a WAV file. */
  async save(speech: Speech, file: string): Promise<void> {
    const sound: Buffer[] = [];
    for (const sentence of sentences(speech)) sound.push(await this.make(sentence, speech.lang, 'today'), PAUSE);
    const data = Buffer.concat(sound), head = Buffer.alloc(44);
    head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
    head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24); head.writeUInt32LE(2 * RATE, 28);
    head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
    await writeFile(`${file}.44k`, Buffer.concat([head, data]));
    await run('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', `${file}.44k`, file]);
  }

  /** Only for the person (person.ts). */
  routes(key: string, aloud: (speech: Speech, tone: Tone) => boolean = () => false): Hono {
    const app = new Hono(), allowed = keyCheck(key);
    app.use('/voice/*', async (c, next) => (allowed(c.req.header('authorization')) ? next() : c.json({ error: 'forbidden' }, 403)));
    app.get('/voice/settings', c => c.json(this.look()));
    app.post('/voice/settings', async c => {
      const parsed = z.object({ on: z.boolean(), voice: z.enum(VOICES), tone: z.enum(VOICE_TONES) }).partial().safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) return c.json({ error: 'invalid' }, 400);
      this.change(JSON.parse(JSON.stringify(parsed.data)) as Partial<Settings>);
      return c.json(this.look());
    });
    app.post('/voice/download', c => {
      void this.download();
      return c.json(this.look(), 202);
    });
    // On the robot itself: no other speaker tells how it sounds there.
    app.post('/voice/try', async c => {
      const parsed = z.object({ tone: z.enum(VOICE_TONES) }).safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) return c.json({ error: 'invalid' }, 400);
      if (!this.ready) return c.json({ error: 'not_ready' }, 409);
      return aloud(SAMPLE, parsed.data.tone) ? c.json({ ok: true }, 202) : c.json({ error: 'no_robot' }, 409);
    });
    app.post('/voice/stop', c => {
      this.model.stop();
      return c.json({ ok: true });
    });
    return app;
  }

  close(): void {
    clearTimeout(this.idle);
    this.model.stop();
    this.child?.kill();
  }
}
