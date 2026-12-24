// EXPERIMENTAL. Fredo's own voice, for the answers to what someone asks him by talking and for
// the call to their phone. It is made on this computer: what he says goes nowhere else. The Mac
// app carries the program (packages/desktop/voice); the voices come down once, when the person
// asks for them. It is off until then.

import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { Hono } from 'hono';
import { z } from 'zod';
import { keyCheck } from './person.ts';
import { FILES, VOICES, VOICES_URL } from './voices.ts';

const run = promisify(execFile);
/** What the program gives: 16-bit mono. */
const RATE = 44_100;
/** Its memory goes back to the computer after this long in silence. */
const IDLE_MS = 2 * 60_000;
/** Between two sentences. */
const PAUSE = Buffer.alloc(2 * Math.round(RATE * 0.2));
/** What he reads aloud of a long answer; the rest is on the screen. */
const MOST = 500;

const Settings = z.object({ on: z.boolean().default(false), voice: z.enum(VOICES).default('F1') });
type Settings = z.output<typeof Settings>;
export interface Speech { text: string; lang: string }

const REST: Record<string, string> = {
  es: 'Te dejé el resto en la pantalla.', en: 'The rest is on the screen.', pt: 'Deixei o resto na tela.',
};
const split = (text: string) => text.split(/(?<=[.!?…])\s+|\n+/).map(s => s.trim()).filter(Boolean);

