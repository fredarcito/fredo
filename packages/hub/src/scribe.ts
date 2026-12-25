// EXPERIMENTAL. Turns meetings into text better than the Mac does by itself: a model that comes
// down once, when the person asks for it, and then works without internet. Without it, or if it
// fails, meetings.ts goes on with Apple's. If Lingora already has it, its copy is used as it is.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { Hono } from 'hono';
import { keyCheck } from './person.ts';
import { LANGUAGES, MODEL, MODEL_URL, PYTHON, REQUIREMENTS, RUNTIME_BYTES, UV_SHA256, UV_URL, WORKER } from './scribe-files.ts';

const run = promisify(execFile);
/** While it installs it needs more than it keeps. */
const ROOM_BYTES = 1_300_000_000;
/** Two hours and a half take some seven minutes. */
const TEXT_MS = 60 * 60_000;
export const LINGORA = join(homedir(), 'Library/Application Support/lingora/notes-asr');

const size = (file: string) => statSync(file, { throwIfNoEntry: false })?.size ?? -1;
async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const piece of createReadStream(file)) hash.update(piece as Buffer);
  return hash.digest('hex');
}
/** The Mac's own language: left to guess, it takes noise for others. */
async function language(): Promise<string> {
  const { stdout } = await run('defaults', ['read', '-g', 'AppleLanguages']).catch(() => ({ stdout: '' }));
  return LANGUAGES.find(l => l === /[a-z]{2}/.exec(stdout)?.[0]) ?? 'auto';
}

export interface ScribeOptions {
  dir: string;
  /** Another program's copy, only to read. */
  shared?: string;
  /** For tests. */
  files?: typeof MODEL;
  url?: string;
  supported?: boolean;
  /** Puts Python in `dir`/venv. */
  runtime?: (dir: string, signal: AbortSignal) => Promise<void>;
}

export class Scribe {
  private readonly opts: ScribeOptions;
  private readonly files: typeof MODEL;
  private getting: { stop: AbortController; bytes: number; installing: boolean } | undefined;
  private failed: 'space' | 'download' | undefined;
  private readonly closing = new AbortController();

  constructor(opts: ScribeOptions) {
    this.opts = opts;
    this.files = opts.files ?? MODEL;
  }

  private complete(dir: string): boolean {
    return !existsSync(join(dir, '.installing')) && existsSync(join(dir, 'venv/bin/python')) &&
      this.files.every(([path, bytes]) => size(join(dir, 'model', path)) === bytes);
  }
  /** Where it is, if it is. */
  private get home(): string | undefined {
    return [this.opts.dir, this.opts.shared].find(dir => dir && this.complete(dir));
  }
  private get supported(): boolean {
    return this.opts.supported ?? (process.platform === 'darwin' && process.arch === 'arm64');
  }

  look() {
    const home = this.home;
    const state = !this.supported ? 'unavailable' : this.getting ? (this.getting.installing ? 'installing' : 'downloading') : home ? 'ready' : 'missing';
    const total = this.files.reduce((sum, [, bytes]) => sum + bytes, RUNTIME_BYTES);
    return { state, shared: !!home && home !== this.opts.dir, bytes: this.getting?.bytes ?? 0, total, failed: this.failed ?? null } as const;
  }
  get ready(): boolean {
    return this.look().state === 'ready';
  }

