// EXPERIMENTAL. Turns meetings into text better than the Mac does by itself: a model that comes
// down once, when the person asks for it (local.ts), and then works without internet. Without it, or
// if it fails, meetings.ts goes on with Apple's. If Lingora already has it, its copy is used as it is.

import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Hono } from 'hono';
import { ARGS, environment, LocalModel, type Files } from './local.ts';
import { keyCheck } from './person.ts';
import { LANGUAGES, MODEL, MODEL_URL, REQUIREMENTS, WORKER } from './scribe-files.ts';

const run = promisify(execFile);
/** Two hours and a half take some seven minutes. */
const TEXT_MS = 60 * 60_000;
export const LINGORA = join(homedir(), 'Library/Application Support/lingora/notes-asr');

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
  files?: Files;
  url?: string;
  supported?: boolean;
  runtime?: (dir: string, signal: AbortSignal) => Promise<void>;
}

export class Scribe extends LocalModel {
  private readonly closing = new AbortController();

  constructor(opts: ScribeOptions) {
    super({ name: 'scribe', files: MODEL, url: MODEL_URL, requirements: REQUIREMENTS, check: WORKER, ...opts });
  }

  /** What was said in a sound file. "[…]" is where it could not make it out. */
  async transcribe(audio: string): Promise<string> {
    const home = this.home;
    if (!home) throw new Error('scribe: it is not here');
    const work = await mkdtemp(join(tmpdir(), 'fredo-scribe-'));
    try {
      const wav = join(work, 'sound.wav');
      await run('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', audio, wav], { signal: this.closing.signal });
      const { stdout } = await run(join(home, 'venv/bin/python'), [...ARGS, WORKER, join(home, 'model'), wav, await language()],
        { cwd: home, signal: this.closing.signal, timeout: TEXT_MS, maxBuffer: 1 << 26, env: environment() });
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
