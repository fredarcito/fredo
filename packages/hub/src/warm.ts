// One Claude Code conversation for Fredo, kept warm. Claude Code starts with the
// first question, in stream mode, and stays open: the next questions skip loading
// settings, hooks and MCP connectors and go to the same session. Its id and the
// time of its last answer are saved, so a restarted hub resumes it. After OPEN_MS
// without questions Claude Code closes, freeing its memory, and the next question
// goes on with the conversation; after IDLE_MS, it starts a new one.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import type { Effort } from '@fredo/protocol';

export interface Answer { text: string; session?: string }
/** Goes along with a question: what the agent is doing, if it tells, and whether they still want the answer. */
export interface Along {
  /** In a few words, for the screen; `where`: the project, if it is known. */
  step?: (doing: string, where?: string) => void;
  /** More of it, in the agent's own words: only for itself, to tell the person if they ask meanwhile. */
  note?: (what: string) => void;
  /** The answer as it is being written, all of it so far, from those that tell. */
  words?: (partial: string) => void;
  signal?: AbortSignal;
  /** Who is going to answer, by name. */
  who?: (name: string, model?: string) => void;
  /** Whom they chose on the robot for this task: one of `models` in `shown` (assistant.ts). */
  to?: string;
  /** How much it thinks, if not as usual: chosen on the robot or said. */
  effort?: Effort;
  /** The one of `tasks` (status.ts) that this is; and the one that they talk about, if they opened it on the robot. */
  id?: string;
  about?: string;
}
type Spawn = (args: string[]) => ChildProcessWithoutNullStreams;
/** How long without questions before Fredo starts a new conversation. */
export const IDLE_MS = 24 * 60 * 60_000;
/** How long without questions before its program closes. The conversation goes on. */
export const OPEN_MS = 2 * 60 * 60_000;
/** And if it opened for a question that never came. */
export const READY_MS = 10 * 60_000;
/** `answerMs`: the longest silence; one that goes on telling what it does may take longer. `may`: the only tools it gets leave for. `asks`: whether that conversation waits for the person to answer something. */
interface Options { answerMs: number; may?: (tool: string) => boolean; asks?: ((session: string) => boolean) | undefined; idleMs?: number; start?: Spawn; now?: () => number }

interface OwnSettings { model?: unknown; effortLevel?: unknown; modelSettings?: Record<string, { effortLevel?: unknown }> }
/** What the person chose in Claude Code. */
export const ownSettings = () => readFile(join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'settings.json'), 'utf8')
  .then(text => (JSON.parse(text) ?? {}) as OwnSettings).catch((): OwnSettings => ({}));
export const ownModel = async () => String((await ownSettings()).model ?? 'default');

/** Claude Code's env without API keys: only the person's own sign-in, no extra billing. */
export function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'CLAUDECODE'])
    delete env[key];
  // Fredo tells by himself what this one does: the hooks do not have to.
  env.FREDO_OWN = '1';
  return env;
}

// Claude Code goes with the hub.
const live = new Set<ChildProcessWithoutNullStreams>();
process.once('exit', () => { for (const child of live) child.kill(); });

const spawnClaude: Spawn = args => spawn('claude', args, { cwd: homedir(), env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] });

const STEPS: Record<string, string> = {
  WebSearch: 'Buscando en internet', WebFetch: 'Leyendo una página', Read: 'Leyendo archivos',
  Grep: 'Buscando en tus archivos', Glob: 'Buscando en tus archivos', Bash: 'Usando la terminal',
  Edit: 'Escribiendo archivos', Write: 'Escribiendo archivos', NotebookEdit: 'Escribiendo archivos',
  Agent: 'Pidiendo ayuda', Task: 'Pidiendo ayuda', StructuredOutput: 'Preparando la respuesta',
};
/** One of Claude Code's tools, in words: "mcp__claude_ai_Google_Calendar__list_events" is "Consultando Google Calendar". */
export function stepOf(tool: string, input: Record<string, unknown> = {}): string | undefined {
  const server = /^mcp__(.+?)__/.exec(tool)?.[1];
  if (!server) {
    const command = tool === 'Bash' && typeof input.command === 'string' ? input.command : '';
    // Never the command itself: it may carry a password.
    if (/(^|[\s:;&|])(test|tests|vitest|jest|pytest|ctest)\b/.test(command)) return 'Corriendo las pruebas';
    if (/(^|[\s:;&|])(build|make|cmake|tsc|xcodebuild)\b/.test(command)) return 'Compilando';
    if (/^(Edit|Write)$/.test(tool) && typeof input.file_path === 'string') return `Editando ${basename(input.file_path)}`;
    return STEPS[tool];
  }
  const name = server.replace(/^claude_ai_/, '').replace(/^plugin_.+_(?=[^_]+$)/, '').replace(/_+/g, ' ').trim();
  return `Consultando ${name.charAt(0).toUpperCase()}${name.slice(1)}`;
}

/** The project where a tool works: the repository of its file, or of the folder its command goes to. */
export function projectOf(input: Record<string, unknown> = {}): string | undefined {
  const path = typeof input.file_path === 'string' ? input.file_path
    : typeof input.command === 'string' ? /^\s*cd\s+"?([^\s"';&|]+)/.exec(input.command)?.[1]?.replace(/^~(?=\/|$)/, homedir()) : undefined;
  if (!path?.startsWith('/')) return undefined;
  for (let dir = path; dir !== dirname(dir) && dir !== homedir(); dir = dirname(dir))
    if (existsSync(join(dir, '.git'))) return basename(dir);
  return undefined;
}