/** An answer as someone would say it, in pieces to make one at a time: no code, links or tables. */
export function sentences({ text, lang }: Speech): string[] {
  const plain = text
    .replace(/```[\s\S]*?(```|$)/g, '\n')
    .replace(/^\s*\|.*$/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\bhttps?:\/\/\S+/g, '')
    .replace(/^\s*(?:#{1,6}|[-*•]|>)\s+/gm, '')
    .replace(/\*\*|__|`/g, '');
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
  /** Where the voices are. */
  dir: string;
  /** The folder with the program. Default: the Mac app's. */
  program?: string | undefined;
  /** For tests. */
  files?: typeof FILES;
  url?: string;
  changed?: () => void;
}

export class Voice {
  private readonly opts: VoiceOptions;
  private readonly files: typeof FILES;
  private settings: Settings = Settings.parse({});
  private child: ChildProcessWithoutNullStreams | undefined;
  private idle: ReturnType<typeof setTimeout> | undefined;
  /** One sentence at a time. */
  private turn: Promise<unknown> = Promise.resolve();
  private getting: { stop: AbortController; bytes: number } | undefined;
  private failed = false;

  constructor(opts: VoiceOptions) {
    this.opts = opts;
    this.files = opts.files ?? FILES;
    try {
      this.settings = Settings.parse(JSON.parse(readFileSync(opts.file ?? '', 'utf8')));
    } catch { /* not chosen yet */ }
  }

  private get program(): string | undefined {
    const dir = this.opts.program ?? process.env.FREDO_VOICE;
    return dir && existsSync(join(dir, 'main.mjs')) ? dir : undefined;
  }
  private has([path, bytes]: (typeof FILES)[number]): boolean {
    return statSync(join(this.opts.dir, path), { throwIfNoEntry: false })?.size === bytes;
  }

  look() {
    const total = this.files.reduce((sum, [, bytes]) => sum + bytes, 0);
    const state = !this.program ? 'unavailable' : this.getting ? 'downloading' : this.files.every(f => this.has(f)) ? 'ready' : 'missing';
    return { ...this.settings, voices: VOICES, state, bytes: this.getting?.bytes ?? 0, total, failed: this.failed } as const;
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

  /** Gets the voices. One that stops halfway goes on with the files that are missing. */
  async download(): Promise<void> {
    if (this.getting || this.look().state !== 'missing') return;
    const getting = this.getting = { stop: new AbortController(), bytes: 0 };
    this.failed = false;
    try {
      for (const file of this.files) {
        const [path, bytes, sha256] = file, to = join(this.opts.dir, path);
        if (this.has(file)) { getting.bytes += bytes; continue; }
        await mkdir(dirname(to), { recursive: true });
        const res = await fetch((this.opts.url ?? VOICES_URL) + path.replace('/', '-'), { signal: getting.stop.signal });
        if (!res.ok || !res.body) throw new Error(`${path}: ${res.status}`);
        const hash = createHash('sha256');
        await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), async function* (source) {
          for await (const piece of source as AsyncIterable<Buffer>) {
            hash.update(piece);
            getting.bytes += piece.length;
            yield piece;
          }
        }, createWriteStream(`${to}.part`));
        if (hash.digest('hex') !== sha256) throw new Error(`${path}: not the file we know`);
        await rename(`${to}.part`, to);
      }
    } catch (err) {
      await Promise.all(this.files.map(([path]) => rm(join(this.opts.dir, `${path}.part`), { force: true })));
      if (!getting.stop.signal.aborted) {
        this.failed = true;
        console.error(`voices: ${(err as Error).message}`);
      }
    } finally {
      this.getting = undefined;
    }
    this.opts.changed?.();
  }

  private start(): ChildProcessWithoutNullStreams {
    if (this.child) return this.child;
    const child = this.child = spawn(process.execPath, [join(this.program!, 'main.mjs'), this.opts.dir]);
    child.stderr.pipe(process.stderr, { end: false });
    child.stdin.on('error', () => {});
    const over = () => { if (this.child === child) this.child = undefined; };
    child.on('error', over).on('exit', over);
    return child;
  }

  /** One sentence, as sound. */
  private make(text: string, lang: string): Promise<Buffer> {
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
        this.idle = setTimeout(() => this.child?.kill(), IDLE_MS);
        this.idle.unref();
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
      child.stdin.write(`${JSON.stringify({ text, voice, lang })}\n`);
    }));
    this.turn = next.catch(() => {});
    return next;
  }

  /** What to send a robot, as it is made: Opus packets of TALK_PACKET_MS. */
  async speak(speech: Speech, packet: (data: Uint8Array) => void, signal: AbortSignal): Promise<void> {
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
    try {
      for (const sentence of sentences(speech)) {
        if (signal.aborted) break;
        pack.stdin.write(await this.make(sentence, speech.lang));
        pack.stdin.write(PAUSE);
      }
    } finally {
      pack.stdin.end();
    }
    await over;
  }

  /** For the phone: a WAV file. */
  async save(speech: Speech, file: string): Promise<void> {
    const sound: Buffer[] = [];
    for (const sentence of sentences(speech)) sound.push(await this.make(sentence, speech.lang), PAUSE);
    const data = Buffer.concat(sound), head = Buffer.alloc(44);
    head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
    head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24); head.writeUInt32LE(2 * RATE, 28);
    head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
    await writeFile(`${file}.44k`, Buffer.concat([head, data]));
    await run('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', `${file}.44k`, file]);
  }

  /** Only for the person (person.ts). */
  routes(key: string): Hono {
    const app = new Hono(), allowed = keyCheck(key);
    app.use('/voice/*', async (c, next) => (allowed(c.req.header('authorization')) ? next() : c.json({ error: 'forbidden' }, 403)));
    app.get('/voice/settings', c => c.json(this.look()));
    app.post('/voice/settings', async c => {
      const parsed = z.object({ on: z.boolean(), voice: z.enum(VOICES) }).partial().safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) return c.json({ error: 'invalid' }, 400);
      this.change(JSON.parse(JSON.stringify(parsed.data)) as Partial<Settings>);
      return c.json(this.look());
    });
    app.post('/voice/download', c => {
      void this.download();
      return c.json(this.look(), 202);
    });
    app.post('/voice/stop', c => {
      this.getting?.stop.abort();
      return c.json({ ok: true });
    });
    return app;
  }

  close(): void {
    clearTimeout(this.idle);
    this.getting?.stop.abort();
    this.child?.kill();
  }
}
