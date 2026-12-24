// One Claude Code conversation for Fredo, kept warm. Claude Code starts with the
// first question, in stream mode, and stays open: the next questions skip loading
// settings, hooks and MCP connectors and go to the same session. Its id and the
// time of its last answer are saved, so a restarted hub resumes it. After IDLE_MS
// without questions it ends and Claude Code closes, freeing its memory; the next
// question starts a new conversation.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface Answer { text: string; session?: string }
type Spawn = (args: string[]) => ChildProcessWithoutNullStreams;
/** How long without questions before Fredo starts a new conversation. */
export const IDLE_MS = 2 * 60 * 60_000;
interface Options { answerMs: number; idleMs?: number; start?: Spawn; now?: () => number }

/** The model the person chose in Claude Code. */
export const ownModel = () => readFile(join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'settings.json'), 'utf8')
  .then(text => String((JSON.parse(text) as { model?: unknown }).model ?? 'default')).catch(() => 'default');

/** Claude Code's env without API keys: only the person's own sign-in, no extra billing. */
export function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'CLAUDECODE'])
    delete env[key];
  return env;
}

// Claude Code goes with the hub.
const live = new Set<ChildProcessWithoutNullStreams>();
process.once('exit', () => { for (const child of live) child.kill(); });

const spawnClaude: Spawn = args => spawn('claude', args, { cwd: homedir(), env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] });

export class ClaudeSession {
  private child: ChildProcessWithoutNullStreams | undefined;
  private buffer = '';
  private waiting: { resolve: (a: Answer) => void; reject: (e: Error) => void; timer: NodeJS.Timeout } | undefined;
  private session: string | undefined;
  /** When the conversation last answered. */
  private at = 0;
  private idle: NodeJS.Timeout | undefined;
  private loaded = false;
  /** Writes to the session file, one after another. */
  private writes: Promise<void> = Promise.resolve();
  /** The saved session this process resumed, until it answers once. */
  private resuming: string | undefined;
  /** The model it was asked for, if not the person's own, and the one its last answer came from. */
  private model: string | undefined;
  private last: string | undefined;
  private lastError = '';
  private readonly file: string;
  private readonly args: string[];
  private readonly answerMs: number;
  private readonly idleMs: number;
  private readonly start: Spawn;
  private readonly now: () => number;

  constructor(home: string, args: string[], { answerMs, idleMs = IDLE_MS, start = spawnClaude, now = Date.now }: Options) {
    this.file = join(home, 'claude-session.json');
    this.args = args;
    this.answerMs = answerMs;
    this.idleMs = idleMs;
    this.start = start;
    this.now = now;
  }

  /** Starts Claude Code, resuming the saved conversation if it is recent. */
  async warm(): Promise<void> {
    if (this.child) return;
    if (!this.loaded) {
      this.loaded = true;
      const saved = await readFile(this.file, 'utf8').then(t => JSON.parse(t) as unknown, () => null);
      const { session, at, model } = (saved ?? {}) as { session?: unknown; at?: unknown; model?: unknown };
      if (typeof session === 'string' && typeof at === 'number' && this.now() - at < this.idleMs) {
        this.session = session;
        this.at = at;
        if (typeof model === 'string') this.last = model;
        this.armIdle();
      }
    }
    // A resumed conversation keeps the model it had, unless told.
    const model = this.model ?? (this.session && this.last ? await ownModel() : undefined);
    if (this.child) return;
    const child = this.start([...this.args, ...(model ? ['--model', model] : []), ...(this.session ? ['--resume', this.session] : [])]);
    this.child = child;
    this.resuming = this.session;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => this.read(chunk));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => { this.lastError = chunk.trim().slice(-300); });
    child.stdin.on('error', () => {});
    child.on('error', err => this.ended(child, err));
    live.add(child);
    child.on('exit', () => { live.delete(child); this.ended(child, new Error('claude exited')); });
  }

  /** Sends a question to the conversation and resolves with its answer. */
  async ask(question: string, model?: string): Promise<Answer> {
    // With another model the conversation goes on, in a new process.
    if (!this.waiting && this.model !== model) {
      this.stop();
      this.model = model;
    }
    // Checked against the clock too: timers stand still while the Mac sleeps.
    if (this.session && !this.waiting && this.now() - this.at >= this.idleMs) await this.renew();
    await this.warm();
    if (this.waiting) throw new Error('busy');
    return new Promise<Answer>((resolve, reject) => {
      const timer = setTimeout(() => {
        // Stuck: drop this process; the next question starts (and resumes) again.
        this.waiting = undefined;
        this.stop();
        reject(new Error('timeout'));
      }, this.answerMs);
      this.waiting = { resolve, reject, timer };
      this.child!.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: question } })}\n`);
    });
  }

  stop(): void {
    clearTimeout(this.idle);
    const child = this.child;
    this.child = undefined;
    this.buffer = '';
    child?.kill();
  }

  private read(chunk: string): void {
    this.buffer += chunk;
    let end: number;
    while ((end = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 1);
      let message: { type?: unknown; session_id?: unknown; result?: unknown; structured_output?: unknown; is_error?: unknown };
      try { message = JSON.parse(line); } catch { continue; }
      if (message.type !== 'result') continue;
      const result = message.structured_output ? JSON.stringify(message.structured_output) : message.result;
      const ok = message.is_error !== true && typeof result === 'string';
      // Only a conversation that answered is saved: Claude Code writes it then.
      if (ok && typeof message.session_id === 'string') {
        this.resuming = undefined;
        this.session = message.session_id;
        this.at = this.now();
        this.last = this.model;
        void this.save(message.session_id, this.at);
        this.armIdle();
      }
      if (!this.waiting) continue;
      const { resolve, reject, timer } = this.waiting;
      this.waiting = undefined;
      clearTimeout(timer);
      if (!ok) reject(new Error(`claude: ${this.lastError || String(message.result ?? 'error')}`));
      else resolve({ text: result as string, ...(this.session && { session: this.session }) });
    }
  }

  private ended(child: ChildProcessWithoutNullStreams, err: Error): void {
    if (this.child !== child) return;
    this.child = undefined;
    // The saved conversation could not be resumed (deleted, or never written):
    // forget it, so the next start is a new one instead of failing forever.
    if (this.resuming && this.resuming === this.session) {
      this.session = undefined;
      void this.write(() => rm(this.file, { force: true }));
    }
    this.resuming = undefined;
    this.buffer = '';
    const waiting = this.waiting;
    this.waiting = undefined;
    if (waiting) {
      clearTimeout(waiting.timer);
      waiting.reject(this.lastError ? new Error(`${err.message}: ${this.lastError}`) : err);
    }
  }

  /** Ends the conversation, and closes Claude Code, after IDLE_MS without questions. */
  private armIdle(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.waiting) this.armIdle();
      else void this.renew();
    }, Math.max(0, this.at + this.idleMs - this.now()));
    this.idle.unref();
  }

  private async renew(): Promise<void> {
    this.stop();
    this.session = undefined;
    this.at = 0;
    await this.write(() => rm(this.file, { force: true }));
  }

  private save(session: string, at: number): Promise<void> {
    return this.write(async () => {
      await mkdir(join(this.file, '..'), { recursive: true });
      const tmp = `${this.file}.${process.pid}`;
      await writeFile(tmp, JSON.stringify({ session, at, ...(this.last && { model: this.last }) }), { mode: 0o600 });
      await rename(tmp, this.file);
    });
  }

  private write(op: () => Promise<unknown>): Promise<void> {
    this.writes = this.writes.then(op).then(() => {}, () => {});
    return this.writes;
  }
}