const READS = new Set(['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch', 'StructuredOutput', 'ToolSearch']);
/** Whether a tool only looks. Of a connector's, by the verb of its name: "list_events", "SearchEntities". */
export function onlyReads(tool: string): boolean {
  const own = /^mcp__.+?__(.+)$/.exec(tool)?.[1];
  if (!own) return READS.has(tool);
  const words = own.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const reads = /^(list|get|search|read|find|query|retrieve|describe|count|lookup)$/;
  const writes = /^(create|update|delete|remove|add|set|send|post|write|edit|save|move|merge|run|execute|invoke|mark|respond|reply|forward|archive|upload|share|cancel|start|stop|close|submit|approve|or)$/;
  return words.slice(0, 2).some(word => reads.test(word)) && !words.some(word => writes.test(word));
}

interface Waiting { resolve: (a: Answer) => void; reject: (e: Error) => void; timer: NodeJS.Timeout; step?: Along['step']; note?: Along['note'] }

export class ClaudeSession {
  private child: ChildProcessWithoutNullStreams | undefined;
  private buffer = '';
  private waiting: Waiting | undefined;
  private session: string | undefined;
  /** The conversation of this process, also before its first answer: the name its hooks give. */
  running: string | undefined;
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
  private effort: Effort | undefined;
  private last: string | undefined;
  private lastError = '';
  private readonly file: string;
  private readonly args: string[];
  private readonly answerMs: number;
  private readonly idleMs: number;
  private readonly may: Options['may'];
  private readonly asks: Options['asks'];
  private readonly start: Spawn;
  private readonly now: () => number;

  constructor(home: string, args: string[], { answerMs, may, asks, idleMs = IDLE_MS, start = spawnClaude, now = Date.now }: Options) {
    this.file = join(home, 'claude-session.json');
    this.args = args;
    this.answerMs = answerMs;
    this.idleMs = idleMs;
    this.may = may;
    this.asks = asks;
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
    const child = this.start([...this.args, ...(model ? ['--model', model] : []), ...(this.effort ? ['--effort', this.effort] : []), ...(this.session ? ['--resume', this.session] : [])]);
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

  /** They are about to ask: opens it now, for the question to find it open. */
  async ready(model?: string): Promise<void> {
    if (this.waiting || this.child) return;
    this.model = model;
    await this.warm();
    if (this.waiting || !this.child) return;
    clearTimeout(this.idle);
    this.idle = setTimeout(() => { if (!this.waiting) this.stop(); }, READY_MS);
    this.idle.unref();
  }

  /** Sends a question to the conversation and resolves with its answer. */
  async ask(question: string, model?: string, { step, note, signal, effort }: Along = {}): Promise<Answer> {
    // With another model, or effort, the conversation goes on, in a new process.
    if (!this.waiting && (this.model !== model || this.effort !== effort)) {
      this.stop();
      this.model = model;
      this.effort = effort;
    }
    // Checked against the clock too: timers stand still while the Mac sleeps.
    if (this.session && !this.waiting && this.now() - this.at >= this.idleMs) await this.renew();
    await this.warm();
    if (this.waiting) throw new Error('busy');
    signal?.throwIfAborted();
    return new Promise<Answer>((resolve, reject) => {
      // Stuck, or not wanted any more: drop this process; the next question starts (and resumes) again.
      const drop = (why: string) => {
        if (this.waiting !== waiting) return;
        clearTimeout(waiting.timer);
        this.waiting = undefined;
        this.stop();
        reject(new Error(why));
      };
      const waiting: Waiting = { resolve, reject, step, note, timer: setTimeout(() => {
        if (this.running && this.asks?.(this.running)) waiting.timer.refresh(); // the person takes the time they need
        else drop('timeout');
      }, this.answerMs) };
      this.waiting = waiting;
      signal?.addEventListener('abort', () => drop('cancelled'), { once: true });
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
      let message: { type?: unknown; session_id?: unknown; result?: unknown; structured_output?: unknown; is_error?: unknown; origin?: { kind?: unknown }; message?: { content?: unknown }; request_id?: unknown; request?: { subtype?: unknown; tool_name?: unknown; input?: unknown } };
      try { message = JSON.parse(line); } catch { continue; }
      this.waiting?.timer.refresh();
      if (typeof message.session_id === 'string') this.running = message.session_id;
      if (message.type === 'control_request' && message.request?.subtype === 'can_use_tool') {
        const { tool_name: tool, input } = message.request;
        const response = this.may?.(String(tool)) ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Here you can only read.' };
        this.child?.stdin.write(`${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response } })}\n`);
        continue;
      }
      if (message.type === 'assistant' && Array.isArray(message.message?.content)) {
        for (const part of message.message.content as { type?: unknown; name?: unknown; text?: unknown; input?: Record<string, unknown> }[]) {
          if (part?.type === 'text' && typeof part.text === 'string') this.waiting?.note?.(part.text);
          if (part?.type !== 'tool_use' || typeof part.name !== 'string') continue;
          const doing = stepOf(part.name, part.input);
          if (doing) this.waiting?.step?.(doing, projectOf(part.input));
          const what = typeof part.input?.description === 'string' ? part.input.description : doing;
          if (what) this.waiting?.note?.(what);
        }
      }
      if (message.type !== 'result') continue;
      // Of a command it left running, not of the question: resuming an interrupted task brings one, empty, first.
      if (message.origin?.kind === 'task-notification') continue;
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

  /** Closes Claude Code after a while without questions, and ends the conversation if that long is all it lasts. */
  private armIdle(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.waiting) this.armIdle();
      else if (this.idleMs <= OPEN_MS) void this.renew();
      else this.stop();
    }, Math.max(0, this.at + Math.min(this.idleMs, OPEN_MS) - this.now()));
    this.idle.unref();
  }

  /** The next question starts another conversation. */
  async renew(): Promise<void> {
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
