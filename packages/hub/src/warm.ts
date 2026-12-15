// One Claude Code conversation for Fredo, kept warm. Claude Code starts once in
// stream mode (settings, hooks and MCP connectors load before the first
// question) and every question goes to the same session. Its id is saved, so a
// restarted hub resumes the same conversation instead of starting a new one.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface Answer { text: string; session?: string }
type Spawn = (args: string[]) => ChildProcessWithoutNullStreams;

/** Claude Code's env without API keys: only the person's own sign-in, no extra billing. */
export function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'CLAUDECODE'])
    delete env[key];
  return env;
}

const spawnClaude: Spawn = args => spawn('claude', args, { cwd: homedir(), env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] });

export class ClaudeSession {
  private child: ChildProcessWithoutNullStreams | undefined;
  private buffer = '';
  private waiting: { resolve: (a: Answer) => void; reject: (e: Error) => void; timer: NodeJS.Timeout } | undefined;
  private session: string | undefined;
  private loaded = false;
  /** The saved session this process resumed, until it answers once. */
  private resuming: string | undefined;
  private lastError = '';
  private readonly file: string;
  private readonly args: string[];
  private readonly answerMs: number;
  private readonly start: Spawn;

  constructor(home: string, args: string[], answerMs: number, start: Spawn = spawnClaude) {
    this.file = join(home, 'claude-session.json');
    this.args = args;
    this.answerMs = answerMs;
    this.start = start;
  }

  /** Starts Claude Code now, resuming the saved conversation, so the first question is fast. */
  async warm(): Promise<void> {
    if (this.child) return;
    if (!this.loaded) {
      this.loaded = true;
      const saved = await readFile(this.file, 'utf8').then(t => JSON.parse(t) as unknown, () => null);
      if (typeof saved === 'string') this.session = saved;
    }
    if (this.child) return;
    const child = this.start(this.session ? [...this.args, '--resume', this.session] : this.args);
    this.child = child;
    this.resuming = this.session;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => this.read(chunk));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => { this.lastError = chunk.trim().slice(-300); });
    child.stdin.on('error', () => {});
    child.on('error', err => this.ended(child, err));
    // Claude Code goes with the hub.
    const kill = () => child.kill();
    process.once('exit', kill);
    child.on('exit', () => { process.off('exit', kill); this.ended(child, new Error('claude exited')); });
  }

  /** Sends a question to the conversation and resolves with its answer. */
  async ask(question: string): Promise<Answer> {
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
      let message: { type?: unknown; session_id?: unknown; result?: unknown; is_error?: unknown };
      try { message = JSON.parse(line); } catch { continue; }
      if (message.type !== 'result') continue;
      const ok = message.is_error !== true && typeof message.result === 'string';
      // Only a conversation that answered is saved: Claude Code writes it then.
      if (ok && typeof message.session_id === 'string') {
        this.resuming = undefined;
        if (message.session_id !== this.session) {
          this.session = message.session_id;
          void this.save(message.session_id);
        }
      }
      if (!this.waiting) continue;
      const { resolve, reject, timer } = this.waiting;
      this.waiting = undefined;
      clearTimeout(timer);
      if (!ok) reject(new Error(`claude: ${this.lastError || String(message.result ?? 'error')}`));
      else resolve({ text: message.result as string, ...(this.session && { session: this.session }) });
    }
  }

  private ended(child: ChildProcessWithoutNullStreams, err: Error): void {
    if (this.child !== child) return;
    this.child = undefined;
    // The saved conversation could not be resumed (deleted, or never written):
    // forget it, so the next start is a new one instead of failing forever.
    if (this.resuming && this.resuming === this.session) {
      this.session = undefined;
      void rm(this.file, { force: true });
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

  private async save(session: string): Promise<void> {
    await mkdir(join(this.file, '..'), { recursive: true });
    const tmp = `${this.file}.${process.pid}`;
    await writeFile(tmp, JSON.stringify(session), { mode: 0o600 });
    await rename(tmp, this.file);
  }
}
