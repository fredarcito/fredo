// A model that works on this computer, and the Python that runs it: they come down once, when the
// person asks for them, and then need no internet. scribe.ts and voice.ts use it.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, statSync } from 'node:fs';
import { mkdir, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { PYTHON, RUNTIME_BYTES, UV_SHA256, UV_URL } from './scribe-files.ts';

const run = promisify(execFile);
/** While it installs it needs more than it keeps. */
const ROOM_BYTES = 1_300_000_000;
/** Python away from the person's own settings, with the program in the next argument. */
export const ARGS = ['-I', '-B', '-c'];
/** And from the internet. */
export const environment = () => ({
  HOME: homedir(), PATH: '/usr/bin:/bin', HF_HUB_OFFLINE: '1', HF_HUB_DISABLE_TELEMETRY: '1', TOKENIZERS_PARALLELISM: 'false', OMP_NUM_THREADS: '1',
});

const size = (file: string) => statSync(file, { throwIfNoEntry: false })?.size ?? -1;
async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const piece of createReadStream(file)) hash.update(piece as Buffer);
  return hash.digest('hex');
}

/** Path, bytes, SHA-256. */
export type Files = readonly (readonly [string, number, string])[];
export interface LocalOptions {
  /** For the log. */
  name: string;
  dir: string;
  /** Another program's copy, only to read. */
  shared?: string | undefined;
  files: Files;
  url: string;
  requirements: string;
  /** A program that gets the model's folder and fails if it does not load. */
  check: string;
  changed?: (() => void) | undefined;
  /** For tests. */
  supported?: boolean | undefined;
  /** Puts Python in `dir`/venv. */
  runtime?: ((dir: string, signal: AbortSignal) => Promise<void>) | undefined;
}

export class LocalModel {
  private readonly opts: LocalOptions;
  private readonly files: Files;
  private getting: { stop: AbortController; bytes: number; installing: boolean } | undefined;
  private failed: 'space' | 'download' | undefined;

  constructor(opts: LocalOptions) {
    this.opts = opts;
    this.files = opts.files;
  }

  private complete(dir: string): boolean {
    return !existsSync(join(dir, '.installing')) && existsSync(join(dir, 'venv/bin/python')) &&
      this.files.every(([path, bytes]) => size(join(dir, 'model', path)) === bytes);
  }
  /** Where it is, if it is. */
  get home(): string | undefined {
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
          await this.fetch(this.opts.url + path, to, sha, signal, have => { getting.bytes = before + have; });
        }
        getting.bytes = before + bytes;
      }
      getting.installing = true;
      await (this.opts.runtime ?? this.runtime)(dir, signal);
      await rm(join(dir, '.installing'));
    } catch (err) {
      if (!signal.aborted) {
        this.failed = 'download';
        console.error(`${this.opts.name}: ${(err as Error).message}`);
      }
    } finally {
      this.getting = undefined;
    }
    this.opts.changed?.();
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

  /** A Python of its own, with exactly the packages we know. */
  private readonly runtime = async (dir: string, signal: AbortSignal): Promise<void> => {
    const uv = join(dir, 'uv'), wheel = `${uv}.whl`;
    const env = { HOME: dir, PATH: '/usr/bin:/bin', UV_PYTHON_INSTALL_DIR: join(dir, 'runtime'), UV_CACHE_DIR: join(dir, 'cache'), UV_LINK_MODE: 'copy' };
    const step = (command: string, ...args: string[]) => run(command, args, { cwd: dir, env, signal, timeout: 15 * 60_000, maxBuffer: 1 << 24 });
    const res = await fetch(UV_URL, { signal });
    if (!res.ok) throw new Error(`uv: ${res.status}`);
    await writeFile(wheel, Buffer.from(await res.arrayBuffer()));
    if (await sha256(wheel) !== UV_SHA256) throw new Error('uv: not the file we know');
    await step('/usr/bin/unzip', '-jo', wheel, '*/scripts/uv');
    await writeFile(join(dir, 'requirements.txt'), this.opts.requirements);
    await step(uv, '--no-config', 'venv', '--clear', '--relocatable', '--managed-python', '--python', PYTHON, 'venv.next');
    await step(uv, '--no-config', 'pip', 'install', '--python', 'venv.next/bin/python', '--no-deps', '--only-binary', ':all:', '--require-hashes', '-r', 'requirements.txt');
    const check = run(join(dir, 'venv.next/bin/python'), [...ARGS, this.opts.check, join(dir, 'model')], { cwd: dir, signal, timeout: 2 * 60_000, env: environment() });
    check.child.stdin?.end();
    await check;
    await rm(join(dir, 'venv'), { recursive: true, force: true });
    await rename(join(dir, 'venv.next'), join(dir, 'venv'));
    await Promise.all(['cache', 'uv', 'uv.whl', 'requirements.txt'].map(name => rm(join(dir, name), { recursive: true, force: true })));
  };
}