  /** One that stops halfway goes on where it was. */
  async download(): Promise<void> {
    if (this.look().state !== 'missing') return;
    const getting = this.getting = { stop: new AbortController(), bytes: 0, installing: false as boolean };
    const { dir } = this.opts, { signal } = getting.stop;
    this.failed = undefined;
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const { bavail, bsize } = await statfs(dir);
      const left = this.files.reduce((sum, [path, bytes]) => sum + bytes - Math.max(0, size(join(dir, 'model', path)), size(join(dir, 'model', `${path}.part`))), 0);
      if (bavail * bsize < left + ROOM_BYTES) {
        this.failed = 'space';
        return;
      }
      await writeFile(join(dir, '.installing'), '');
      for (const [path, bytes, sha] of this.files) {
        const to = join(dir, 'model', path), before = getting.bytes;
        if (size(to) !== bytes) {
          await mkdir(dirname(to), { recursive: true });
          await this.fetch((this.opts.url ?? MODEL_URL) + path, to, sha, signal, have => { getting.bytes = before + have; });
        }
        getting.bytes = before + bytes;
      }
      getting.installing = true;
      await (this.opts.runtime ?? runtime)(dir, signal);
      await rm(join(dir, '.installing'));
    } catch (err) {
      if (!signal.aborted) {
        this.failed = 'download';
        console.error(`scribe: ${(err as Error).message}`);
      }
    } finally {
      this.getting = undefined;
    }
  }

  private async fetch(url: string, to: string, sha: string, signal: AbortSignal, progress: (have: number) => void): Promise<void> {
    const part = `${to}.part`;
    let have = Math.max(0, size(part));
    const res = await fetch(url, { signal, ...(have && { headers: { range: `bytes=${have}-` } }) });
    if (res.status === 416) { // it was already whole, or is not what we think
      await res.body?.cancel();
    } else {
      if (!res.ok || !res.body) throw new Error(`${url}: ${res.status}`);
      if (res.status !== 206) have = 0;
      await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), async function* (source) {
        for await (const piece of source as AsyncIterable<Buffer>) {
          progress(have += piece.length);
          yield piece;
        }
      }, createWriteStream(part, { flags: have ? 'a' : 'w' }));
    }
    if (await sha256(part) !== sha) {
      await rm(part, { force: true });
      throw new Error(`${url}: not the file we know`);
    }
    await rename(part, to);
  }

  stop(): void {
    this.getting?.stop.abort();
  }
  /** Only its own copy. */
  async remove(): Promise<void> {
    if (!this.getting) await rm(this.opts.dir, { recursive: true, force: true });
  }

  /** What was said in a sound file. "[…]" is where it could not make it out. */
  async transcribe(audio: string): Promise<string> {
    const home = this.home;
    if (!home) throw new Error('scribe: it is not here');
    const work = await mkdtemp(join(tmpdir(), 'fredo-scribe-'));
    try {
      const wav = join(work, 'sound.wav');
      await run('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', audio, wav], { signal: this.closing.signal });
      const { stdout } = await python(home, [wav, await language()], this.closing.signal, TEXT_MS);
      return JSON.parse(stdout.trim().split('\n').pop()!) as string;
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }

  /** Only for the person (person.ts). */
  routes(key: string): Hono {
    const app = new Hono(), allowed = keyCheck(key);
    app.use('/meetings/*', async (c, next) => (allowed(c.req.header('authorization')) ? next() : c.json({ error: 'forbidden' }, 403)));
    app.get('/meetings/settings', c => c.json(this.look()));
    app.post('/meetings/download', c => {
      void this.download();
      return c.json({ ok: true }, 202);
    });
    app.post('/meetings/stop', c => {
      this.stop();
      return c.json({ ok: true });
    });
    app.post('/meetings/remove', async c => {
      await this.remove();
      return c.json({ ok: true });
    });
    return app;
  }

  close(): void {
    this.stop();
    this.closing.abort();
  }
}

/** Python with the model, away from the person's own settings, and from the internet. */
const python = (home: string, args: string[], signal: AbortSignal, timeout: number, venv = 'venv') =>
  run(join(home, venv, 'bin/python'), ['-I', '-B', '-c', WORKER, join(home, 'model'), ...args], {
    cwd: home, signal, timeout, maxBuffer: 1 << 26,
    env: { HOME: homedir(), PATH: '/usr/bin:/bin', HF_HUB_OFFLINE: '1', HF_HUB_DISABLE_TELEMETRY: '1', TOKENIZERS_PARALLELISM: 'false', OMP_NUM_THREADS: '1' },
  });

/** A Python of its own, with exactly the packages we know. */
async function runtime(dir: string, signal: AbortSignal): Promise<void> {
  const uv = join(dir, 'uv'), wheel = `${uv}.whl`;
  const env = { HOME: dir, PATH: '/usr/bin:/bin', UV_PYTHON_INSTALL_DIR: join(dir, 'runtime'), UV_CACHE_DIR: join(dir, 'cache'), UV_LINK_MODE: 'copy' };
  const step = (command: string, ...args: string[]) => run(command, args, { cwd: dir, env, signal, timeout: 15 * 60_000, maxBuffer: 1 << 24 });
  const res = await fetch(UV_URL, { signal });
  if (!res.ok) throw new Error(`uv: ${res.status}`);
  await writeFile(wheel, Buffer.from(await res.arrayBuffer()));
  if (await sha256(wheel) !== UV_SHA256) throw new Error('uv: not the file we know');
  await step('/usr/bin/unzip', '-jo', wheel, '*/scripts/uv');
  await writeFile(join(dir, 'requirements.txt'), REQUIREMENTS);
  await step(uv, '--no-config', 'venv', '--clear', '--relocatable', '--managed-python', '--python', PYTHON, 'venv.next');
  await step(uv, '--no-config', 'pip', 'install', '--python', 'venv.next/bin/python', '--no-deps', '--only-binary', ':all:', '--require-hashes', '-r', 'requirements.txt');
  await python(dir, [], signal, 2 * 60_000, 'venv.next');
  await rm(join(dir, 'venv'), { recursive: true, force: true });
  await rename(join(dir, 'venv.next'), join(dir, 'venv'));
  await Promise.all(['cache', 'uv', 'uv.whl', 'requirements.txt'].map(name => rm(join(dir, name), { recursive: true, force: true })));
}
